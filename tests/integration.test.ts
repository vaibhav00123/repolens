import { afterAll, beforeAll, describe, expect, it } from "vitest";
import JSZip from "jszip";
import crypto from "node:crypto";
import { prisma } from "@/lib/db";
import { ensureDemoProject } from "@/lib/analysis/demoLoader";
import { extractZipSafely } from "@/lib/ingestion/zipExtractor";
import { runAnalysisPipeline } from "@/lib/analysis/pipeline";
import { retrieveRelevantChunks, verifyCitations } from "@/lib/retrieval";
import { computeFileImpact } from "@/lib/impact";
import { generateRepoAnswer } from "@/lib/ai/provider";
import { claimProjectAnalysis } from "@/lib/analysis/runLock";

let demoProjectId = "";
let isolatedProjectId = "";

// These tests write real rows, so they only run against a throwaway
// database named by TEST_DATABASE_URL (see tests/setup.ts). Without it the
// suite is skipped instead of writing to DATABASE_URL, which on a deployed
// setup is production.
const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

beforeAll(async () => {
  if (!hasTestDatabase) return;
  demoProjectId = await ensureDemoProject(false);

  // Create a second isolated project via real ZIP extraction + pipeline
  const zip = new JSZip();
  zip.file("alpha-app/README.md", "# Alpha Secret Calculator\n\nComputes quantumFlux metrics.");
  zip.file(
    "alpha-app/src/quantum.ts",
    "export function computeQuantumFlux(x: number) { return x * 42; }\n"
  );
  zip.file(
    "alpha-app/.env",
    "SUPER_SECRET_ALPHA_TOKEN=topsecretvalue999\n"
  );
  zip.file(
    "alpha-app/services/quantumService.ts",
    "export function normalizeQuantumFlux(input: number) { return input * 42; }\n"
  );
  zip.file(
    "alpha-app/frontend/src/metricClient.ts",
    [
      'import { normalizeQuantumFlux as calculateFlux } from "../../services/quantumService";',
      "export function refreshMetric() {",
      "  return calculateFlux(2);",
      "}",
    ].join("\n")
  );
  const zipBuf = await zip.generateAsync({ type: "nodebuffer" });
  const extracted = await extractZipSafely(zipBuf);

  const proj = await prisma.project.create({
    data: {
      slug: `test-isolated-${crypto.randomBytes(3).toString("hex")}`,
      name: "Alpha Test ZIP",
      sourceType: "ZIP",
      defaultBranch: "upload",
      analysisStatus: "pending",
    },
  });
  isolatedProjectId = proj.id;

  const run = await prisma.analysisRun.create({
    data: { projectId: proj.id, status: "running", stage: "received", stageIndex: 1, totalStages: 8 },
  });

  await runAnalysisPipeline({
    projectId: proj.id,
    projectName: proj.name,
    runId: run.id,
    rawFiles: extracted.files,
    preExcluded: extracted.excluded,
  });
});

afterAll(async () => {
  if (isolatedProjectId) {
    await prisma.project.delete({ where: { id: isolatedProjectId } }).catch(() => {});
  }
  await prisma.$disconnect();
});

describe.skipIf(!hasTestDatabase)(
  "End-to-End Integration (PostgreSQL Persistence + Analysis + Retrieval + Isolation)",
  () => {
  it("analyzes TaskPulse fixture into persistent DB with verified flows and doc issue detection", async () => {
    const project = await prisma.project.findUnique({
      where: { id: demoProjectId },
      include: { flows: true, files: { select: { path: true, lineCount: true } } },
    });
    expect(project?.analysisStatus).toBe("completed");
    expect(project?.totalFiles).toBeGreaterThanOrEqual(25);
    expect(project?.flows.some((f) => f.slug === "user-login")).toBe(true);
    expect(project?.flows.some((f) => f.slug === "frontend-backend-api")).toBe(true);
    expect(JSON.parse(project?.docIssuesJson ?? "[]").length).toBeGreaterThanOrEqual(2);

    // Every flow step's line number must stay within its target file's actual lineCount
    const lineCounts = new Map(project!.files.map((f) => [f.path, f.lineCount]));
    for (const flow of project!.flows) {
      const steps = JSON.parse(flow.stepsJson) as Array<{ filePath: string; line?: number }>;
      for (const step of steps) {
        const maxLines = lineCounts.get(step.filePath) ?? 0;
        expect(maxLines).toBeGreaterThan(0);
        if (step.line !== undefined) {
          expect(step.line).toBeGreaterThanOrEqual(1);
          expect(step.line).toBeLessThanOrEqual(maxLines);
        }
      }
    }
  });

  it("isolates repository retrieval strictly by projectId and redacts .env secrets", async () => {
    // Searching for Alpha's unique function inside Demo project MUST return zero matches
    const crossLeak = await retrieveRelevantChunks(demoProjectId, "computeQuantumFlux", 5);
    expect(crossLeak.length).toBe(0);

    // Searching inside Alpha MUST find src/quantum.ts
    const ownHit = await retrieveRelevantChunks(isolatedProjectId, "computeQuantumFlux", 5);
    expect(ownHit.some((c) => c.filePath === "src/quantum.ts")).toBe(true);

    // Ensure .env secret value is NOT stored anywhere in the database
    const envFile = await prisma.repositoryFile.findUnique({
      where: { projectId_path: { projectId: isolatedProjectId, path: ".env" } },
    });
    expect(envFile?.content).toContain("SUPER_SECRET_ALPHA_TOKEN=[REDACTED]");
    expect(envFile?.content).not.toContain("topsecretvalue999");
  });

  it("computes accurate reverse-dependency impact analysis for User model", async () => {
    const impact = await computeFileImpact(demoProjectId, "backend/src/models/User.ts");
    expect(impact).not.toBeNull();
    expect(impact!.directDependents.some((d) => d.path === "backend/src/services/AuthService.ts")).toBe(true);
    expect(impact!.directDependents.some((d) => d.path === "backend/src/middleware/authMiddleware.ts")).toBe(true);
    expect(impact!.checklist.length).toBeGreaterThanOrEqual(3);
  });

  it("verifies citations only when a retrieved chunk exactly matches the indexed file", async () => {
    const chunks = await retrieveRelevantChunks(demoProjectId, "AuthService", 8);
    const authChunk = chunks.find((chunk) =>
      chunk.filePath === "backend/src/services/AuthService.ts"
    );
    expect(authChunk).toBeTruthy();
    if (!authChunk) throw new Error("Expected AuthService evidence chunk was not retrieved.");

    const allFiles = await prisma.repositoryFile.findMany({
      where: { projectId: demoProjectId },
      select: { path: true },
    });
    const existingButNotRetrieved = allFiles.find((file) =>
      !chunks.some((chunk) => chunk.filePath === file.path)
    );
    expect(existingButNotRetrieved).toBeTruthy();

    const validCitation = {
      filePath: authChunk.filePath,
      startLine: authChunk.startLine,
      endLine: authChunk.startLine,
      symbolName: authChunk.symbolName ?? undefined,
    };
    const verified = await verifyCitations(demoProjectId, [
      validCitation,
      { filePath: "does/not/exist.ts", startLine: 1, endLine: 1 },
      ...(existingButNotRetrieved
        ? [{ filePath: existingButNotRetrieved.path, startLine: 1, endLine: 1 }]
        : []),
    ], chunks);

    expect(verified).toHaveLength(1);
    expect(verified[0].filePath).toBe(authChunk.filePath);
    expect(verified[0].startLine).toBe(authChunk.startLine);
    expect(verified[0].verified).toBe(true);
    expect(verified[0].excerpt).toBeTruthy();

    const maximumRetrievedLine = Math.max(
      ...chunks
        .filter((chunk) => chunk.filePath === authChunk.filePath)
        .map((chunk) => chunk.endLine)
    );
    const outOfEvidence = await verifyCitations(demoProjectId, [{
      filePath: authChunk.filePath,
      startLine: maximumRetrievedLine + 1,
      endLine: maximumRetrievedLine + 1,
    }], chunks);
    expect(outOfEvidence).toEqual([]);

    const staleChunk = { ...authChunk, content: "not the indexed source text" };
    const staleEvidence = await verifyCitations(demoProjectId, [validCitation], [staleChunk]);
    expect(staleEvidence).toEqual([]);

    const noEvidenceAnswer = await generateRepoAnswer({
      projectName: "TaskPulse (Demo)",
      question: "Where is the blockchain smart contract?",
      history: [],
      chunks: [],
    });
    expect(noEvidenceAnswer.content).toContain("I couldn't verify this from the available repository content.");
  });

  it("allows only one concurrent analysis claim for a project", async () => {
    const project = await prisma.project.create({
      data: {
        slug: `test-analysis-lock-${crypto.randomBytes(3).toString("hex")}`,
        name: "Analysis Lock Test",
        sourceType: "ZIP",
        defaultBranch: "upload",
        analysisStatus: "completed",
      },
    });

    try {
      const results = await Promise.all([
        claimProjectAnalysis(project.id),
        claimProjectAnalysis(project.id),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);

      const locked = await prisma.project.findUnique({ where: { id: project.id } });
      expect(locked?.analysisStatus).toBe("running");
    } finally {
      await prisma.project.delete({ where: { id: project.id } });
    }
  });

  it("preserves the previous indexed snapshot when new snapshot persistence fails", async () => {
    const project = await prisma.project.create({
      data: {
        slug: `test-analysis-rollback-${crypto.randomBytes(3).toString("hex")}`,
        name: "Analysis Rollback Test",
        sourceType: "ZIP",
        defaultBranch: "upload",
        analysisStatus: "completed",
      },
    });

    try {
      await prisma.repositoryFile.create({
        data: {
          projectId: project.id,
          path: "previous.ts",
          name: "previous.ts",
          folder: "/",
          extension: ".ts",
          language: "TypeScript",
          size: 24,
          lineCount: 1,
          content: "export const previous = true;",
        },
      });
      const run = await prisma.analysisRun.create({
        data: {
          projectId: project.id,
          status: "running",
          stage: "received",
          stageIndex: 1,
          totalStages: 8,
        },
      });

      const duplicateContent = Buffer.from("export const replacement = true;\n");
      await expect(runAnalysisPipeline({
        projectId: project.id,
        projectName: project.name,
        runId: run.id,
        rawFiles: [
          { path: "duplicate.ts", content: duplicateContent, size: duplicateContent.length },
          { path: "duplicate.ts", content: duplicateContent, size: duplicateContent.length },
        ],
      })).rejects.toThrow();

      const preserved = await prisma.repositoryFile.findUnique({
        where: { projectId_path: { projectId: project.id, path: "previous.ts" } },
      });
      expect(preserved?.content).toBe("export const previous = true;");
      expect(await prisma.repositoryFile.count({ where: { projectId: project.id } })).toBe(1);
      expect((await prisma.project.findUnique({ where: { id: project.id } }))?.analysisStatus).toBe("failed");
    } finally {
      await prisma.project.delete({ where: { id: project.id } });
    }
  });


  it("runs ZIP ingestion through parsing, dependency linking, flow tracing, and retrieval", async () => {
    const project = await prisma.project.findUnique({
      where: { id: isolatedProjectId },
      include: { files: { select: { path: true } }, flows: true },
    });
    expect(project?.analysisStatus).toBe("completed");
    expect(project?.files.some((file) => file.path === "services/quantumService.ts")).toBe(true);
    expect(project?.files.some((file) => file.path === "frontend/src/metricClient.ts")).toBe(true);

    const symbols = await prisma.symbol.findMany({
      where: {
        projectId: isolatedProjectId,
        name: { in: ["refreshMetric", "normalizeQuantumFlux"] },
      },
    });
    expect(symbols.map((symbol) => symbol.name).sort()).toEqual([
      "normalizeQuantumFlux",
      "refreshMetric",
    ]);

    const dependency = await prisma.dependency.findFirst({
      where: {
        projectId: isolatedProjectId,
        sourcePath: "frontend/src/metricClient.ts",
        targetPath: "services/quantumService.ts",
      },
    });
    expect(dependency).toBeTruthy();

    const storedFlows = project?.flows.map((flow) =>
      JSON.parse(flow.stepsJson) as Array<{ symbolName?: string; filePath: string }>
    ) ?? [];
    expect(storedFlows.some((steps) =>
      steps.some((step) => step.symbolName === "refreshMetric") &&
      steps.some((step) => step.symbolName === "normalizeQuantumFlux")
    )).toBe(true);

    const retrieved = await retrieveRelevantChunks(isolatedProjectId, "normalizeQuantumFlux", 5);
    expect(retrieved.some((chunk) =>
      chunk.filePath === "services/quantumService.ts" &&
      chunk.content.includes("normalizeQuantumFlux")
    )).toBe(true);
  });

  it("re-analysis replaces the indexed snapshot without duplicating artifacts", async () => {
    const countsBefore = {
      files: await prisma.repositoryFile.count({ where: { projectId: isolatedProjectId } }),
      symbols: await prisma.symbol.count({ where: { projectId: isolatedProjectId } }),
      dependencies: await prisma.dependency.count({ where: { projectId: isolatedProjectId } }),
      chunks: await prisma.codeChunk.count({ where: { projectId: isolatedProjectId } }),
      flows: await prisma.codeFlow.count({ where: { projectId: isolatedProjectId } }),
    };
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: isolatedProjectId },
      select: { name: true, commitHash: true },
    });
    const storedFiles = await prisma.repositoryFile.findMany({
      where: { projectId: isolatedProjectId },
      select: { path: true, content: true, size: true },
    });
    const run = await prisma.analysisRun.create({
      data: {
        projectId: isolatedProjectId,
        revision: project.commitHash,
        status: "running",
        stage: "received",
        stageIndex: 1,
        totalStages: 8,
        progressMessage: "Running idempotent re-analysis regression test.",
      },
    });

    await runAnalysisPipeline({
      projectId: isolatedProjectId,
      projectName: project.name,
      runId: run.id,
      revision: project.commitHash,
      rawFiles: storedFiles.map((file) => ({
        path: file.path,
        content: Buffer.from(file.content, "utf8"),
        size: file.size,
      })),
    });

    const countsAfter = {
      files: await prisma.repositoryFile.count({ where: { projectId: isolatedProjectId } }),
      symbols: await prisma.symbol.count({ where: { projectId: isolatedProjectId } }),
      dependencies: await prisma.dependency.count({ where: { projectId: isolatedProjectId } }),
      chunks: await prisma.codeChunk.count({ where: { projectId: isolatedProjectId } }),
      flows: await prisma.codeFlow.count({ where: { projectId: isolatedProjectId } }),
    };
    expect(countsAfter).toEqual(countsBefore);
    expect((await prisma.project.findUnique({ where: { id: isolatedProjectId } }))?.analysisStatus).toBe("completed");
    expect((await prisma.analysisRun.findUnique({ where: { id: run.id } }))?.status).toBe("completed");
  });
});
