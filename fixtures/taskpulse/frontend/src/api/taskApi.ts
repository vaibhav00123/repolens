export interface TaskItem {
  id: string;
  title: string;
  description?: string;
  status: "todo" | "in_progress" | "done";
  priority: "low" | "medium" | "high";
}

export async function fetchTasks(token: string): Promise<TaskItem[]> {
  const response = await fetch("/api/tasks", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error("Could not load tasks");
  const data = await response.json();
  return data.tasks;
}

export async function createTaskRequest(
  token: string,
  input: { title: string; priority?: string }
): Promise<TaskItem> {
  const response = await fetch("/api/tasks", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error("Could not create task");
  const data = await response.json();
  return data.task;
}

export async function uploadAttachmentRequest(
  token: string,
  payload: {
    taskId: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
  }
) {
  const response = await fetch("/api/uploads", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error("Upload failed");
  return response.json();
}
