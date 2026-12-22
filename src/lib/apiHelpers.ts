import { NextResponse } from "next/server";
import { RepoLensError } from "./types";

export function errorToResponse(err: unknown) {
  if (err instanceof RepoLensError) {
    return NextResponse.json(
      { error: err.detail },
      { status: err.statusCode }
    );
  }

  console.error("[RepoLens API Error]", err);
  return NextResponse.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected server error occurred.",
        reason: "The request could not be completed due to an internal issue.",
        recoveryAction: "Please retry in a moment. If the problem persists, inspect server logs.",
        retryable: true,
      },
    },
    { status: 500 }
  );
}
