import { ensureDemoProject } from "../src/lib/analysis/demoLoader";
import { prisma } from "../src/lib/db";

async function main() {
  console.log("Seeding RepoLens with analyzed TaskPulse demo project...");
  const projectId = await ensureDemoProject(true);
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  console.log(
    `Done! Project "${project?.name}" (${projectId}): ${project?.totalFiles} files, ${project?.excludedCount} excluded.`
  );
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
