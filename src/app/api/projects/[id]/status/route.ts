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
    const project = await prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        analysisStatus: true,
        errorMessage: true,
        errorCode: true,
        analysisRuns: {
          orderBy: { startedAt: "desc" },
          take: 1,
        },
      },
    });

    if (!project) {
      return NextResponse.json({ error: { message: "Project not found" } }, { status: 404 });
    }

    return NextResponse.json({
      projectId: project.id,
      status: project.analysisStatus,
      errorMessage: project.errorMessage,
      run: project.analysisRuns[0] ?? null,
    });
  } catch (err) {
    return errorToResponse(err);
  }
}
