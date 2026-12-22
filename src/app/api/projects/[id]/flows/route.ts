import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { errorToResponse } from "@/lib/apiHelpers";
import { safeJsonParse } from "@/lib/utils";
import type { FlowStep } from "@/lib/types";
import { requireProjectAccess } from "@/lib/authz";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const access = await requireProjectAccess(id);
    if (!access.ok) return access.response;
    const flows = await prisma.codeFlow.findMany({
      where: { projectId: id },
      orderBy: { title: "asc" },
    });

    return NextResponse.json({
      flows: flows.map((f) => ({
        id: f.id,
        slug: f.slug,
        category: f.category,
        title: f.title,
        description: f.description,
        entryFile: f.entryFile,
        confidence: f.confidence,
        steps: safeJsonParse<FlowStep[]>(f.stepsJson, []),
        mermaidDiagram: f.mermaidDiagram,
      })),
    });
  } catch (err) {
    return errorToResponse(err);
  }
}
