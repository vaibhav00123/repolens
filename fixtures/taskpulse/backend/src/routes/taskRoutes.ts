import { Router } from "express";
import {
  createTaskController,
  listTasksController,
  updateTaskController,
} from "../controllers/TaskController";
import { requireAuth } from "../middleware/authMiddleware";

export const taskRouter = Router();

taskRouter.use(requireAuth);
taskRouter.get("/", listTasksController);
taskRouter.post("/", createTaskController);
taskRouter.patch("/:id", updateTaskController);
