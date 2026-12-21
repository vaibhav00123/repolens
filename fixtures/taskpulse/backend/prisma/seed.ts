import { prisma } from "./prisma";
import bcrypt from "bcryptjs";

async function seed() {
  const workspace = await prisma.workspace.create({
    data: { name: "Demo Engineering", plan: "free" },
  });

  const passwordHash = await bcrypt.hash("changeme-demo", 10);
  const user = await prisma.user.create({
    data: {
      email: "demo@taskpulse.local",
      name: "Demo Developer",
      passwordHash,
      workspaceId: workspace.id,
    },
  });

  await prisma.task.create({
    data: {
      title: "Review API authentication flow",
      workspaceId: workspace.id,
      assigneeId: user.id,
      priority: "high",
    },
  });
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
