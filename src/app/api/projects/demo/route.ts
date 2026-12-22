import { NextResponse } from "next/server";
import { ensureDemoProject } from "@/lib/analysis/demoLoader";
import { errorToResponse } from "@/lib/apiHelpers";
import { authenticationRequiredResponse, getAuthenticatedUser } from "@/lib/authz";

export async function POST(req: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return authenticationRequiredResponse();

    let force = false;
    try {
      const body = (await req.json()) as { force?: boolean };
      force = Boolean(body?.force);
    } catch {
      // Optional body
    }
    const projectId = await ensureDemoProject(force, user.id);
    return NextResponse.json({ projectId });
  } catch (err) {
    return errorToResponse(err);
  }
}
