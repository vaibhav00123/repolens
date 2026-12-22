import { prisma } from "./db";
import { safeJsonParse } from "./utils";
import type { ApiEndpointRef, ConfidenceLevel } from "./types";

export interface ImpactNode {
  id: string;
  label: string;
  path: string;
  category: string;
  relation: "target" | "direct_dependent" | "indirect_dependent" | "direct_import" | "test";
  confidence: ConfidenceLevel;
  evidence?: string;
}

export interface ImpactEdge {
  id: string;
  source: string;
  target: string;
  kind: string;
  confidence: ConfidenceLevel;
  evidence: string;
}

export interface ImpactResult {
  targetFile: {
    path: string;
    name: string;
    category: string;
    language: string;
    lineCount: number;
    exports: string[];
  };
  directImports: Array<{ path: string; kind: string; evidence: string; line?: number | null; confidence: ConfidenceLevel }>;
  directDependents: Array<{ path: string; category: string; kind: string; evidence: string; line?: number | null; symbols: string[]; confidence: ConfidenceLevel }>;
  indirectDependents: Array<{ path: string; category: string; via: string; depth: number; confidence: ConfidenceLevel }>;
  associatedTests: Array<{ path: string; evidence: string; confidence: ConfidenceLevel }>;
  relatedEndpoints: Array<{ method: string; path: string; filePath: string; handler?: string }>;
  relatedSymbols: Array<{ name: string; kind: string; startLine: number; endLine: number; exported: boolean }>;
  summary: string;
  checklist: Array<{ id: string; category: string; filePath: string; action: string; priority: "high" | "medium" | "low" }>;
  graph: { nodes: ImpactNode[]; edges: ImpactEdge[] };
}

/**
 * Computes static dependency impact around a selected file strictly within projectId.
 */
export async function computeFileImpact(
  projectId: string,
  filePath: string
): Promise<ImpactResult | null> {
  const file = await prisma.repositoryFile.findUnique({
    where: { projectId_path: { projectId, path: filePath } },
    include: {
      symbols: { orderBy: { startLine: "asc" } },
    },
  });
  if (!file) return null;

  const allFiles = await prisma.repositoryFile.findMany({
    where: { projectId },
    select: { path: true, name: true, category: true, apiEndpointsJson: true },
  });
  const fileMap = new Map(allFiles.map((f) => [f.path, f]));

  const allDeps = await prisma.dependency.findMany({
    where: { projectId, targetPath: { not: null } },
  });

  // Direct imports (outgoing)
  const directImports = allDeps
    .filter((d) => d.sourcePath === filePath && d.targetPath)
    .map((d) => ({
      path: d.targetPath!,
      kind: d.kind,
      evidence: d.evidence,
      line: d.line,
      confidence: (d.confidence === "verified" ? "verified" : "inferred") as ConfidenceLevel,
    }));

  // Build reverse adjacency map: targetPath -> deps referencing it
  const reverseAdj = new Map<string, typeof allDeps>();
  for (const d of allDeps) {
    if (!d.targetPath) continue;
    const list = reverseAdj.get(d.targetPath) ?? [];
    list.push(d);
    reverseAdj.set(d.targetPath, list);
  }

  const directDepRows = reverseAdj.get(filePath) ?? [];
  const associatedTests: ImpactResult["associatedTests"] = [];
  const directDependents: ImpactResult["directDependents"] = [];

  for (const d of directDepRows) {
    const srcInfo = fileMap.get(d.sourcePath);
    const symbols = safeJsonParse<string[]>(d.symbolNamesJson, []);
    const conf: ConfidenceLevel = d.confidence === "verified" ? "verified" : "inferred";
    if (d.kind === "test_for" || srcInfo?.category === "test") {
      associatedTests.push({ path: d.sourcePath, evidence: d.evidence, confidence: conf });
    } else {
      directDependents.push({
        path: d.sourcePath,
        category: srcInfo?.category ?? "other",
        kind: d.kind,
        evidence: d.evidence,
        line: d.line,
        symbols,
        confidence: conf,
      });
    }
  }

  // BFS for indirect/transitive dependents (depth 2..4)
  const visited = new Set<string>([filePath, ...directDependents.map((d) => d.path), ...associatedTests.map((t) => t.path)]);
  const indirectDependents: ImpactResult["indirectDependents"] = [];
  const queue: Array<{ path: string; depth: number }> = directDependents.map((d) => ({
    path: d.path,
    depth: 1,
  }));

  while (queue.length > 0 && indirectDependents.length < 30) {
    const curr = queue.shift()!;
    if (curr.depth >= 4) continue;
    const callers = reverseAdj.get(curr.path) ?? [];
    for (const c of callers) {
      if (visited.has(c.sourcePath)) continue;
      visited.add(c.sourcePath);
      const srcInfo = fileMap.get(c.sourcePath);
      if (srcInfo?.category === "test" || c.kind === "test_for") {
        associatedTests.push({
          path: c.sourcePath,
          evidence: `Indirectly tests via ${curr.path}`,
          confidence: "inferred",
        });
        continue;
      }
      indirectDependents.push({
        path: c.sourcePath,
        category: srcInfo?.category ?? "other",
        via: curr.path,
        depth: curr.depth + 1,
        confidence: "inferred",
      });
      queue.push({ path: c.sourcePath, depth: curr.depth + 1 });
    }
  }

  // Collect related API endpoints across target + direct + indirect dependents
  const relatedEndpoints: ImpactResult["relatedEndpoints"] = [];
  const touchedPaths = new Set([
    filePath,
    ...directDependents.map((d) => d.path),
    ...indirectDependents.map((d) => d.path),
  ]);
  for (const p of touchedPaths) {
    const fInfo = fileMap.get(p);
    if (!fInfo) continue;
    const eps = safeJsonParse<ApiEndpointRef[]>(fInfo.apiEndpointsJson, []);
    for (const ep of eps) {
      if (ep.kind === "server_route") {
        relatedEndpoints.push({
          method: ep.method,
          path: ep.path,
          filePath: p,
          handler: ep.handler,
        });
      }
    }
  }

  // Build graph nodes & edges
  const nodeMap = new Map<string, ImpactNode>();
  nodeMap.set(filePath, {
    id: filePath,
    label: file.name,
    path: filePath,
    category: file.category,
    relation: "target",
    confidence: "verified",
  });

  const graphEdges: ImpactEdge[] = [];
  for (const d of directDependents) {
    nodeMap.set(d.path, {
      id: d.path,
      label: d.path.split("/").pop() ?? d.path,
      path: d.path,
      category: d.category,
      relation: "direct_dependent",
      confidence: d.confidence,
      evidence: d.evidence,
    });
    graphEdges.push({
      id: `in-${d.path}`,
      source: d.path,
      target: filePath,
      kind: d.kind,
      confidence: d.confidence,
      evidence: d.evidence,
    });
  }
  for (const ind of indirectDependents.slice(0, 12)) {
    if (!nodeMap.has(ind.path)) {
      nodeMap.set(ind.path, {
        id: ind.path,
        label: ind.path.split("/").pop() ?? ind.path,
        path: ind.path,
        category: ind.category,
        relation: "indirect_dependent",
        confidence: "inferred",
        evidence: `Depends on ${ind.via}`,
      });
    }
    graphEdges.push({
      id: `ind-${ind.path}-${ind.via}`,
      source: ind.path,
      target: ind.via,
      kind: "indirect",
      confidence: "inferred",
      evidence: `Transitive via ${ind.via}`,
    });
  }
  for (const t of associatedTests.slice(0, 6)) {
    nodeMap.set(t.path, {
      id: t.path,
      label: t.path.split("/").pop() ?? t.path,
      path: t.path,
      category: "test",
      relation: "test",
      confidence: t.confidence,
      evidence: t.evidence,
    });
    graphEdges.push({
      id: `test-${t.path}`,
      source: t.path,
      target: filePath,
      kind: "test_for",
      confidence: t.confidence,
      evidence: t.evidence,
    });
  }
  for (const imp of directImports.slice(0, 8)) {
    if (!nodeMap.has(imp.path)) {
      const info = fileMap.get(imp.path);
      nodeMap.set(imp.path, {
        id: imp.path,
        label: imp.path.split("/").pop() ?? imp.path,
        path: imp.path,
        category: info?.category ?? "other",
        relation: "direct_import",
        confidence: imp.confidence,
        evidence: imp.evidence,
      });
    }
    graphEdges.push({
      id: `out-${imp.path}`,
      source: filePath,
      target: imp.path,
      kind: imp.kind,
      confidence: imp.confidence,
      evidence: imp.evidence,
    });
  }

  // Build plain-English impact summary
  const impactedAreas = Array.from(
    new Set(directDependents.map((d) => d.category).filter((c) => c !== "other"))
  );
  const summary =
    directDependents.length === 0 && associatedTests.length === 0
      ? `No indexed repository files directly import ${file.path}. Static analysis cannot detect dynamic runtime lookups, reflection, or external consumers, so double-check usage before removing exported symbols.`
      : `Modifying ${file.path} directly affects ${directDependents.length} module(s)${
          impactedAreas.length ? ` (${impactedAreas.join(", ")})` : ""
        }${
          indirectDependents.length > 0
            ? `, plus ${indirectDependents.length} indirectly dependent file(s)`
            : ""
        }${
          associatedTests.length > 0
            ? ` and ${associatedTests.length} related test file(s)`
            : ""
        }.${
          relatedEndpoints.length > 0
            ? ` Connected API endpoints include ${relatedEndpoints
                .slice(0, 3)
                .map((e) => `${e.method} ${e.path}`)
                .join(", ")}.`
            : ""
        } Note: static analysis may not capture dynamic imports, runtime dispatch, or external callers.`;

  // Build actionable change checklist
  const checklist: ImpactResult["checklist"] = [
    {
      id: "chk-target",
      category: "Review Target",
      filePath: file.path,
      action: `Verify exported interfaces/contracts in ${file.name} before modifying behavior.`,
      priority: "high",
    },
    ...directDependents.slice(0, 10).map((d, idx) => ({
      id: `chk-dir-${idx}`,
      category: "Direct Dependent",
      filePath: d.path,
      action: `Check usage of ${d.symbols.length ? d.symbols.join(", ") : "imported symbols"} (${d.evidence}).`,
      priority: "high" as const,
    })),
    ...relatedEndpoints.slice(0, 5).map((e, idx) => ({
      id: `chk-api-${idx}`,
      category: "API Contract",
      filePath: e.filePath,
      action: `Confirm request/response compatibility for ${e.method} ${e.path}.`,
      priority: "medium" as const,
    })),
    ...associatedTests.slice(0, 8).map((t, idx) => ({
      id: `chk-test-${idx}`,
      category: "Tests",
      filePath: t.path,
      action: `Run and update assertions in ${t.path} (${t.confidence}).`,
      priority: "high" as const,
    })),
    ...indirectDependents.slice(0, 6).map((ind, idx) => ({
      id: `chk-ind-${idx}`,
      category: "Indirect Dependent",
      filePath: ind.path,
      action: `Sanity-check downstream impact via ${ind.via} (inferred, depth ${ind.depth}).`,
      priority: "low" as const,
    })),
  ];

  return {
    targetFile: {
      path: file.path,
      name: file.name,
      category: file.category,
      language: file.language,
      lineCount: file.lineCount,
      exports: safeJsonParse<string[]>(file.exportsJson, []),
    },
    directImports,
    directDependents,
    indirectDependents,
    associatedTests,
    relatedEndpoints,
    relatedSymbols: file.symbols.map((s) => ({
      name: s.name,
      kind: s.kind,
      startLine: s.startLine,
      endLine: s.endLine,
      exported: s.exported,
    })),
    summary,
    checklist,
    graph: {
      nodes: Array.from(nodeMap.values()),
      edges: graphEdges,
    },
  };
}
