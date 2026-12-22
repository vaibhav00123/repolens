import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { generateMarkdownDocumentation } from "@/lib/analysis/setupAndDocs";
import { errorToResponse } from "@/lib/apiHelpers";
import { safeJsonParse } from "@/lib/utils";
import type { SetupGuideData } from "@/lib/types";
import { requireProjectAccess } from "@/lib/authz";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const access = await requireProjectAccess(id);
    if (!access.ok) return access.response;
    const project = await prisma.project.findUnique({ where: { id } });
    if (!project) {
      return NextResponse.json({ error: { message: "Project not found" } }, { status: 404 });
    }

    const files = await prisma.repositoryFile.findMany({
      where: { projectId: id },
      orderBy: { path: "asc" },
      select: { path: true, category: true, lineCount: true, language: true },
    });

    const metadata = safeJsonParse<{
      serverRoutes?: Array<{ method: string; fullPath: string; filePath: string; handler?: string }>;
    }>(project.metadataJson, {});

    const setupGuide = safeJsonParse<SetupGuideData>(project.setupGuideJson, {
      runtimes: [],
      packageManagers: [],
      scripts: [],
      envVars: [],
      externalServices: [],
      missingOrWarnings: [],
      steps: [],
    });

    const content = generateMarkdownDocumentation({
      projectName: project.name,
      revision: project.commitHash,
      primaryLanguage: project.primaryLanguage,
      frameworks: safeJsonParse<string[]>(project.frameworksJson, []),
      summary: project.summary ?? "",
      architectureSummary: project.architectureSummary ?? "",
      files,
      serverRoutes: metadata.serverRoutes ?? [],
      setupGuide,
    });

    const doc = await prisma.generatedDoc.create({
      data: {
        projectId: id,
        kind: "full",
        title: `${project.name} — Technical Overview`,
        content,
        revision: project.commitHash,
      },
    });

    return NextResponse.json({ doc }, { status: 201 });
  } catch (err) {
    return errorToResponse(err);
  }
}
