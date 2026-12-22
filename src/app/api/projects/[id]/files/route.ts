import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { errorToResponse } from "@/lib/apiHelpers";
import { requireProjectAccess } from "@/lib/authz";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const access = await requireProjectAccess(id);
    if (!access.ok) return access.response;
    const files = await prisma.repositoryFile.findMany({
      where: { projectId: id },
      orderBy: { path: "asc" },
      select: {
        id: true,
        path: true,
        name: true,
        folder: true,
        extension: true,
        language: true,
        size: true,
        lineCount: true,
        isImportant: true,
        isSensitive: true,
        category: true,
        analysisStatus: true,
      },
    });

    return NextResponse.json({ files });
  } catch (err) {
    return errorToResponse(err);
  }
}
