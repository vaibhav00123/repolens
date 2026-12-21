import express from "express";
import { env } from "./config/env";
import { connectDatabase } from "./db/prisma";
import { authRouter } from "./routes/authRoutes";
import { taskRouter } from "./routes/taskRoutes";
import { uploadRouter } from "./routes/uploadRoutes";
import { webhookRouter } from "./routes/webhookRoutes";

export function createApp() {
  const app = express();

  app.use("/api/webhooks", webhookRouter);
  app.use(express.json());

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", service: "taskpulse-api" });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/tasks", taskRouter);
  app.use("/api/uploads", uploadRouter);

  return app;
}

async function main() {
  await connectDatabase();
  const app = createApp();
  app.listen(env.port, () => {
    console.log(`TaskPulse API running on port ${env.port}`);
  });
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Failed to start TaskPulse API:", err);
    process.exit(1);
  });
}
