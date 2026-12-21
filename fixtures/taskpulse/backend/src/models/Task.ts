import { prisma } from "../db/prisma";

export type TaskStatus = "todo" | "in_progress" | "done";

export async function listTasksByWorkspace(workspaceId: string) {
  return prisma.task.findMany({
    where: { workspaceId },
    include: { assignee: true, attachments: true },
    orderBy: { createdAt: "desc" },
  });
}

export async function createTaskRecord(input: {
  title: string;
  description?: string;
  priority?: string;
  workspaceId: string;
  assigneeId?: string;
}) {
  return prisma.task.create({ data: input });
}

export async function updateTaskRecord(
  id: string,
  data: { title?: string; status?: TaskStatus; assigneeId?: string | null }
) {
  return prisma.task.update({ where: { id }, data });
}
