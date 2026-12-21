import { NextResponse } from "next/server";
import { ensureDemoProject } from "@/lib/analysis/demoLoader";
import { errorToResponse } from "@/lib/apiHelpers";

export async function POST(req: Request) {
  try {
    let force = false;
    try {
      const body = (await req.json()) as { force?: boolean };
      force = Boolean(body?.force);
    } catch {
      // Optional body
    }
    const projectId = await ensureDemoProject(force);
    return NextResponse.json({ projectId });
  } catch (err) {
    return errorToResponse(err);
  }
}
