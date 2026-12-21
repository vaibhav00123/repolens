import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { ensureDemoProject } from "@/lib/analysis/demoLoader";
import { fetchPublicGitHubRepo } from "@/lib/ingestion/githubFetcher";
import { runAnalysisPipeline } from "@/lib/analysis/pipeline";
import { errorToResponse } from "@/lib/apiHelpers";
import { RepoLensError } from "@/lib/types";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const project = await prisma.project.findUnique({ where: { id } });
    if (!project) {
      throw new RepoLensError(
        {
          code: "PROJECT_NOT_FOUND",
          message: "Project not found.",
          recoveryAction: "Return to the home page.",
          retryable: false,
        },
        404
      );
    }

    // Prevent concurrent duplicate analysis jobs
    if (project.analysisStatus === "running") {
      throw new RepoLensError(
        {
          code: "ANALYSIS_IN_PROGRESS",
          message: "An analysis run is already in progress for this project.",
          recoveryAction: "Wait for the current run to finish before retrying.",
          retryable: true,
        },
        409
      );
    }

    if (project.sourceType === "DEMO") {
      await ensureDemoProject(true);
      return NextResponse.json({ projectId: project.id, status: "completed" });
    }

    if (project.sourceType === "GITHUB" && project.repoUrl) {
      const fetched = await fetchPublicGitHubRepo(project.repoUrl);
      const run = await prisma.analysisRun.create({
        data: {
          projectId: project.id,
          revision: fetched.commitHash,
          status: "running",
          stage: "received",
          stageIndex: 1,
          totalStages: 8,
          progressMessage: "Re-fetching repository from GitHub…",
        },
      });
      await runAnalysisPipeline({
        projectId: project.id,
        projectName: project.name,
        runId: run.id,
        revision: fetched.commitHash,
        repoDescription: fetched.description,
        rawFiles: fetched.files,
        preExcluded: fetched.excluded,
      });
      return NextResponse.json({ projectId: project.id, runId: run.id, status: "completed" });
    }

    // For ZIP uploads, re-run static analysis over the stored repository files
    const storedFiles = await prisma.repositoryFile.findMany({
      where: { projectId: project.id },
      select: { path: true, content: true, size: true },
    });

    const run = await prisma.analysisRun.create({
      data: {
        projectId: project.id,
        revision: project.commitHash,
        status: "running",
        stage: "received",
        stageIndex: 1,
        totalStages: 8,
        progressMessage: "Re-analysing stored ZIP snapshot…",
      },
    });

    await runAnalysisPipeline({
      projectId: project.id,
      projectName: project.name,
      runId: run.id,
      revision: project.commitHash,
      rawFiles: storedFiles.map((f) => ({
        path: f.path,
        content: Buffer.from(f.content, "utf8"),
        size: f.size,
      })),
    });

    return NextResponse.json({ projectId: project.id, runId: run.id, status: "completed" });
  } catch (err) {
    return errorToResponse(err);
  }
}
