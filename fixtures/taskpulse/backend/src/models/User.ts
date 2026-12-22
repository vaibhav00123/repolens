import { prisma } from "../db/prisma";

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: string;
  workspaceId: string | null;
}

export async function findUserByEmail(email: string) {
  return prisma.user.findUnique({ where: { email } });
}

export async function findUserById(id: string): Promise<PublicUser | null> {
  return prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      workspaceId: true,
    },
  });
}

export async function createUserRecord(input: {
  email: string;
  name: string;
  passwordHash: string;
  workspaceId: string;
}) {
  return prisma.user.create({ data: input });
}
