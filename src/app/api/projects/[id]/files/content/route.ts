import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { errorToResponse } from "@/lib/apiHelpers";
import { safeJsonParse } from "@/lib/utils";
import type { ApiEndpointRef, ImportRef } from "@/lib/types";
import { requireProjectAccess } from "@/lib/authz";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const access = await requireProjectAccess(id);
    if (!access.ok) return access.response;
    const filePath = new URL(req.url).searchParams.get("path")?.trim();
    if (!filePath) {
      return NextResponse.json(
        { error: { code: "MISSING_PATH", message: "Query parameter 'path' is required." } },
        { status: 400 }
      );
    }

    const file = await prisma.repositoryFile.findUnique({
      where: { projectId_path: { projectId: id, path: filePath } },
      include: {
        symbols: { orderBy: { startLine: "asc" } },
        outgoingDeps: {
          where: { targetPath: { not: null } },
          select: { targetPath: true, kind: true, evidence: true, line: true, confidence: true },
        },
        incomingDeps: {
          select: { sourcePath: true, kind: true, evidence: true, line: true, confidence: true },
        },
      },
    });

    if (!file) {
      return NextResponse.json(
        {
          error: {
            code: "FILE_NOT_FOUND",
            message: `File "${filePath}" was not found in this project.`,
            recoveryAction: "Select a file from the left folder tree.",
            retryable: false,
          },
        },
        { status: 404 }
      );
    }

    return NextResponse.json({
      file: {
        id: file.id,
        path: file.path,
        name: file.name,
        folder: file.folder,
        extension: file.extension,
        language: file.language,
        size: file.size,
        lineCount: file.lineCount,
        content: file.content,
        isSensitive: file.isSensitive,
        isImportant: file.isImportant,
        category: file.category,
        analysisStatus: file.analysisStatus,
        parseNotes: file.parseNotes,
        imports: safeJsonParse<ImportRef[]>(file.importsJson, []),
        exports: safeJsonParse<string[]>(file.exportsJson, []),
        apiEndpoints: safeJsonParse<ApiEndpointRef[]>(file.apiEndpointsJson, []),
        envVars: safeJsonParse<string[]>(file.envVarsJson, []),
        symbols: file.symbols,
        outgoingDeps: file.outgoingDeps,
        incomingDeps: file.incomingDeps,
      },
    });
  } catch (err) {
    return errorToResponse(err);
  }
}
