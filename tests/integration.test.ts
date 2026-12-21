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

let demoProjectId = "";
let isolatedProjectId = "";

beforeAll(async () => {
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

describe("End-to-End Integration (SQLite Persistence + Analysis + Retrieval + Isolation)", () => {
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

    // Ensure .env secret value is NOT stored anywhere in SQLite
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

  it("verifies citations against real files and refuses fabricated evidence", async () => {
    const verified = await verifyCitations(demoProjectId, [
      { filePath: "backend/src/services/AuthService.ts", startLine: 15, endLine: 25 },
      { filePath: "does/not/exist.ts", startLine: 1 },
    ]);
    expect(verified.length).toBe(1);
    expect(verified[0].filePath).toBe("backend/src/services/AuthService.ts");

    const noEvidenceAnswer = await generateRepoAnswer({
      projectName: "TaskPulse (Demo)",
      question: "Where is the blockchain smart contract?",
      history: [],
      chunks: [],
    });
    expect(noEvidenceAnswer.content).toContain("I couldn't verify this from the available repository content.");
  });
});
