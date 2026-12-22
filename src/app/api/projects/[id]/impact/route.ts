import { NextResponse } from "next/server";
import { computeFileImpact } from "@/lib/impact";
import { errorToResponse } from "@/lib/apiHelpers";
import { requireProjectAccess } from "@/lib/authz";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const access = await requireProjectAccess(id);
    if (!access.ok) return access.response;
    const filePath = new URL(req.url).searchParams.get("path")?.trim();
    if (!filePath) {
      return NextResponse.json(
        { error: { code: "MISSING_PATH", message: "Query parameter 'path' is required." } },
        { status: 400 }
      );
    }

    const impact = await computeFileImpact(id, filePath);
    if (!impact) {
      return NextResponse.json(
        {
          error: {
            code: "FILE_NOT_FOUND",
            message: `File "${filePath}" could not be found for impact analysis.`,
            recoveryAction: "Select an indexed file from the dropdown.",
            retryable: false,
          },
        },
        { status: 404 }
      );
    }

    return NextResponse.json({ impact });
  } catch (err) {
    return errorToResponse(err);
  }
}
