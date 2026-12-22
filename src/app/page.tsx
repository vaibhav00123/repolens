import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { getAIProviderStatus } from "@/lib/ai/provider";
import { LandingClient } from "@/components/LandingClient";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const projects = await prisma.project.findMany({
    where: { userId: session.user.id },
    orderBy: [{ updatedAt: "desc" }],
    take: 12,
    select: {
      id: true,
      name: true,
      sourceType: true,
      owner: true,
      defaultBranch: true,
      primaryLanguage: true,
      totalFiles: true,
      analysisStatus: true,
      lastAnalyzedAt: true,
    },
  });

  const demo = projects.find((p) => p.sourceType === "DEMO" && p.analysisStatus === "completed");
  const aiStatus = getAIProviderStatus();

  return (
    <LandingClient
      initialProjects={projects.map((p) => ({
        ...p,
        lastAnalyzedAt: p.lastAnalyzedAt ? p.lastAnalyzedAt.toISOString() : null,
      }))}
      demoProjectId={demo?.id ?? null}
      aiConfigured={aiStatus.configured}
      user={{
        name: session.user.name ?? null,
        githubLogin: session.user.githubLogin ?? "",
        image: session.user.image ?? null,
      }}
    />
  );
}
