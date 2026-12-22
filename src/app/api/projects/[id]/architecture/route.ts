import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { buildArchitectureGraph } from "@/lib/analysis/architectureBuilder";
import { errorToResponse } from "@/lib/apiHelpers";
import { safeJsonParse } from "@/lib/utils";
import type { ApiEndpointRef, ConfidenceLevel, DependencyKind, FileCategory } from "@/lib/types";
import { requireProjectAccess } from "@/lib/authz";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const access = await requireProjectAccess(id);
    if (!access.ok) return access.response;
    const url = new URL(req.url);
    const includeExternal = url.searchParams.get("external") !== "false";

    const files = await prisma.repositoryFile.findMany({
      where: { projectId: id },
      include: {
        symbols: {
          orderBy: { startLine: "asc" },
          select: { name: true, kind: true, startLine: true, docComment: true },
        },
      },
    });

    if (files.length === 0) {
      return NextResponse.json({ nodes: [], edges: [], message: "No indexed files found." });
    }

    const deps = await prisma.dependency.findMany({
      where: { projectId: id },
    });

    const graph = buildArchitectureGraph(
      files.map((f) => ({
        id: f.id,
        path: f.path,
        name: f.name,
        category: f.category as FileCategory,
        language: f.language,
        isImportant: f.isImportant,
        lineCount: f.lineCount,
        symbols: f.symbols,
        apiEndpoints: safeJsonParse<ApiEndpointRef[]>(f.apiEndpointsJson, []),
      })),
      deps.map((d) => ({
        sourcePath: d.sourcePath,
        targetPath: d.targetPath,
        targetExternal: d.targetExternal,
        kind: d.kind as DependencyKind,
        evidence: d.evidence,
        line: d.line ?? undefined,
        confidence: (d.confidence === "verified" ? "verified" : "inferred") as ConfidenceLevel,
        symbolNames: safeJsonParse<string[]>(d.symbolNamesJson, []),
      })),
      includeExternal
    );

    return NextResponse.json(graph);
  } catch (err) {
    return errorToResponse(err);
  }
}
