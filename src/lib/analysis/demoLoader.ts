import fs from "node:fs/promises";
import path from "node:path";
import { prisma } from "../db";
import type { RawRepoFile } from "../types";
import { normalizePosixPath } from "../utils";
import { runAnalysisPipeline } from "./pipeline";

const DEMO_SLUG = "taskpulse-demo";

async function walkDir(dir: string, baseDir: string, out: RawRepoFile[]) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkDir(fullPath, baseDir, out);
    } else if (entry.isFile()) {
      const content = await fs.readFile(fullPath);
      const rel = normalizePosixPath(path.relative(baseDir, fullPath));
      out.push({ path: rel, content, size: content.length });
    }
  }
}

export async function loadDemoFixtureFiles(): Promise<RawRepoFile[]> {
  const fixtureDir = path.join(process.cwd(), "fixtures", "taskpulse");
  const files: RawRepoFile[] = [];
  await walkDir(fixtureDir, fixtureDir, files);
  return files;
}

/**
 * Ensures the TaskPulse demo project exists and has been genuinely analyzed
 * by the real RepoLens static analysis pipeline (zero hardcoded analysis data).
 */
export async function ensureDemoProject(forceReanalyze = false, userId?: string): Promise<string> {
  const slug = userId ? `${DEMO_SLUG}-${userId}` : DEMO_SLUG;
  const existing = await prisma.project.findUnique({ where: { slug } });
  if (existing && existing.analysisStatus === "completed" && !forceReanalyze) {
    return existing.id;
  }

  const project =
    existing ??
    (await prisma.project.create({
      data: {
        slug,
        userId: userId ?? null,
        name: "TaskPulse (Demo)",
        sourceType: "DEMO",
        repoUrl: null,
        owner: "repolens-samples",
        repoName: "taskpulse",
        defaultBranch: "main",
        commitHash: "fixture-v1.2",
        analysisStatus: "pending",
      },
    }));

  const run = await prisma.analysisRun.create({
    data: {
      projectId: project.id,
      revision: "fixture-v1.2",
      status: "running",
      stage: "received",
      stageIndex: 1,
      totalStages: 8,
      progressMessage: "Loading bundled TaskPulse fixture repository…",
    },
  });

  const rawFiles = await loadDemoFixtureFiles();
  await runAnalysisPipeline({
    projectId: project.id,
    projectName: "TaskPulse (Demo)",
    runId: run.id,
    revision: "fixture-v1.2",
    repoDescription:
      "Full-stack team project and task management demo repository (React + Express + Prisma + JWT Auth + Stripe webhooks).",
    rawFiles,
  });

  return project.id;
}
