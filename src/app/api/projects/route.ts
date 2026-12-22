import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { errorToResponse } from "@/lib/apiHelpers";
import { safeJsonParse } from "@/lib/utils";
import { authenticationRequiredResponse, getAuthenticatedUser } from "@/lib/authz";
import type { LanguageStat } from "@/lib/types";

export async function GET() {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return authenticationRequiredResponse();

    const projects = await prisma.project.findMany({
      where: { userId: user.id },
      orderBy: [{ updatedAt: "desc" }],
      select: {
        id: true,
        slug: true,
        name: true,
        sourceType: true,
        repoUrl: true,
        owner: true,
        repoName: true,
        defaultBranch: true,
        commitHash: true,
        primaryLanguage: true,
        description: true,
        totalFiles: true,
        totalFolders: true,
        totalLines: true,
        excludedCount: true,
        analysisStatus: true,
        errorMessage: true,
        frameworksJson: true,
        languagesJson: true,
        createdAt: true,
        lastAnalyzedAt: true,
      },
    });

    return NextResponse.json({
      projects: projects.map((p) => ({
        ...p,
        frameworks: safeJsonParse<string[]>(p.frameworksJson, []),
        languages: safeJsonParse<LanguageStat[]>(p.languagesJson, []),
      })),
    });
  } catch (err) {
    return errorToResponse(err);
  }
}
