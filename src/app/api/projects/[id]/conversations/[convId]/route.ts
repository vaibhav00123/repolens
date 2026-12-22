import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { errorToResponse } from "@/lib/apiHelpers";
import { requireProjectAccess } from "@/lib/authz";

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string; convId: string }> }
) {
  try {
    const { id, convId } = await context.params;
    const access = await requireProjectAccess(id);
    if (!access.ok) return access.response;
    const conv = await prisma.conversation.findFirst({
      where: { id: convId, projectId: id },
    });
    if (!conv) {
      return NextResponse.json({ error: { message: "Conversation not found" } }, { status: 404 });
    }
    await prisma.conversation.delete({ where: { id: convId } });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    return errorToResponse(err);
  }
}
