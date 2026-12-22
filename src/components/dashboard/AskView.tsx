"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  FileCode2,
  Info,
  Loader2,
  MessageSquarePlus,
  Send,
  Trash2,
} from "lucide-react";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { ErrorBanner } from "../ErrorBanner";
import type { ErrorDetail, SourceCitation } from "@/lib/types";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  sources: SourceCitation[];
  aiProvider: string | null;
  isVerified?: boolean;
  createdAt: string;
}

interface ConversationItem {
  id: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: string;
}

const SUGGESTED_QUESTIONS = [
  "Explain the overall architecture.",
  "Where is authentication implemented?",
  "How does the frontend communicate with the backend?",
  "Which file handles database connections?",
  "How do I run this project locally?",
  "What happens during file upload or webhooks?",
];

export function AskView({
  projectId,
  aiStatus,
  onOpenFile,
}: {
  projectId: string;
  aiStatus: { configured: boolean; provider: string | null; model: string | null; envHint: string } | null;
  onOpenFile: (path: string, line?: number) => void;
}) {
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<ErrorDetail | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadConversations = useCallback(async () => {
    setLoadingConversations(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/conversations`);
      const data = (await res.json().catch(() => ({}))) as {
        conversations?: ConversationItem[];
        error?: ErrorDetail;
      };
      if (!res.ok) {
        setError(data.error ?? {
          code: "CONVERSATIONS_LOAD_FAILED",
          message: "Could not load your conversation history.",
          recoveryAction: "Retry loading the conversation list.",
          retryable: true,
        });
        return;
      }
      const list = data.conversations ?? [];
      setConversations(list);
      setActiveConvId((prev) => prev ?? list[0]?.id ?? null);
    } catch {
      setError({
        code: "NETWORK_ERROR",
        message: "Failed to load conversation history.",
        recoveryAction: "Check your connection and retry.",
        retryable: true,
      });
    } finally {
      setLoadingConversations(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [conversations, activeConvId, sending]);

  const activeConversation =
    conversations.find((c) => c.id === activeConvId) ?? null;

  async function submitQuestion(text: string) {
    const q = text.trim();
    if (!q || sending) return;
    setSending(true);
    setError(null);

    try {
      const res = await fetch(`/api/projects/${projectId}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: q,
          conversationId: activeConvId ?? undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        conversationId?: string;
        assistantMessage?: ChatMessage;
        error?: ErrorDetail;
      };
      if (!res.ok || !data.conversationId) {
        setQuestion(q);
        setError(
          data.error ?? {
            code: "ASK_FAILED",
            message: "Unable to answer right now.",
            recoveryAction: "Your question has been kept in the input. Retry when the service is available.",
            retryable: true,
          }
        );
        return;
      }

      setQuestion("");
      setActiveConvId(data.conversationId);
      await loadConversations();
    } catch {
      setQuestion(q);
      setError({
        code: "NETWORK_ERROR",
        message: "Failed to reach the server.",
        recoveryAction: "Your question has been kept in the input. Check your connection and retry.",
        retryable: true,
      });
    } finally {
      setSending(false);
    }
  }

  async function handleDeleteConversation(convId: string) {
    if (deletingId) return;
    setDeletingId(convId);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/conversations/${convId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setError({
          code: "DELETE_CONVERSATION_FAILED",
          message: "Could not delete this conversation.",
          recoveryAction: "Refresh the conversation list and try again.",
          retryable: true,
        });
        return;
      }
      setConversations((prev) => prev.filter((conversation) => conversation.id !== convId));
      if (activeConvId === convId) setActiveConvId(null);
    } catch {
      setError({
        code: "NETWORK_ERROR",
        message: "Failed to delete the conversation.",
        recoveryAction: "Check your connection and try again.",
        retryable: true,
      });
    } finally {
      setDeletingId(null);
    }
  }

  async function handleCopyAnswer(msg: ChatMessage) {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId(null), 1500);
    } catch {
      setError({
        code: "CLIPBOARD_UNAVAILABLE",
        message: "Could not copy this answer.",
        recoveryAction: "Select the answer text and copy it manually.",
        retryable: false,
      });
    }
  }

  return (
    <div className="flex h-full flex-col md:flex-row">
      {/* Conversation History Sidebar */}
      <aside className="flex max-h-44 w-full shrink-0 flex-col border-b border-[var(--border-default)] bg-[var(--bg-surface)] md:max-h-none md:w-60 md:border-b-0 md:border-r">
        <div className="border-b border-[var(--border-default)] p-3">
          <button
            type="button"
            onClick={() => {
              setActiveConvId(null);
              setError(null);
            }}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            New Chat
          </button>
        </div>
        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {loadingConversations ? (
            <p className="flex items-center gap-2 px-2 py-3 text-[11px] text-[var(--text-muted)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Loading conversations…
            </p>
          ) : conversations.length === 0 ? (
            <p className="px-2 py-3 text-[11px] text-[var(--text-muted)]">
              No conversations yet.
            </p>
          ) : (
            conversations.map((c) => (
              <div
                key={c.id}
                className={`group flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-xs ${
                  c.id === activeConvId
                    ? "bg-blue-600/10 text-blue-600 dark:text-blue-400"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveConvId(c.id)}
                  className="min-w-0 flex-1 truncate text-left"
                >
                  {c.title}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteConversation(c.id)}
                  aria-label={`Delete conversation: ${c.title}`}
                  disabled={deletingId === c.id || sending}
                  className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:text-red-500 disabled:opacity-40"
                >
                  {deletingId === c.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Trash2 className="h-3 w-3" />
                  )}
                </button>
              </div>
            ))
          )}
        </div>
      </aside>

      {/* Main Chat Pane */}
      <div className="flex min-h-0 flex-1 flex-col">
        {aiStatus && !aiStatus.configured && (
          <div className="flex items-start gap-2.5 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              <strong>No AI provider configured:</strong> RepoLens runs in{" "}
              <strong>Deterministic Static Retrieval</strong> mode and returns verified matching source files &amp; line ranges. To enable natural-language AI synthesis, set{" "}
              <code className="font-mono">OPENAI_API_KEY</code>,{" "}
              <code className="font-mono">ANTHROPIC_API_KEY</code>, or{" "}
              <code className="font-mono">GEMINI_API_KEY</code> in <code className="font-mono">.env</code>.
            </p>
          </div>
        )}

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6">
          <div className="mx-auto max-w-3xl space-y-5">
            {!activeConversation || activeConversation.messages.length === 0 ? (
              <div className="py-8 text-center">
                <h1 className="text-lg font-bold">Ask RepoLens</h1>
                <p className="mx-auto mt-1 max-w-md text-xs text-[var(--text-secondary)]">
                  Ask questions about this repository. RepoLens shows clickable file and line references when it can verify them, and tells you when the available code is not enough.
                </p>
                <div className="mt-6 grid grid-cols-1 gap-2 text-left sm:grid-cols-2">
                  {SUGGESTED_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => submitQuestion(q)}
                      className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)] transition-colors hover:border-blue-500/50 hover:text-[var(--text-primary)]"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              activeConversation.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={msg.role === "user" ? "flex justify-end" : "flex justify-start"}
                >
                  {msg.role === "user" ? (
                    <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-blue-600 px-4 py-2.5 text-sm text-white">
                      {msg.content}
                    </div>
                  ) : (
                    <div className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
                      <div className="mb-2 flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
                        <span className="flex items-center gap-2">
                          <span className="font-mono uppercase">
                            {msg.aiProvider ?? "repolens"}
                          </span>
                          <span className={`rounded px-1.5 py-0.5 font-sans normal-case ${msg.isVerified
                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                            : "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                          }`}>
                            {msg.isVerified ? "Evidence checked" : "Not verified"}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyAnswer(msg)}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                        >
                          {copiedId === msg.id ? (
                            <Check className="h-3 w-3 text-emerald-500" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          Copy
                        </button>
                      </div>

                      <MarkdownRenderer content={msg.content} onOpenFile={onOpenFile} />

                      {msg.sources && msg.sources.length > 0 ? (
                        <div className="mt-4 border-t border-[var(--border-default)] pt-3">
                          <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                            Verified Source References ({msg.sources.length})
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {msg.sources.map((src, idx) => (
                              <button
                                key={`${src.filePath}-${src.startLine}-${idx}`}
                                type="button"
                                onClick={() => onOpenFile(src.filePath, src.startLine)}
                                className="inline-flex items-center gap-1.5 rounded-md border border-blue-500/30 bg-blue-500/10 px-2 py-1 font-mono text-[11px] text-blue-600 hover:bg-blue-500/20 dark:text-blue-400"
                              >
                                <FileCode2 className="h-3 w-3" />
                                {src.filePath}
                                {src.startLine ? `:${src.startLine}` : ""}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <p className="mt-3 border-t border-[var(--border-default)] pt-3 text-[11px] text-[var(--text-muted)]">
                          No source citation was verified for this response. Treat repository-specific details as unconfirmed.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}

            {sending && (
              <div role="status" aria-live="polite" className="flex items-center gap-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--text-muted)]">
                <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
                Retrieving repository evidence…
              </div>
            )}

            {error && (
              <ErrorBanner
                error={error}
                onRetry={question.trim() ? () => submitQuestion(question) : loadConversations}
              />
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitQuestion(question);
          }}
          className="border-t border-[var(--border-default)] bg-[var(--bg-surface)] px-4 py-3"
        >
          <div className="mx-auto flex max-w-3xl gap-2">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={sending}
              aria-label="Ask a question about this repository"
              placeholder="Ask about this repository's code, routes, auth, database, or setup…"
              className="flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3.5 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={sending || !question.trim()}
              aria-label="Send question"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              <Send className="h-4 w-4" />
              <span className="hidden sm:inline">Ask</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
