import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { prisma } from "@/lib/db";
import { extractZipSafely } from "@/lib/ingestion/zipExtractor";
import { runAnalysisPipeline } from "@/lib/analysis/pipeline";
import { errorToResponse } from "@/lib/apiHelpers";
import { LIMITS } from "@/lib/security";
import { RepoLensError } from "@/lib/types";
import { slugify } from "@/lib/utils";
import { authenticationRequiredResponse, getAuthenticatedUser } from "@/lib/authz";

export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return authenticationRequiredResponse();

    const formData = await req.formData().catch(() => null);
    if (!formData) {
      throw new RepoLensError({
        code: "INVALID_UPLOAD",
        message: "Expected a multipart form upload containing a ZIP file.",
        recoveryAction: "Select a .zip file using the Upload ZIP control.",
        retryable: true,
      });
    }

    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw new RepoLensError({
        code: "MISSING_FILE",
        message: "No ZIP file was attached to the upload request.",
        recoveryAction: "Choose a .zip archive of your repository and try again.",
        retryable: true,
      });
    }

    if (!file.name.toLowerCase().endsWith(".zip")) {
      throw new RepoLensError({
        code: "UNSUPPORTED_FILE_TYPE",
        message: `"${file.name}" is not a ZIP archive.`,
        reason: "RepoLens accepts .zip repository archives.",
        recoveryAction: "Compress your project folder as a .zip file and upload it again.",
        retryable: true,
      });
    }

    if (file.size > LIMITS.maxZipBytes) {
      throw new RepoLensError({
        code: "ZIP_TOO_LARGE",
        message: `File exceeds the ${Math.round(LIMITS.maxZipBytes / (1024 * 1024))} MB upload limit.`,
        reason: `Uploaded file is ${(file.size / (1024 * 1024)).toFixed(1)} MB.`,
        recoveryAction:
          "Exclude node_modules, .git, and build directories before zipping your repository.",
        retryable: true,
      }, 413);
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const extracted = await extractZipSafely(buffer);

    const baseProjectName =
      String(formData.get("projectName") ?? "").trim() ||
      file.name.replace(/\.zip$/i, "").replace(/[_-]+/g, " ").trim() ||
      "Uploaded Repository";
    const uniqueSuffix = crypto.randomBytes(3).toString("hex");
    const zipHash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 12);

    const project = await prisma.project.create({
      data: {
        slug: `${slugify(baseProjectName)}-${uniqueSuffix}`,
        userId: user.id,
        name: baseProjectName,
        sourceType: "ZIP",
        repoUrl: null,
        owner: "local-upload",
        repoName: file.name,
        defaultBranch: "upload",
        commitHash: `zip-${zipHash}`,
        analysisStatus: "running",
      },
    });

    const run = await prisma.analysisRun.create({
      data: {
        projectId: project.id,
        revision: `zip-${zipHash}`,
        status: "running",
        stage: "received",
        stageIndex: 1,
        totalStages: 8,
        progressMessage: `Extracted ${extracted.files.length} file(s) from ${file.name}.`,
      },
    });

    await runAnalysisPipeline({
      projectId: project.id,
      projectName: project.name,
      runId: run.id,
      revision: `zip-${zipHash}`,
      rawFiles: extracted.files,
      preExcluded: extracted.excluded,
    });

    return NextResponse.json(
      { projectId: project.id, runId: run.id, status: "completed" },
      { status: 201 }
    );
  } catch (err) {
    return errorToResponse(err);
  }
}
