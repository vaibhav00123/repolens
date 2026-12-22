import type { Response } from "express";
import { z } from "zod";
import { taskService } from "../services/TaskService";
import type { AuthenticatedRequest } from "../middleware/authMiddleware";

const createTaskSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().optional(),
  priority: z.enum(["low", "medium", "high"]).optional(),
  assigneeId: z.string().optional(),
});

export async function listTasksController(
  req: AuthenticatedRequest,
  res: Response
) {
  const workspaceId = req.user?.workspaceId;
  if (!workspaceId) {
    res.status(400).json({ error: "No workspace associated with user" });
    return;
  }

  const tasks = await taskService.getWorkspaceTasks(workspaceId);
  res.json({ tasks });
}

export async function createTaskController(
  req: AuthenticatedRequest,
  res: Response
) {
  const parsed = createTaskSchema.safeParse(req.body);
  if (!parsed.success || !req.user?.workspaceId) {
    res.status(400).json({ error: "Invalid task payload" });
    return;
  }

  const task = await taskService.createTask({
    ...parsed.data,
    workspaceId: req.user.workspaceId,
  });
  res.status(201).json({ task });
}

export async function updateTaskController(
  req: AuthenticatedRequest,
  res: Response
) {
  const taskId = req.params.id;
  const task = await taskService.updateTask(taskId, req.body);
  res.json({ task });
}
