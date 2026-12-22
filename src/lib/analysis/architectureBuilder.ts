import type {
  ArchitectureEdge,
  ArchitectureNode,
  FileCategory,
  LanguageStat,
} from "../types";
import type { ResolvedDependency } from "./dependencyResolver";

const CATEGORY_LAYER: Record<FileCategory, number> = {
  frontend: 0,
  entry: 1,
  api: 2,
  middleware: 2,
  controller: 3,
  service: 4,
  model: 5,
  database: 6,
  config: 6,
  util: 4,
  test: 7,
  docs: 7,
  other: 4,
};

export interface ArchFileInput {
  id: string;
  path: string;
  name: string;
  category: FileCategory;
  language: string;
  isImportant: boolean;
  lineCount: number;
  symbols: Array<{ name: string; kind: string; startLine: number; docComment?: string | null }>;
  apiEndpoints: Array<{ method: string; path: string; handler?: string; line: number; kind: "server_route" | "router_mount" | "client_call" }>;
}

/**
 * Builds deterministic architecture graph nodes and edges strictly from resolved dependencies.
 * Never fabricates connections based on folder co-location.
 */
export function buildArchitectureGraph(
  files: ArchFileInput[],
  dependencies: ResolvedDependency[],
  includeExternal = true
): { nodes: ArchitectureNode[]; edges: ArchitectureEdge[] } {
  const fileMap = new Map(files.map((f) => [f.path, f]));
  const inDegree = new Map<string, number>();
  const outDegree = new Map<string, number>();

  for (const dep of dependencies) {
    if (dep.targetPath && fileMap.has(dep.targetPath)) {
      outDegree.set(dep.sourcePath, (outDegree.get(dep.sourcePath) ?? 0) + 1);
      inDegree.set(dep.targetPath, (inDegree.get(dep.targetPath) ?? 0) + 1);
    } else if (includeExternal && dep.targetExternal) {
      outDegree.set(dep.sourcePath, (outDegree.get(dep.sourcePath) ?? 0) + 1);
    }
  }

  // Keep relevant architectural files (skip docs/tests unless they have meaningful connections; cap at 90 nodes for legibility)
  const candidates = files
    .filter((f) => f.category !== "docs" && f.category !== "test")
    .filter((f) => {
      const deg = (inDegree.get(f.path) ?? 0) + (outDegree.get(f.path) ?? 0);
      return deg > 0 || f.isImportant || f.symbols.length > 0;
    })
    .sort((a, b) => {
      const scoreA = (a.isImportant ? 10 : 0) + (inDegree.get(a.path) ?? 0) + (outDegree.get(a.path) ?? 0);
      const scoreB = (b.isImportant ? 10 : 0) + (inDegree.get(b.path) ?? 0) + (outDegree.get(b.path) ?? 0);
      return scoreB - scoreA;
    })
    .slice(0, 80);

  const includedPaths = new Set(candidates.map((c) => c.path));

  const nodes: ArchitectureNode[] = candidates.map((f) => {
    const firstDoc = f.symbols.find((s) => s.docComment)?.docComment;
    const epSummary = f.apiEndpoints
      .filter((e) => e.kind === "server_route")
      .slice(0, 3)
      .map((e) => `${e.method} ${e.path}`)
      .join(", ");

    const description =
      firstDoc ??
      (epSummary
        ? `Exposes endpoints: ${epSummary}`
        : f.symbols.length > 0
          ? `Defines ${f.symbols.slice(0, 4).map((s) => s.name).join(", ")}`
          : `${f.language} ${f.category} module`);

    return {
      id: f.path,
      label: f.name,
      path: f.path,
      category: f.category,
      language: f.language,
      layer: CATEGORY_LAYER[f.category] ?? 4,
      isImportant: f.isImportant,
      symbolCount: f.symbols.length,
      lineCount: f.lineCount,
      description,
      inDegree: inDegree.get(f.path) ?? 0,
      outDegree: outDegree.get(f.path) ?? 0,
      symbols: f.symbols.slice(0, 12).map((s) => ({
        name: s.name,
        kind: s.kind,
        startLine: s.startLine,
      })),
      endpoints: f.apiEndpoints,
    };
  });

  const edges: ArchitectureEdge[] = [];
  const externalNodeMap = new Map<string, ArchitectureNode>();

  for (let i = 0; i < dependencies.length; i++) {
    const dep = dependencies[i];
    if (!includedPaths.has(dep.sourcePath)) continue;

    if (dep.targetPath && includedPaths.has(dep.targetPath)) {
      edges.push({
        id: `e-${i}-${dep.kind}`,
        source: dep.sourcePath,
        target: dep.targetPath,
        kind: dep.kind,
        confidence: dep.confidence,
        evidence: dep.evidence,
        line: dep.line,
        symbols: dep.symbolNames,
      });
    } else if (includeExternal && dep.targetExternal) {
      const extId = `ext:${dep.targetExternal}`;
      let extNode = externalNodeMap.get(extId);
      if (!extNode) {
        extNode = {
          id: extId,
          label: dep.targetExternal,
          path: extId,
          category: "database",
          language: "External",
          layer: 6,
          isImportant: false,
          symbolCount: 0,
          lineCount: 0,
          description: `External library/service detected via imports or configuration.`,
          inDegree: 0,
          outDegree: 0,
          isExternal: true,
          symbols: [],
          endpoints: [],
        };
        externalNodeMap.set(extId, extNode);
      }
      extNode.inDegree += 1;
      edges.push({
        id: `e-${i}-ext`,
        source: dep.sourcePath,
        target: extId,
        kind: "external_service",
        confidence: dep.confidence,
        evidence: dep.evidence,
        line: dep.line,
      });
    }
  }

  // Only include top external nodes so graph stays readable
  const extNodes = Array.from(externalNodeMap.values())
    .sort((a, b) => b.inDegree - a.inDegree)
    .slice(0, 8);
  const includedExt = new Set(extNodes.map((n) => n.id));

  return {
    nodes: [...nodes, ...extNodes],
    edges: edges.filter((e) => !e.target.startsWith("ext:") || includedExt.has(e.target)),
  };
}

/**
 * Generates an evidence-backed plain-English summary strictly from analyzed facts.
 */
export function buildProjectSummary(input: {
  name: string;
  description?: string;
  languages: LanguageStat[];
  frameworks: string[];
  totalFiles: number;
  totalFolders: number;
  entryPoints: Array<{ path: string; kind: string }>;
  serverRoutesCount: number;
  dbModelsCount: number;
  testFilesCount: number;
  externalServices: string[];
}): { summary: string; architectureSummary: string } {
  const primaryLang = input.languages[0]?.language ?? "mixed languages";
  const fwText =
    input.frameworks.length > 0
      ? ` built with ${input.frameworks.slice(0, 6).join(", ")}`
      : "";

  const baseDesc = input.description
    ? `${input.description.replace(/\.$/, "")}. `
    : `${input.name} is a ${primaryLang} repository${fwText}. `;

  const summary = `${baseDesc}RepoLens indexed ${input.totalFiles} source files across ${input.totalFolders} folders. ${
    input.frameworks.length > 0
      ? `Detected stack: ${input.frameworks.join(", ")}. `
      : ""
  }${
    input.serverRoutesCount > 0
      ? `Found ${input.serverRoutesCount} API endpoint declaration(s). `
      : ""
  }${
    input.dbModelsCount > 0
      ? `Identified ${input.dbModelsCount} database model(s)/table(s). `
      : ""
  }${
    input.testFilesCount > 0
      ? `Includes ${input.testFilesCount} test file(s).`
      : "No dedicated test files were detected under standard test conventions."
  }`.trim();

  const serverEntry = input.entryPoints.find((e) => e.kind === "server")?.path;
  const frontendEntry = input.entryPoints.find((e) => e.kind === "frontend")?.path;
  const schemaEntry = input.entryPoints.find((e) => e.kind === "schema")?.path;

  const parts: string[] = [];
  if (frontendEntry && serverEntry) {
    parts.push(
      `The project appears organized as a full-stack codebase with frontend entry at ${frontendEntry} and backend entry at ${serverEntry}.`
    );
  } else if (serverEntry) {
    parts.push(`Server execution starts near ${serverEntry}.`);
  } else if (frontendEntry) {
    parts.push(`Application UI execution starts near ${frontendEntry}.`);
  } else {
    parts.push(
      `No single standard entry file (e.g., server.ts/main.py) was conclusively identified; inspect the File Explorer to confirm the runtime entry point.`
    );
  }

  if (schemaEntry) {
    parts.push(`Database schema definitions are located in ${schemaEntry}.`);
  }
  if (input.externalServices.length > 0) {
    parts.push(
      `Detected external service/library integrations: ${input.externalServices.slice(0, 6).join(", ")}.`
    );
  }

  return {
    summary,
    architectureSummary: parts.join(" "),
  };
}
