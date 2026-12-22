import { prisma } from "../db";

/**
 * Atomically claims a project for analysis. Exactly one concurrent caller can
 * transition a non-running project into the running state.
 */
export async function claimProjectAnalysis(projectId: string): Promise<boolean> {
  const result = await prisma.project.updateMany({
    where: {
      id: projectId,
      analysisStatus: { not: "running" },
    },
    data: {
      analysisStatus: "running",
      errorMessage: null,
      errorCode: null,
    },
  });
  return result.count === 1;
}
