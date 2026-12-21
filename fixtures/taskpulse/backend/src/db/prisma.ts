import { PrismaClient } from "@prisma/client";

/**
 * Shared Prisma database client for all TaskPulse backend services.
 */
export const prisma = new PrismaClient({
  log: ["error", "warn"],
});

export async function connectDatabase(): Promise<void> {
  await prisma.$connect();
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}
