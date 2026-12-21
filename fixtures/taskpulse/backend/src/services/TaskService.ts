import {
  createTaskRecord,
  listTasksByWorkspace,
  updateTaskRecord,
  type TaskStatus,
} from "../models/Task";

export class TaskService {
  async getWorkspaceTasks(workspaceId: string) {
    return listTasksByWorkspace(workspaceId);
  }

  async createTask(input: {
    title: string;
    description?: string;
    priority?: string;
    workspaceId: string;
    assigneeId?: string;
  }) {
    if (!input.title.trim()) {
      throw new Error("Task title is required");
    }
    return createTaskRecord(input);
  }

  async updateTask(
    id: string,
    patch: { title?: string; status?: TaskStatus; assigneeId?: string | null }
  ) {
    return updateTaskRecord(id, patch);
  }
}

export const taskService = new TaskService();
