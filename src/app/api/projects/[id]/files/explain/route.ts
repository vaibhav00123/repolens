import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { generateFileExplanation } from "@/lib/ai/provider";
import { errorToResponse } from "@/lib/apiHelpers";
import { safeJsonParse } from "@/lib/utils";
import type { ImportRef } from "@/lib/types";
import { requireProjectAccess } from "@/lib/authz";

export const maxDuration = 120;

const schema = z.object({
  path: z.string().min(1),
  startLine: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const access = await requireProjectAccess(id);
    if (!access.ok) return access.response;
    const body = await req.json().catch(() => null);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "INVALID_REQUEST", message: "A valid file path is required." } },
        { status: 400 }
      );
    }

    const project = await prisma.project.findUnique({ where: { id }, select: { name: true } });
    const file = await prisma.repositoryFile.findUnique({
      where: { projectId_path: { projectId: id, path: parsed.data.path } },
      include: {
        symbols: { orderBy: { startLine: "asc" } },
        incomingDeps: { select: { sourcePath: true } },
      },
    });

    if (!project || !file) {
      return NextResponse.json(
        { error: { code: "FILE_NOT_FOUND", message: "File not found in this project." } },
        { status: 404 }
      );
    }

    const result = await generateFileExplanation({
      projectName: project.name,
      filePath: file.path,
      language: file.language,
      category: file.category,
      content: file.content,
      startLine: parsed.data.startLine,
      endLine: parsed.data.endLine,
      symbols: file.symbols,
      imports: safeJsonParse<ImportRef[]>(file.importsJson, []),
      dependents: Array.from(new Set(file.incomingDeps.map((d) => d.sourcePath))),
    });

    return NextResponse.json(result);
  } catch (err) {
    return errorToResponse(err);
  }
}
