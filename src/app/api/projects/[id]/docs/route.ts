import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { errorToResponse } from "@/lib/apiHelpers";
import { safeJsonParse } from "@/lib/utils";
import type { DocIssue } from "@/lib/types";
import { requireProjectAccess } from "@/lib/authz";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const access = await requireProjectAccess(id);
    if (!access.ok) return access.response;
    const project = await prisma.project.findUnique({
      where: { id },
      select: { docIssuesJson: true, commitHash: true },
    });
    if (!project) {
      return NextResponse.json({ error: { message: "Project not found" } }, { status: 404 });
    }

    const docFiles = await prisma.repositoryFile.findMany({
      where: { projectId: id, category: "docs" },
      orderBy: { path: "asc" },
      select: { id: true, path: true, name: true, lineCount: true, size: true, content: true },
    });

    const generatedDocs = await prisma.generatedDoc.findMany({
      where: { projectId: id },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({
      docFiles,
      docIssues: safeJsonParse<DocIssue[]>(project.docIssuesJson, []),
      generatedDocs,
      revision: project.commitHash,
    });
  } catch (err) {
    return errorToResponse(err);
  }
}
