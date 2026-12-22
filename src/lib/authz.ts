import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/db";

export async function getAuthenticatedUser() {
  const session = await auth();
  if (!session?.user?.id) return null;

  return {
    id: session.user.id,
    githubLogin: session.user.githubLogin ?? "",
  };
}

export async function requireProjectAccess(projectId: string) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          error: {
            code: "AUTH_REQUIRED",
            message: "Sign in with GitHub to access RepoLens projects.",
            recoveryAction: "Sign in and retry the request.",
            retryable: false,
          },
        },
        { status: 401 }
      ),
    };
  }

  const ownedProject = await prisma.project.findFirst({
    where: { id: projectId, userId: user.id },
    select: { id: true },
  });

  if (!ownedProject) {
    return {
      ok: false as const,
      response: NextResponse.json(
        {
          error: {
            code: "PROJECT_NOT_FOUND",
            message: "Project not found.",
            recoveryAction: "Return to your project list and select one of your projects.",
            retryable: false,
          },
        },
        { status: 404 }
      ),
    };
  }

  return { ok: true as const, user };
}

export function authenticationRequiredResponse() {
  return NextResponse.json(
    {
      error: {
        code: "AUTH_REQUIRED",
        message: "Sign in with GitHub to use RepoLens.",
        recoveryAction: "Open the login page and sign in with GitHub.",
        retryable: false,
      },
    },
    { status: 401 }
  );
}
