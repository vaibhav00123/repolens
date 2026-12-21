import { NextResponse } from "next/server";
import { getAIProviderStatus } from "@/lib/ai/provider";

export async function GET() {
  return NextResponse.json(getAIProviderStatus());
}
