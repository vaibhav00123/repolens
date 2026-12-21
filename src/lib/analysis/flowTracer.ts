import type { ConfidenceLevel, FileCategory, FlowStep } from "../types";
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
  symbols: Array<{ name: string; kind: string; startLine: number }>;
  apiEndpoints: Array<{ method: string; path: string; handler?: string; line: number; kind: string }>;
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
};

function sanitizeMermaidLabel(text: string): string {
  return text.replace(/["<>[\]{}|`]/g, "'").replace(/\n/g, " ").slice(0, 60);
}

function buildMermaidSequence(steps: FlowStep[]): string {
  if (steps.length === 0) return "";
  const lines = ["flowchart TD"];
  steps.forEach((step, idx) => {
    const id = `S${idx}`;
    const label = sanitizeMermaidLabel(`${step.label}\\n${step.filePath.split("/").pop() ?? step.filePath}`);
    lines.push(`  ${id}["${label}"]`);
    if (idx > 0) {
      const prev = `S${idx - 1}`;
      const arrow = step.confidence === "verified" ? "-->" : "-.->";
      const edgeLbl = step.edgeEvidence
        ? `|"${sanitizeMermaidLabel(step.edgeEvidence.slice(0, 32))}"|`
        : "";
      lines.push(`  ${prev} ${arrow}${edgeLbl} ${id}`);
    }
  });
  return lines.join("\n");
}

function buildChainFromStart(
  startPath: string,
  fileMap: Map<string, FlowFileInfo>,
  outgoing: Map<string, ResolvedDependency[]>,
  maxDepth = 7
): Array<{ file: FlowFileInfo; edge?: ResolvedDependency }> {
  const result: Array<{ file: FlowFileInfo; edge?: ResolvedDependency }> = [];
  const visited = new Set<string>();

  let currentPath: string | null = startPath;
  let incomingEdge: ResolvedDependency | undefined;

  // Prefer progressing down architectural layers: frontend -> api -> controller -> service -> model -> database
  const layerOrder: Record<string, number> = {
    frontend: 1,
    entry: 2,
    api: 3,
    middleware: 3.5,
    controller: 4,
    service: 5,
    model: 6,
    database: 7,
    config: 8,
    util: 8,
    other: 5.5,
    test: 9,
    docs: 9,
  };

  while (currentPath && result.length < maxDepth) {
    if (visited.has(currentPath)) break;
    visited.add(currentPath);

    const file = fileMap.get(currentPath);
    if (!file) break;
    result.push({ file, edge: incomingEdge });

    if (file.category === "database" && file.name.toLowerCase() === "schema.prisma") {
      break;
    }

    const candidates: ResolvedDependency[] = (outgoing.get(currentPath) ?? []).filter((dep) => {
      if (!dep.targetPath || visited.has(dep.targetPath)) return false;
      const targetFile = fileMap.get(dep.targetPath);
      if (!targetFile) return false;
      if (targetFile.category === "config" || targetFile.category === "test" || targetFile.category === "docs") {
        return false;
      }
      // Prefer forward architectural progression
      return (layerOrder[targetFile.category] ?? 5) >= (layerOrder[file.category] ?? 5) || dep.kind === "api_call";
    });

    if (candidates.length === 0) break;

    candidates.sort((a, b) => {
      const score = (d: ResolvedDependency) => {
        const tf = fileMap.get(d.targetPath!)!;
        let s = 0;
        if (d.kind === "api_call") s += 50;
        if (d.kind === "db_model") s += 35;
        if (d.confidence === "verified") s += 15;
        if (tf.category === "controller") s += 20;
        if (tf.category === "service") s += 18;
        if (tf.category === "model") s += 14;
        if (tf.category === "database") s += 10;
        if (tf.category === "middleware") s -= 5;
        return s;
      };
      return score(b) - score(a);
    });

    incomingEdge = candidates[0];
    currentPath = candidates[0].targetPath;
  }

  return result;
}

/**
 * Traces concrete multi-file code flows strictly from extracted static dependencies and API links.
 * Only emits flows supported by real repository files and edges.
 */
export function detectCodeFlows(
  files: FlowFileInfo[],
  dependencies: ResolvedDependency[],
  serverRoutes: Array<{ method: string; fullPath: string; filePath: string; handler?: string; line: number }>
): DetectedFlow[] {
  const fileMap = new Map(files.map((f) => [f.path, f]));
  const outgoing = new Map<string, ResolvedDependency[]>();

  for (const dep of dependencies) {
    if (!dep.targetPath) continue;
    const list = outgoing.get(dep.sourcePath) ?? [];
    list.push(dep);
    outgoing.set(dep.sourcePath, list);
  }

  const flows: DetectedFlow[] = [];
  const usedSlugs = new Set<string>();

  function chainToSteps(
    chain: Array<{ file: FlowFileInfo; edge?: ResolvedDependency }>
  ): FlowStep[] {
    return chain.map((item, idx) => {
      const primarySymbol =
        item.edge?.symbolNames?.[0]
          ? item.file.symbols.find((s) => s.name === item.edge!.symbolNames[0])
          : item.file.symbols.find((s) =>
              ["component", "function", "class", "model"].includes(s.kind)
            );
      const endpoint = item.file.apiEndpoints.find((e) => e.kind === "server_route");
      const confidence: ConfidenceLevel =
        idx === 0 ? "verified" : item.edge?.confidence ?? "inferred";

      return {
        order: idx + 1,
        label: primarySymbol?.name ?? item.file.name,
        role: ROLE_LABEL[item.file.category] ?? "Module",
        filePath: item.file.path,
        line: primarySymbol?.startLine ?? endpoint?.line ?? 1,
        symbolName: primarySymbol?.name,
        detail:
          item.edge?.evidence ??
          (endpoint
            ? `Defines ${endpoint.method} ${endpoint.path}`
            : `${ROLE_LABEL[item.file.category] ?? "Module"} in ${item.file.path}`),
        confidence,
        edgeEvidence: item.edge?.kind === "api_call" ? item.edge.evidence : item.edge?.kind,
      };
    });
  }

  function addFlowIfValid(
    slug: string,
    category: string,
    title: string,
    description: string,
    chain: Array<{ file: FlowFileInfo; edge?: ResolvedDependency }>
  ) {
    if (usedSlugs.has(slug) || chain.length < 2) return;
    usedSlugs.add(slug);
    const steps = chainToSteps(chain);
    const hasInferred = steps.some((s) => s.confidence === "inferred");
    flows.push({
      slug,
      category,
      title,
      description,
      entryFile: chain[0].file.path,
      confidence: hasInferred ? "inferred" : "verified",
      steps,
      mermaidDiagram: buildMermaidSequence(steps),
    });
  }

  // 1. Frontend login / auth flow
  const loginUi = files.find(
    (f) => f.category === "frontend" && /login|signin/i.test(f.path)
  );
  if (loginUi) {
    addFlowIfValid(
      "user-login",
      "auth",
      "User Login Flow",
      "Traces how login form submission travels through the API client, auth route, controller/service, and user database model.",
      buildChainFromStart(loginUi.path, fileMap, outgoing, 7)
    );
  }

  // 2. User registration flow
  const registerUi = files.find(
    (f) => f.category === "frontend" && /register|signup/i.test(f.path)
  );
  if (registerUi) {
    addFlowIfValid(
      "user-registration",
      "auth",
      "User Registration Flow",
      "Traces account creation from the registration UI through backend auth handlers and database persistence.",
      buildChainFromStart(registerUi.path, fileMap, outgoing, 7)
    );
  }

  // 3. Frontend-to-Backend general API flows
  const apiCallEdges = dependencies.filter((d) => d.kind === "api_call" && d.targetPath);
  for (const edge of apiCallEdges) {
    const src = fileMap.get(edge.sourcePath);
    if (!src) continue;
    const isTaskOrMain = /task|order|item|project|post|product|dashboard/i.test(src.path);
    const isUpload = /upload|attach|file/i.test(edge.evidence);
    const isPayment = /stripe|pay|bill|checkout|webhook/i.test(edge.evidence);

    if (isUpload && !usedSlugs.has("file-upload")) {
      const targetChain = buildChainFromStart(edge.targetPath!, fileMap, outgoing, 5);
      addFlowIfValid(
        "file-upload",
        "upload",
        "File Upload Flow",
        `Detected upload API interaction (${edge.evidence}) connecting client code to backend upload handling.`,
        [{ file: src }, ...targetChain.map((item, i) => (i === 0 ? { file: item.file, edge } : item))]
      );
    } else if (isPayment && !usedSlugs.has("payment-flow")) {
      const targetChain = buildChainFromStart(edge.targetPath!, fileMap, outgoing, 5);
      addFlowIfValid(
        "payment-flow",
        "payment",
        "Payment / Billing Flow",
        `Detected billing API interaction (${edge.evidence}).`,
        [{ file: src }, ...targetChain.map((item, i) => (i === 0 ? { file: item.file, edge } : item))]
      );
    } else if (isTaskOrMain && !usedSlugs.has("frontend-backend-api")) {
      // Try starting from a component that imports the API client
      const callerDep = dependencies.find(
        (d) => d.targetPath === src.path && fileMap.get(d.sourcePath)?.category === "frontend"
      );
      const chain: Array<{ file: FlowFileInfo; edge?: ResolvedDependency }> = [];
      if (callerDep) {
        chain.push({ file: fileMap.get(callerDep.sourcePath)! });
        chain.push({ file: src, edge: callerDep });
      } else {
        chain.push({ file: src });
      }
      const backendChain = buildChainFromStart(edge.targetPath!, fileMap, outgoing, 5);
      for (let i = 0; i < backendChain.length; i++) {
        chain.push(i === 0 ? { file: backendChain[i].file, edge } : backendChain[i]);
      }
      addFlowIfValid(
        "frontend-backend-api",
        "frontend_backend",
        "Frontend to Backend API Flow",
        `Traces a verified API request (${edge.evidence}) from UI component through backend service and data layers.`,
        chain
      );
    }
  }

  // 4. Webhook / Payment backend route flow (if no client-initiated payment flow exists)
  if (!usedSlugs.has("payment-flow")) {
    const webhookRoute = serverRoutes.find((r) => /stripe|payment|billing|webhook/i.test(r.fullPath) || /stripe|billing/i.test(r.filePath));
    if (webhookRoute) {
      addFlowIfValid(
        "payment-flow",
        "payment",
        "Payment Webhook Flow",
        `Incoming webhook route ${webhookRoute.method} ${webhookRoute.fullPath} processed by backend billing logic.`,
        buildChainFromStart(webhookRoute.filePath, fileMap, outgoing, 5)
      );
    }
  }

  // 5. Database interaction flow (pick a service/model directly connected to DB)
  if (!usedSlugs.has("database-interaction")) {
    const dbDep = dependencies.find(
      (d) =>
        d.kind === "db_model" ||
        (d.targetPath && fileMap.get(d.targetPath)?.category === "database")
    );
    if (dbDep && dbDep.targetPath) {
      const callerDep = dependencies.find(
        (d) => d.targetPath === dbDep.sourcePath && ["controller", "service", "api"].includes(fileMap.get(d.sourcePath)?.category ?? "")
      );
      const chain: Array<{ file: FlowFileInfo; edge?: ResolvedDependency }> = [];
      if (callerDep) {
        chain.push({ file: fileMap.get(callerDep.sourcePath)! });
        chain.push({ file: fileMap.get(dbDep.sourcePath)!, edge: callerDep });
      } else {
        chain.push({ file: fileMap.get(dbDep.sourcePath)! });
      }
      chain.push({ file: fileMap.get(dbDep.targetPath)!, edge: dbDep });
      addFlowIfValid(
        "database-interaction",
        "database",
        "Database Interaction Flow",
        `Shows how application modules interact with ${fileMap.get(dbDep.targetPath)!.name}.`,
        chain
      );
    }
  }

  // 6. Auth route fallback (backend-only repos)
  if (!usedSlugs.has("user-login")) {
    const authRoute = serverRoutes.find((r) => /auth|login|token/i.test(r.fullPath));
    if (authRoute) {
      addFlowIfValid(
        "auth-api-flow",
        "auth",
        "Authentication API Flow",
        `Backend authentication flow starting at ${authRoute.method} ${authRoute.fullPath}.`,
        buildChainFromStart(authRoute.filePath, fileMap, outgoing, 6)
      );
    }
  }

  // 7. Fallback generic API request flow if we found routes but none of the above triggered
  if (flows.length === 0 && serverRoutes.length > 0) {
    const first = serverRoutes[0];
    addFlowIfValid(
      "api-request-flow",
      "api",
      "API Request Flow",
      `Traces request handling starting at ${first.method} ${first.fullPath}.`,
      buildChainFromStart(first.filePath, fileMap, outgoing, 6)
    );
  }

  return flows;
}
