"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BookOpen,
  Download,
  FilePlus2,
  Loader2,
  Search,
} from "lucide-react";
import { MarkdownRenderer } from "../MarkdownRenderer";
import type { DocIssue } from "@/lib/types";

interface DocFileItem {
  id: string;
  path: string;
  name: string;
  lineCount: number;
  size: number;
  content: string;
}

interface GeneratedDocItem {
  id: string;
  kind: string;
  title: string;
  content: string;
  revision: string | null;
  createdAt: string;
}

export function DocsView({
  projectId,
  onOpenFile,
}: {
  projectId: string;
  onOpenFile: (path: string, line?: number) => void;
}) {
  const [docFiles, setDocFiles] = useState<DocFileItem[]>([]);
  const [docIssues, setDocIssues] = useState<DocIssue[]>([]);
  const [generatedDocs, setGeneratedDocs] = useState<GeneratedDocItem[]>([]);
  const [search, setSearch] = useState("");
  const [selectedDoc, setSelectedDoc] = useState<{ kind: "repo" | "generated"; id: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);

  const loadDocs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/docs`);
      const data = (await res.json()) as {
        docFiles?: DocFileItem[];
        docIssues?: DocIssue[];
        generatedDocs?: GeneratedDocItem[];
      };
      const files = data.docFiles ?? [];
      setDocFiles(files);
      setDocIssues(data.docIssues ?? []);
      setGeneratedDocs(data.generatedDocs ?? []);
      setSelectedDoc((prev) =>
        prev ?? (files[0] ? { kind: "repo", id: files[0].id } : null)
      );
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadDocs();
  }, [loadDocs]);

  async function handleGenerateDoc() {
    if (generating) return;
    setGenerating(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/docs/generate`, {
        method: "POST",
      });
      const data = (await res.json()) as { doc?: GeneratedDocItem };
      if (res.ok && data.doc) {
        setGeneratedDocs((prev) => [data.doc!, ...prev]);
        setSelectedDoc({ kind: "generated", id: data.doc.id });
      }
    } finally {
      setGenerating(false);
    }
  }

  function handleDownload(title: string, content: string) {
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const filteredRepoDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return docFiles;
    return docFiles.filter(
      (d) => d.path.toLowerCase().includes(q) || d.content.toLowerCase().includes(q)
    );
  }, [docFiles, search]);

  const activeContent = useMemo(() => {
    if (!selectedDoc) return null;
    if (selectedDoc.kind === "repo") {
      const d = docFiles.find((x) => x.id === selectedDoc.id);
      return d ? { title: d.path, content: d.content, generated: false, revision: null } : null;
    }
    const g = generatedDocs.find((x) => x.id === selectedDoc.id);
    return g ? { title: g.title, content: g.content, generated: true, revision: g.revision } : null;
  }, [selectedDoc, docFiles, generatedDocs]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading project documentation…
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <BookOpen className="h-5 w-5 text-blue-500" />
            Documentation &amp; Project Knowledge
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            Search repo docs, verify referenced paths/scripts against code, and generate downloadable Markdown documentation.
          </p>
        </div>

        <button
          type="button"
          onClick={handleGenerateDoc}
          disabled={generating}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
        >
          {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FilePlus2 className="h-3.5 w-3.5" />}
          Generate Documentation
        </button>
      </div>

      {/* Potentially Outdated Documentation Alerts */}
      {docIssues.length > 0 && (
        <section className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
          <h2 className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4" />
            Potentially Outdated References ({docIssues.length})
          </h2>
          <div className="space-y-2">
            {docIssues.map((issue) => (
              <div
                key={issue.id}
                className="rounded-lg border border-amber-500/20 bg-[var(--bg-surface)] p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-[var(--text-primary)]">{issue.message}</span>
                  <button
                    type="button"
                    onClick={() => onOpenFile(issue.docPath, issue.line)}
                    className="font-mono text-[11px] text-blue-600 hover:underline dark:text-blue-400"
                  >
                    {issue.docPath}:{issue.line}
                  </button>
                </div>
                <pre className="mt-1.5 whitespace-pre-wrap break-words rounded bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
                  {issue.excerpt}
                </pre>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-4">
        {/* Sidebar list */}
        <aside className="space-y-4 lg:col-span-1">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search docs…"
              className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] py-1.5 pl-8 pr-2 text-xs focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <h3 className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Repository Docs ({filteredRepoDocs.length})
            </h3>
            {filteredRepoDocs.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No matching docs.</p>
            ) : (
              <ul className="space-y-1">
                {filteredRepoDocs.map((d) => (
                  <li key={d.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedDoc({ kind: "repo", id: d.id })}
                      className={`w-full truncate rounded-md px-2.5 py-1.5 text-left font-mono text-[11px] ${
                        selectedDoc?.kind === "repo" && selectedDoc.id === d.id
                          ? "bg-blue-600/15 font-medium text-blue-600 dark:text-blue-400"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      {d.path}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {generatedDocs.length > 0 && (
            <div>
              <h3 className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Generated Snapshots ({generatedDocs.length})
              </h3>
              <ul className="space-y-1">
                {generatedDocs.map((g) => (
                  <li key={g.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedDoc({ kind: "generated", id: g.id })}
                      className={`w-full truncate rounded-md px-2.5 py-1.5 text-left text-[11px] ${
                        selectedDoc?.kind === "generated" && selectedDoc.id === g.id
                          ? "bg-blue-600/15 font-medium text-blue-600 dark:text-blue-400"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                      }`}
                    >
                      {g.title}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>

        {/* Viewer */}
        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5 lg:col-span-3">
          {!activeContent ? (
            <p className="py-12 text-center text-xs text-[var(--text-muted)]">
              Select a document on the left or click &ldquo;Generate Documentation&rdquo; to create a snapshot.
            </p>
          ) : (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] pb-3">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold">{activeContent.title}</span>
                  {activeContent.generated && (
                    <span className="rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium text-blue-600 dark:text-blue-400">
                      Generated Content {activeContent.revision ? `(${activeContent.revision})` : ""}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleDownload(activeContent.title, activeContent.content)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-xs hover:bg-[var(--bg-hover)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download .md
                </button>
              </div>
              <MarkdownRenderer content={activeContent.content} onOpenFile={onOpenFile} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
