import { auth } from "@/auth";
import { prisma } from "@/lib/db";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { notFound, redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function ProjectDashboardPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const { id } = await params;
  const project = await prisma.project.findFirst({
    where: { id, userId: session.user.id },
    select: { id: true },
  });
  if (!project) notFound();

  return (
    <DashboardShell
      projectId={id}
      user={{
        name: session.user.name ?? null,
        githubLogin: session.user.githubLogin ?? "",
        image: session.user.image ?? null,
      }}
    />
  );
}
