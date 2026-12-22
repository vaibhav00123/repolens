import { prisma } from "../db/prisma";
import { env } from "../config/env";
import path from "node:path";

export class UploadService {
  async recordAttachment(input: {
    taskId: string;
    uploaderId: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
  }) {
    const safeName = path.basename(input.filename);
    const maxBytes = env.maxUploadMb * 1024 * 1024;
    if (input.sizeBytes > maxBytes) {
      throw new Error(`Attachment exceeds ${env.maxUploadMb}MB limit`);
    }

    const storageKey = `${input.taskId}/${Date.now()}-${safeName}`;
    return prisma.attachment.create({
      data: {
        taskId: input.taskId,
        uploaderId: input.uploaderId,
        filename: safeName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        storageKey,
      },
    });
  }
}

export const uploadService = new UploadService();
