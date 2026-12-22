import { describe, expect, it } from "vitest";
import { TaskService } from "../src/services/TaskService";

describe("TaskService", () => {
  it("rejects empty task titles", async () => {
    const service = new TaskService();
    await expect(
      service.createTask({ title: "   ", workspaceId: "ws_1" })
    ).rejects.toThrow("Task title is required");
  });
});
