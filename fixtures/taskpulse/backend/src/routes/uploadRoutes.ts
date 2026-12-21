import { Router } from "express";
import { requireAuth, type AuthenticatedRequest } from "../middleware/authMiddleware";
import { uploadService } from "../services/UploadService";

export const uploadRouter = Router();

uploadRouter.post("/", requireAuth, async (req: AuthenticatedRequest, res) => {
  try {
    const attachment = await uploadService.recordAttachment({
      taskId: String(req.body.taskId ?? ""),
      uploaderId: req.user?.id ?? "",
      filename: String(req.body.filename ?? "file.bin"),
      mimeType: String(req.body.mimeType ?? "application/octet-stream"),
      sizeBytes: Number(req.body.sizeBytes ?? 0),
    });
    res.status(201).json({ attachment });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "Upload failed",
    });
  }
});
