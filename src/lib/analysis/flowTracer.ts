import ts from "typescript";
import type { ApiEndpointRef, ConfidenceLevel, FileCategory, FlowStep, ImportRef, ParsedSymbol } from "../types";
import type { ResolvedDependency } from "./dependencyResolver";

export interface DetectedFlow {
  slug: string;
  category: string;
  title: string;
  description: string;
  entryFile: string;
  confidence: ConfidenceLevel;
  steps: FlowStep[];
  mermaidDiagram: string;
}

interface FlowFileInfo {
  path: string;
  name: string;
  category: FileCategory;
  language: string;
  content: string;
  imports: ImportRef[];
  symbols: ParsedSymbol[];
  apiEndpoints: ApiEndpointRef[];
}

interface CallSite {
  caller: ParsedSymbol;
  callee: string;
  receiver?: string;
  line: number;
  construct: boolean;
}

interface FlowNode {
  id: string;
  file: FlowFileInfo;
  symbol: ParsedSymbol;
}

interface FlowEdge {
  from: string;
  to: string;
  confidence: ConfidenceLevel;
  evidence: string;
  kind: "call" | "api_call";
  line: number;
}

const ROLE_LABEL: Record<string, string> = {
  frontend: "UI / Client",
  api: "API Route",
  controller: "Controller",
  service: "Service",
  model: "Model / Data Access",
  database: "Database",
  middleware: "Middleware",
  entry: "Server Entry",
  config: "Config",
  util: "Utility",
  other: "Module",
  test: "Test",
  docs: "Documentation",
};
const CALLABLE = new Set(["function", "method", "component", "hook", "endpoint"]);
const CONTROL_WORDS = new Set(["if", "for", "while", "switch", "catch", "return", "new", "super", "this", "def", "class", "with", "assert", "raise", "except", "try"]);

function flowRole(file: FlowFileInfo): string {
  const isClientEntry = file.category === "entry" &&
    /(^|\/)(frontend|client|web|ui)(\/|$)/i.test(file.path);
  return isClientEntry ? "UI / Client Entry" : ROLE_LABEL[file.category] ?? "Module";
}

function symbolId(file: FlowFileInfo, symbol: ParsedSymbol): string {
  return `${file.path}::${symbol.name}@${symbol.startLine}`;
}

function findCaller(file: FlowFileInfo, line: number): ParsedSymbol | undefined {
  return file.symbols
    .filter((s) => CALLABLE.has(s.kind) && line >= s.startLine && line <= s.endLine)
    .sort((a, b) => (a.endLine - a.startLine) - (b.endLine - b.startLine) || b.startLine - a.startLine)[0];
}

function findSymbol(file: FlowFileInfo, name: string, construct = false, parentName?: string): ParsedSymbol | undefined {
  const candidates = file.symbols.filter((s) =>
    s.name === name && (construct ? s.kind === "class" : CALLABLE.has(s.kind))
  );
  if (parentName) {
    const scoped = candidates.filter((s) => s.parentName === parentName);
    if (scoped.length === 1) return scoped[0];
    if (scoped.length > 1) return undefined;
  }
  return candidates.length === 1 ? candidates[0] : undefined;
}

function collectTypeScriptCalls(file: FlowFileInfo): CallSite[] {
  const kind = /\.tsx$/.test(file.path) ? ts.ScriptKind.TSX
    : /\.jsx$/.test(file.path) ? ts.ScriptKind.JSX
    : /\.(js|mjs|cjs)$/.test(file.path) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file.path, file.content, ts.ScriptTarget.Latest, true, kind);
  const calls: CallSite[] = [];

  function add(expression: ts.Expression, line: number, construct: boolean) {
    let callee: string | undefined;
    let receiver: string | undefined;
    if (ts.isIdentifier(expression)) callee = expression.text;
    else if (ts.isPropertyAccessExpression(expression)) {
      callee = expression.name.text;
      receiver = expression.expression.getText(source);
    }
    if (!callee || CONTROL_WORDS.has(callee)) return;
    const caller = findCaller(file, line);
    if (caller) calls.push({ caller, callee, receiver, line, construct });
  }

  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      add(node.expression, line, ts.isNewExpression(node));
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return calls;
}

function maskNonCode(source: string, language: string): string {
  const chars = source.split("");
  const python = language === "Python";
  let state = "code";
  let escaped = false;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i], n = chars[i + 1], third = chars[i + 2];
    if (state === "line") {
      if (c === "\n") state = "code";
      else chars[i] = " ";
      continue;
    }
    if (state === "block") {
      if (c === "*" && n === "/") { chars[i] = " "; chars[i + 1] = " "; i++; state = "code"; }
      else if (c !== "\n") chars[i] = " ";
      continue;
    }
    if (state === "single" || state === "double") {
      if (c !== "\n") chars[i] = " ";
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if ((state === "single" && c === "'") || (state === "double" && c === '"')) state = "code";
      continue;
    }
    if (state === "tripleSingle" || state === "tripleDouble" || state === "textBlock") {
      const q = state === "tripleSingle" ? "'" : '"';
      if (c === q && n === q && third === q) {
        chars[i] = " "; chars[i + 1] = " "; chars[i + 2] = " "; i += 2; state = "code";
      } else if (c !== "\n") chars[i] = " ";
      continue;
    }
    if (python && c === "#") { chars[i] = " "; state = "line"; continue; }
    if (!python && c === "/" && n === "/") { chars[i] = " "; chars[i + 1] = " "; i++; state = "line"; continue; }
    if (!python && c === "/" && n === "*") { chars[i] = " "; chars[i + 1] = " "; i++; state = "block"; continue; }
    if (c === '"' && n === '"' && third === '"') {
      chars[i] = " "; chars[i + 1] = " "; chars[i + 2] = " "; i += 2; state = python ? "tripleDouble" : "textBlock"; continue;
    }
    if (python && c === "'" && n === "'" && third === "'") {
      chars[i] = " "; chars[i + 1] = " "; chars[i + 2] = " "; i += 2; state = "tripleSingle"; continue;
    }
    if (c === "'") { chars[i] = " "; state = "single"; continue; }
    if (c === '"') { chars[i] = " "; state = "double"; }
  }
  return chars.join("");
}

function collectPythonJavaCalls(file: FlowFileInfo): CallSite[] {
  const lines = maskNonCode(file.content, file.language).split(/\r?\n/);
  const calls: CallSite[] = [];
  const pattern = /\b(?:(?<receiver>[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*\.\s*)?(?<callee>[A-Za-z_$][\w$]*)\s*\(/g;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index], lineNumber = index + 1;
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(line)) !== null) {
      const callee = match.groups?.callee;
      if (!callee || CONTROL_WORDS.has(callee)) continue;
      const caller = findCaller(file, lineNumber);
      if (!caller || caller.startLine === lineNumber) continue;
      calls.push({
        caller, callee,
        receiver: match.groups?.receiver?.replace(/\s+/g, ""),
        line: lineNumber,
        construct: /\bnew\s*$/.test(line.slice(0, match.index)),
      });
    }
  }
  return calls;
}

function collectCalls(file: FlowFileInfo): CallSite[] {
  if (!file.content) return [];
  if (file.language === "TypeScript" || file.language === "JavaScript") return collectTypeScriptCalls(file);
  if (file.language === "Python" || file.language === "Java") return collectPythonJavaCalls(file);
  return [];
}

function resolveImportedCall(
  source: FlowFileInfo,
  call: CallSite,
  files: Map<string, FlowFileInfo>
): { file: FlowFileInfo; symbol: ParsedSymbol } | undefined {
  for (const imp of source.imports) {
    if (!imp.resolvedPath) continue;
    const targetFile = files.get(imp.resolvedPath);
    if (!targetFile) continue;
    const names = imp.names ?? [];
    const locals = imp.localNames?.length ? imp.localNames : names;

    for (let i = 0; i < locals.length; i++) {
      const local = locals[i].replace(/^\*\s+as\s+/, "");
      const imported = names[i]?.replace(/^\*\s+as\s+/, "");
      if (!local) continue;

      if (!call.receiver && call.callee === local) {
        const symbol = findSymbol(targetFile, imported || local, call.construct) || findSymbol(targetFile, local, call.construct);
        if (symbol) return { file: targetFile, symbol };
      }

      if (call.receiver?.split(".")[0] === local && !call.construct) {
        const parts = call.receiver.split(".");
        if (!imported || imported === local) {
          const parent = parts.length > 1 ? parts[parts.length - 1] : undefined;
          const symbol = findSymbol(targetFile, call.callee, false, parent) || findSymbol(targetFile, call.callee);
          if (symbol) return { file: targetFile, symbol };
        } else {
          const method = findSymbol(targetFile, call.callee, false, imported);
          if (method) return { file: targetFile, symbol: method };
        }
      }
    }
  }
  return undefined;
}

function resolveCall(
  source: FlowFileInfo,
  call: CallSite,
  files: Map<string, FlowFileInfo>
): { file: FlowFileInfo; symbol: ParsedSymbol } | undefined {
  const imported = resolveImportedCall(source, call, files);
  if (imported) return imported;

  if (call.receiver) {
    const receiver = call.receiver.split(".").pop() ?? call.receiver;
    const parent = receiver === "this" || receiver === "self" ? call.caller.parentName : receiver;
    if (parent) {
      const method = findSymbol(source, call.callee, call.construct, parent);
      if (method) return { file: source, symbol: method };
    }
  }
  const local = findSymbol(source, call.callee, call.construct) ||
    (call.caller.parentName ? findSymbol(source, call.callee, false, call.caller.parentName) : undefined);
  return local ? { file: source, symbol: local } : undefined;
}

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "code-flow";
}

function flowCategory(value: string): string {
  if (/auth|login|signin|signup|register|token/i.test(value)) return "auth";
  if (/upload|attach|file/i.test(value)) return "upload";
  if (/payment|billing|stripe|checkout|webhook/i.test(value)) return "payment";
  if (/api|route|request/i.test(value)) return "api";
  return "frontend_backend";
}

function flowTitle(category: string, method: string, path: string): string {
  if (category === "auth") return `Authentication Flow: ${method} ${path}`;
  if (category === "upload") return "File Upload Flow";
  if (category === "payment") return "Payment / Billing Flow";
  return `API Flow: ${method} ${path}`;
}

function mermaid(steps: FlowStep[]): string {
  const lines = ["flowchart TD"];
  steps.forEach((step, i) => {
    const id = `S${i}`;
    const label = `${step.label}\\n${step.filePath.split("/").pop() ?? step.filePath}`
      .replace(/["<>[\]{}|`]/g, "'").slice(0, 60);
    lines.push(`  ${id}["${label}"]`);
    if (i > 0) {
      const evidence = step.edgeEvidence?.replace(/["<>[\]{}|`]/g, "'").slice(0, 32);
      lines.push(`  S${i - 1} ${step.confidence === "verified" ? "-->" : "-.->"}${evidence ? `|"${evidence}"|` : ""} ${id}`);
    }
  });
  return lines.join("\n");
}

function longestPath(
  start: string,
  nodes: Map<string, FlowNode>,
  outgoing: Map<string, FlowEdge[]>,
  maxDepth = 8
): Array<{ node: FlowNode; edge?: FlowEdge }> {
  let best: Array<{ node: FlowNode; edge?: FlowEdge }> = [];
  let bestScore = -1;

  function visit(id: string, seen: Set<string>, path: Array<{ node: FlowNode; edge?: FlowEdge }>, score: number) {
    const next = (outgoing.get(id) ?? [])
      .filter((edge) => !seen.has(edge.to) && nodes.has(edge.to))
      .sort((a, b) => (a.kind === "api_call" ? -1 : 0) - (b.kind === "api_call" ? -1 : 0) || a.line - b.line);
    if (path.length >= maxDepth || next.length === 0) {
      if (score > bestScore) { bestScore = score; best = path; }
      return;
    }
    for (const edge of next) {
      const target = nodes.get(edge.to);
      if (!target) continue;
      visit(edge.to, new Set([...seen, edge.to]), [...path, { node: target, edge }], score + 1 + (edge.kind === "api_call" ? 3 : 0));
    }
  }

  const first = nodes.get(start);
  if (first) visit(start, new Set([start]), [{ node: first }], 1);
  return best;
}

/**
 * Creates function-level traces only when a call site resolves to a repository symbol
 * or a frontend API call matches a backend route. Imports by themselves are not flow edges.
 */
export function detectCodeFlows(
  files: FlowFileInfo[],
  dependencies: ResolvedDependency[],
  serverRoutes: Array<{ method: string; fullPath: string; filePath: string; handler?: string; line: number }>
): DetectedFlow[] {
  const fileMap = new Map(files.map((file) => [file.path, file]));
  const nodes = new Map<string, FlowNode>();
  const outgoing = new Map<string, FlowEdge[]>();

  for (const file of files) {
    for (const symbol of file.symbols) {
      if (!CALLABLE.has(symbol.kind) && symbol.kind !== "class") continue;
      const id = symbolId(file, symbol);
      nodes.set(id, { id, file, symbol });
    }
  }

  function addEdge(edge: FlowEdge) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to) || edge.from === edge.to) return;
    const list = outgoing.get(edge.from) ?? [];
    if (list.some((item) => item.to === edge.to && item.kind === edge.kind)) return;
    list.push(edge);
    outgoing.set(edge.from, list);
  }

  // Function-to-function calls, resolved using actual call expressions and import bindings.
  for (const file of files) {
    for (const call of collectCalls(file)) {
      const target = resolveCall(file, call, fileMap);
      if (!target) continue;
      addEdge({
        from: symbolId(file, call.caller),
        to: symbolId(target.file, target.symbol),
        confidence: "verified",
        evidence: `calls ${target.symbol.name}() (${file.path}:${call.line})`,
        kind: "call",
        line: call.line,
      });
    }
  }

  // Join matched frontend API requests to their concrete backend route handler functions.
  for (const dependency of dependencies) {
    if (dependency.kind !== "api_call" || !dependency.targetPath || dependency.line === undefined) continue;
    const source = fileMap.get(dependency.sourcePath);
    const target = fileMap.get(dependency.targetPath);
    if (!source || !target) continue;
    const caller = findCaller(source, dependency.line);
    const handler = dependency.symbolNames[0];
    if (!caller || !handler) continue;
    const targetSymbol = findSymbol(target, handler);
    if (!targetSymbol) continue;
    addEdge({
      from: symbolId(source, caller),
      to: symbolId(target, targetSymbol),
      confidence: dependency.confidence,
      evidence: dependency.evidence,
      kind: "api_call",
      line: dependency.line,
    });
  }

  const flows: DetectedFlow[] = [];
  const usedSlugs = new Set<string>();
  const represented = new Set<string>();

  function addFlow(startId: string, slugValue: string, category: string, title: string, description: string) {
    if (flows.length >= 12 || !outgoing.has(startId)) return;
    const chain = longestPath(startId, nodes, outgoing);
    if (chain.length < 2) return;

    let slug = slugify(slugValue), suffix = 2;
    while (usedSlugs.has(slug)) slug = `${slugify(slugValue).slice(0, 58)}-${suffix++}`;
    usedSlugs.add(slug);

    const steps: FlowStep[] = chain.map((item, index) => ({
      order: index + 1,
      label: item.node.symbol.name,
      role: flowRole(item.node.file),
      filePath: item.node.file.path,
      line: item.node.symbol.startLine,
      symbolName: item.node.symbol.name,
      detail: item.edge?.evidence ?? `Entry point: ${item.node.symbol.kind} ${item.node.symbol.name}`,
      confidence: item.edge?.confidence ?? "verified",
      edgeEvidence: item.edge?.evidence,
    }));

    flows.push({
      slug,
      category,
      title,
      description,
      entryFile: chain[0].node.file.path,
      confidence: steps.some((step) => step.confidence === "inferred") ? "inferred" : "verified",
      steps,
      mermaidDiagram: mermaid(steps),
    });
    chain.forEach((item) => represented.add(item.node.id));
  }

  // First create end-to-end flows beginning at the caller of a matched API request.
  for (const dependency of dependencies) {
    if (flows.length >= 12) break;
    if (dependency.kind !== "api_call" || !dependency.targetPath || dependency.line === undefined) continue;
    const source = fileMap.get(dependency.sourcePath);
    if (!source) continue;
    const caller = findCaller(source, dependency.line);
    if (!caller) continue;
    const route = serverRoutes.find((item) =>
      item.filePath === dependency.targetPath &&
      (!dependency.symbolNames[0] || item.handler === dependency.symbolNames[0])
    );
    const path = route?.fullPath ?? dependency.evidence;
    const method = route?.method ?? "API";
    const category = flowCategory(path);
    addFlow(
      symbolId(source, caller),
      `api-${source.path}-${caller.name}-${path}`,
      category,
      flowTitle(category, method, path),
      `Function-level trace from ${caller.name} through a statically matched API route. Subsequent steps are backed by resolved call sites.`
    );
  }

  // Add frontend function traces where imported or local functions are actually invoked.
  for (const file of files) {
    if (flows.length >= 12) break;
    if (file.category !== "frontend") continue;
    const entries = file.symbols.filter((symbol) =>
      CALLABLE.has(symbol.kind) && (symbol.exported || symbol.kind === "component" || symbol.kind === "hook")
    );
    for (const symbol of entries) {
      if (flows.length >= 12) break;
      const id = symbolId(file, symbol);
      if (represented.has(id)) continue;
      addFlow(
        id,
        `function-${file.path}-${symbol.name}`,
        "frontend_backend",
        `${symbol.name} Function Flow`,
        `Static call chain beginning at ${symbol.name}. Each step resolves to a repository function or method.`
      );
    }
  }

  // For backend-only repositories, start from route handlers with downstream function calls.
  for (const route of serverRoutes) {
    if (flows.length >= 12) break;
    if (!route.handler) continue;
    const file = fileMap.get(route.filePath);
    if (!file) continue;
    const handler = findSymbol(file, route.handler);
    if (!handler) continue;
    const id = symbolId(file, handler);
    if (represented.has(id)) continue;
    const category = flowCategory(route.fullPath);
    addFlow(
      id,
      `route-${route.method}-${route.fullPath}-${route.handler}`,
      category,
      flowTitle(category, route.method, route.fullPath),
      `Backend route trace from ${route.method} ${route.fullPath}; downstream steps are based on resolved function calls.`
    );
  }

  return flows;
}
