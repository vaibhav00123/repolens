import { Router } from "express";
import {
  loginController,
  meController,
  registerController,
} from "../controllers/AuthController";
import { requireAuth } from "../middleware/authMiddleware";

export const authRouter = Router();

authRouter.post("/register", registerController);
authRouter.post("/login", loginController);
authRouter.get("/me", requireAuth, meController);
