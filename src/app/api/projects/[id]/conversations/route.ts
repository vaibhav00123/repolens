import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { errorToResponse } from "@/lib/apiHelpers";
import { safeJsonParse } from "@/lib/utils";
import type { SourceCitation } from "@/lib/types";
import { requireProjectAccess } from "@/lib/authz";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const access = await requireProjectAccess(id);
    if (!access.ok) return access.response;
    const conversations = await prisma.conversation.findMany({
      where: { projectId: id },
      orderBy: { updatedAt: "desc" },
      include: {
        messages: { orderBy: { createdAt: "asc" } },
      },
    });

    return NextResponse.json({
      conversations: conversations.map((c) => ({
        ...c,
        messages: c.messages.map((m) => ({
          ...m,
          sources: safeJsonParse<SourceCitation[]>(m.sourcesJson, []),
        })),
      })),
    });
  } catch (err) {
    return errorToResponse(err);
  }
}

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const access = await requireProjectAccess(id);
    if (!access.ok) return access.response;
    const conv = await prisma.conversation.create({
      data: { projectId: id, title: "New Conversation" },
    });
    return NextResponse.json({ conversation: { ...conv, messages: [] } }, { status: 201 });
  } catch (err) {
    return errorToResponse(err);
  }
}
