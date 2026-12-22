import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { retrieveRelevantChunks, verifyCitations } from "@/lib/retrieval";
import { generateRepoAnswer } from "@/lib/ai/provider";
import { errorToResponse } from "@/lib/apiHelpers";
import { truncate } from "@/lib/utils";
import { requireProjectAccess } from "@/lib/authz";

export const maxDuration = 120;

const schema = z.object({
  question: z.string().min(1).max(2000),
  conversationId: z.string().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const access = await requireProjectAccess(id);
    if (!access.ok) return access.response;
    const raw = await req.json().catch(() => null);
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "INVALID_REQUEST", message: "Please enter a valid question." } },
        { status: 400 }
      );
    }

    const project = await prisma.project.findUnique({
      where: { id },
      select: { id: true, name: true },
    });
    if (!project) {
      return NextResponse.json(
        { error: { code: "PROJECT_NOT_FOUND", message: "Project not found." } },
        { status: 404 }
      );
    }

    // Ensure conversation strictly belongs to this project
    let conversationId = parsed.data.conversationId;
    if (conversationId) {
      const existing = await prisma.conversation.findFirst({
        where: { id: conversationId, projectId: id },
      });
      if (!existing) conversationId = undefined;
    }
    if (!conversationId) {
      const conv = await prisma.conversation.create({
        data: {
          projectId: id,
          title: truncate(parsed.data.question.trim(), 56),
        },
      });
      conversationId = conv.id;
    }

    // Load prior history scoped strictly to this conversation & project
    const historyRows = await prisma.message.findMany({
      where: { conversationId, projectId: id },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { role: true, content: true },
    });

    // Save user message
    const userMsg = await prisma.message.create({
      data: {
        conversationId,
        projectId: id,
        role: "user",
        content: parsed.data.question.trim(),
      },
    });

    // Project-isolated retrieval
    const chunks = await retrieveRelevantChunks(id, parsed.data.question.trim(), 8);

    // Generate answer (real AI provider if configured, honest static retrieval otherwise)
    const answer = await generateRepoAnswer({
      projectName: project.name,
      question: parsed.data.question.trim(),
      history: [...historyRows].reverse().map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      })),
      chunks,
    });

    // Verify all citations against real indexed files/lines in SQLite
    const verifiedSources = await verifyCitations(id, answer.rawCitations, chunks);

    const assistantMsg = await prisma.message.create({
      data: {
        conversationId,
        projectId: id,
        role: "assistant",
        content: answer.content,
        sourcesJson: JSON.stringify(verifiedSources),
        aiProvider: answer.providerUsed,
        isVerified: verifiedSources.length > 0,
      },
    });

    await prisma.conversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date() },
    });

    return NextResponse.json({
      conversationId,
      userMessage: userMsg,
      assistantMessage: {
        ...assistantMsg,
        sources: verifiedSources,
      },
      isConfigured: answer.isConfigured,
    });
  } catch (err) {
    return errorToResponse(err);
  }
}
