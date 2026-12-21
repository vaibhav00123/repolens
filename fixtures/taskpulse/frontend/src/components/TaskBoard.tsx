import { useEffect, useState } from "react";
import {
  createTaskRequest,
  fetchTasks,
  uploadAttachmentRequest,
  type TaskItem,
} from "../api/taskApi";

interface TaskBoardProps {
  token: string;
}

export function TaskBoard({ token }: TaskBoardProps) {
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [newTitle, setNewTitle] = useState("");

  useEffect(() => {
    fetchTasks(token).then(setTasks).catch(console.error);
  }, [token]);

  async function handleAddTask() {
    if (!newTitle.trim()) return;
    const task = await createTaskRequest(token, { title: newTitle });
    setTasks((prev) => [task, ...prev]);
    setNewTitle("");
  }

  async function handleAttach(taskId: string) {
    await uploadAttachmentRequest(token, {
      taskId,
      filename: "notes.txt",
      mimeType: "text/plain",
      sizeBytes: 128,
    });
  }

  return (
    <section>
      <h2>Workspace Tasks</h2>
      <input
        value={newTitle}
        onChange={(e) => setNewTitle(e.target.value)}
        placeholder="New task title"
      />
      <button onClick={handleAddTask}>Add Task</button>
      <ul>
        {tasks.map((task) => (
          <li key={task.id}>
            <span>{task.title}</span>
            <button onClick={() => handleAttach(task.id)}>Attach File</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
