"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import hljs from "highlight.js";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  GitCompareArrows,
  Loader2,
  Search,
  Sparkles,
  Star,
  X,
} from "lucide-react";
import { formatBytes } from "@/lib/utils";
import type { ApiEndpointRef, ImportRef, ParsedSymbol } from "@/lib/types";
import type { FileListItem } from "./types";
import { MarkdownRenderer } from "../MarkdownRenderer";
import { ErrorBanner } from "../ErrorBanner";

interface FileDetail extends FileListItem {
  content: string;
  parseNotes: string | null;
  imports: ImportRef[];
  exports: string[];
  apiEndpoints: ApiEndpointRef[];
  envVars: string[];
  symbols: ParsedSymbol[];
  outgoingDeps: Array<{ targetPath: string | null; kind: string; evidence: string; line: number | null; confidence: string }>;
  incomingDeps: Array<{ sourcePath: string; kind: string; evidence: string; line: number | null; confidence: string }>;
}

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  file?: FileListItem;
  children: TreeNode[];
}

function buildTree(files: FileListItem[]): TreeNode[] {
  const root: TreeNode[] = [];

  for (const file of files) {
    const parts = file.path.split("/");
    let currentLevel = root;
    let builtPath = "";

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      builtPath = builtPath ? `${builtPath}/${part}` : part;
      const isLast = i === parts.length - 1;

      if (isLast) {
        currentLevel.push({
          name: part,
          path: builtPath,
          isDir: false,
          file,
          children: [],
        });
      } else {
        let dirNode = currentLevel.find((n) => n.isDir && n.name === part);
        if (!dirNode) {
          dirNode = { name: part, path: builtPath, isDir: true, children: [] };
          currentLevel.push(dirNode);
        }
        currentLevel = dirNode.children;
      }
    }
  }

  function sortNodes(nodes: TreeNode[]) {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const n of nodes) if (n.isDir) sortNodes(n.children);
  }
  sortNodes(root);
  return root;
}

function getHljsLang(language: string): string | undefined {
  const map: Record<string, string> = {
    TypeScript: "typescript",
    JavaScript: "javascript",
    Python: "python",
    Java: "java",
    Go: "go",
    Rust: "rust",
    Ruby: "ruby",
    PHP: "php",
    "C#": "csharp",
    "C++": "cpp",
    C: "c",
    SQL: "sql",
    HTML: "xml",
    CSS: "css",
    JSON: "json",
    YAML: "yaml",
    Markdown: "markdown",
    Shell: "bash",
    Dockerfile: "dockerfile",
    XML: "xml",
  };
  return map[language];
}

export function FileExplorerView({
  projectId,
  initialPath,
  initialLine,
  onSelectFileUrl,
  onOpenImpact,
}: {
  projectId: string;
  initialPath?: string;
  initialLine?: number;
  onSelectFileUrl: (path: string) => void;
  onOpenImpact: (path: string) => void;
}) {
  const [files, setFiles] = useState<FileListItem[]>([]);
  const [loadingTree, setLoadingTree] = useState(true);
  const [filterText, setFilterText] = useState("");
  const [extFilter, setExtFilter] = useState("");
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());

  const [selectedPath, setSelectedPath] = useState<string | null>(initialPath ?? null);
  const [selectedFile, setSelectedFile] = useState<FileDetail | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const [highlightLine, setHighlightLine] = useState<number | null>(initialLine ?? null);
  const [rangeStart, setRangeStart] = useState<number | null>(null);
  const [rangeEnd, setRangeEnd] = useState<number | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [explaining, setExplaining] = useState(false);
  const [explanation, setExplanation] = useState<{
    text: string;
    isConfigured: boolean;
    providerUsed: string;
    rangeLabel?: string;
  } | null>(null);

  const codeContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLoadingTree(true);
    fetch(`/api/projects/${projectId}/files`)
      .then((r) => r.json())
      .then((data: { files?: FileListItem[] }) => {
        const list = data.files ?? [];
        setFiles(list);
        // Auto-expand top-level directories
        const dirs = new Set<string>();
        for (const f of list) {
          const parts = f.path.split("/");
          if (parts.length > 1) dirs.add(parts[0]);
          if (initialPath && initialPath.startsWith(parts[0])) {
            for (let i = 1; i < initialPath.split("/").length; i++) {
              dirs.add(initialPath.split("/").slice(0, i).join("/"));
            }
          }
        }
        setExpandedDirs(dirs);
        if (!initialPath && list.length > 0) {
          const readme = list.find((f) => /^readme/i.test(f.name)) ?? list[0];
          setSelectedPath(readme.path);
        }
      })
      .finally(() => setLoadingTree(false));
  }, [projectId, initialPath]);

  useEffect(() => {
    if (initialPath && initialPath !== selectedPath) {
      setSelectedPath(initialPath);
      setExpandedDirs((prev) => {
        const next = new Set(prev);
        const parts = initialPath.split("/");
        for (let i = 1; i < parts.length; i++) next.add(parts.slice(0, i).join("/"));
        return next;
      });
    }
    if (initialLine) setHighlightLine(initialLine);
  }, [initialPath, initialLine, selectedPath]);

  const loadFile = useCallback(
    async (filePath: string) => {
      setLoadingFile(true);
      setFileError(null);
      setExplanation(null);
      setRangeStart(null);
      setRangeEnd(null);
      try {
        const res = await fetch(
          `/api/projects/${projectId}/files/content?path=${encodeURIComponent(filePath)}`
        );
        const data = (await res.json()) as { file?: FileDetail; error?: { message: string } };
        if (!res.ok || !data.file) {
          setFileError(data.error?.message ?? "Could not load file content.");
          setSelectedFile(null);
          return;
        }
        setSelectedFile(data.file);
      } catch {
        setFileError("Failed to fetch file content from server.");
      } finally {
        setLoadingFile(false);
      }
    },
    [projectId]
  );

  useEffect(() => {
    if (selectedPath) loadFile(selectedPath);
  }, [selectedPath, loadFile]);

  // Scroll to target line when opened from citation/flow/search
  useEffect(() => {
    if (!highlightLine || !selectedFile) return;
    const timer = setTimeout(() => {
      const el = document.getElementById(`code-line-${highlightLine}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 100);
    return () => clearTimeout(timer);
  }, [highlightLine, selectedFile]);

  const extensions = useMemo(
    () => Array.from(new Set(files.map((f) => f.extension).filter(Boolean))).sort(),
    [files]
  );

  const filteredFiles = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return files.filter((f) => {
      if (extFilter && f.extension !== extFilter) return false;
      if (q && !f.path.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [files, filterText, extFilter]);

  const tree = useMemo(() => buildTree(filteredFiles), [filteredFiles]);

  const highlightedLines = useMemo(() => {
    if (!selectedFile) return [];
    const rawLines = selectedFile.content.split(/\r?\n/);
    const lang = getHljsLang(selectedFile.language);
    // Highlight whole block if reasonably sized, else plain text safely escaped
    if (rawLines.length <= 1200 && lang && hljs.getLanguage(lang)) {
      try {
        const html = hljs.highlight(selectedFile.content, { language: lang, ignoreIllegals: true }).value;
        return html.split(/\r?\n/);
      } catch {
        // Fallback to plain escaped lines
      }
    }
    return rawLines.map((line) =>
      line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    );
  }, [selectedFile]);

  function copyText(text: string, key: string) {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1500);
    });
  }

  function handleSelectFile(filePath: string, line?: number) {
    setSelectedPath(filePath);
    setHighlightLine(line ?? null);
    onSelectFileUrl(filePath);
  }

  function handleLineClick(lineNum: number, shiftKey: boolean) {
    if (shiftKey && rangeStart !== null) {
      const s = Math.min(rangeStart, lineNum);
      const e = Math.max(rangeStart, lineNum);
      setRangeStart(s);
      setRangeEnd(e);
    } else {
      setRangeStart(lineNum);
      setRangeEnd(null);
      setHighlightLine(lineNum);
    }
  }

  async function handleExplain(customStart?: number, customEnd?: number) {
    if (!selectedFile || explaining) return;
    setExplaining(true);
    try {
      const payload: { path: string; startLine?: number; endLine?: number } = {
        path: selectedFile.path,
      };
      const s = customStart ?? (rangeStart && rangeEnd ? rangeStart : undefined);
      const e = customEnd ?? (rangeStart && rangeEnd ? rangeEnd : undefined);
      if (s && e) {
        payload.startLine = s;
        payload.endLine = e;
      }

      const res = await fetch(`/api/projects/${projectId}/files/explain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        explanation?: string;
        isConfigured?: boolean;
        providerUsed?: string;
        error?: { message: string };
      };
      if (!res.ok || !data.explanation) {
        setExplanation({
          text: data.error?.message ?? "Could not explain this file right now.",
          isConfigured: false,
          providerUsed: "error",
        });
        return;
      }
      setExplanation({
        text: data.explanation,
        isConfigured: Boolean(data.isConfigured),
        providerUsed: data.providerUsed ?? "static-analysis",
        rangeLabel: s && e ? `Lines ${s}–${e}` : undefined,
      });
    } finally {
      setExplaining(false);
    }
  }

  function renderTreeNode(node: TreeNode, depth = 0) {
    if (node.isDir) {
      const expanded = filterText.trim().length > 0 || expandedDirs.has(node.path);
      return (
        <div key={node.path}>
          <button
            type="button"
            onClick={() =>
              setExpandedDirs((prev) => {
                const next = new Set(prev);
                if (next.has(node.path)) next.delete(node.path);
                else next.add(node.path);
                return next;
              })
            }
            style={{ paddingLeft: `${depth * 12 + 8}px` }}
            className="flex w-full items-center gap-1.5 rounded py-1 pr-2 text-left text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {expanded ? (
              <ChevronDown className="h-3 w-3 shrink-0" />
            ) : (
              <ChevronRight className="h-3 w-3 shrink-0" />
            )}
            {expanded ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-blue-500/80" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-blue-500/70" />
            )}
            <span className="truncate font-medium">{node.name}</span>
          </button>
          {expanded && <div>{node.children.map((c) => renderTreeNode(c, depth + 1))}</div>}
        </div>
      );
    }

    const active = node.path === selectedPath;
    const isDoc = node.file?.category === "docs";
    return (
      <button
        key={node.path}
        type="button"
        onClick={() => handleSelectFile(node.path)}
        style={{ paddingLeft: `${depth * 12 + 22}px` }}
        className={`flex w-full items-center gap-1.5 rounded py-1 pr-2 text-left font-mono text-[11px] transition-colors ${
          active
            ? "bg-blue-600/15 font-medium text-blue-600 dark:text-blue-400"
            : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        }`}
      >
        {isDoc ? (
          <FileText className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        ) : (
          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        )}
        <span className="truncate">{node.name}</span>
        {node.file?.isImportant && (
          <Star className="ml-auto h-2.5 w-2.5 shrink-0 fill-amber-500 text-amber-500" />
        )}
      </button>
    );
  }

  return (
    <div className="flex h-full flex-col md:flex-row">
      {/* Left Folder Tree */}
      <aside className="flex max-h-64 w-full shrink-0 flex-col border-b border-[var(--border-default)] bg-[var(--bg-surface)] md:max-h-none md:w-64 md:border-b-0 md:border-r lg:w-72">
        <div className="space-y-2 border-b border-[var(--border-default)] p-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Filter files…"
              className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] py-1 pl-8 pr-2 text-xs focus:border-blue-500 focus:outline-none"
            />
          </div>
          <select
            value={extFilter}
            onChange={(e) => setExtFilter(e.target.value)}
            aria-label="Filter by extension"
            className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-1 text-xs text-[var(--text-secondary)] focus:border-blue-500 focus:outline-none"
          >
            <option value="">All extensions ({files.length})</option>
            {extensions.map((ext) => (
              <option key={ext} value={ext}>
                .{ext}
              </option>
            ))}
          </select>
        </div>

        <div className="flex-1 overflow-y-auto p-1.5">
          {loadingTree ? (
            <div className="flex items-center justify-center py-8 text-xs text-[var(--text-muted)]">
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              Loading tree…
            </div>
          ) : tree.length === 0 ? (
            <p className="px-2 py-4 text-xs text-[var(--text-muted)]">No matching files.</p>
          ) : (
            tree.map((n) => renderTreeNode(n))
          )}
        </div>
      </aside>

      {/* Center Code Viewer + Right Context */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col xl:flex-row">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {loadingFile ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading file content…
            </div>
          ) : fileError ? (
            <div className="p-6">
              <ErrorBanner error={fileError} onRetry={() => selectedPath && loadFile(selectedPath)} />
            </div>
          ) : !selectedFile ? (
            <div className="flex flex-1 items-center justify-center text-xs text-[var(--text-muted)]">
              Select a file from the tree to inspect its source code and symbols.
            </div>
          ) : (
            <>
              {/* File Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-surface)] px-4 py-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-mono text-xs font-semibold text-[var(--text-primary)]">
                      {selectedFile.path}
                    </span>
                    <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                      {selectedFile.language}
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)]">
                      {selectedFile.lineCount} lines · {formatBytes(selectedFile.size)}
                    </span>
                    {selectedFile.analysisStatus === "redacted" && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                        Secrets redacted
                      </span>
                    )}
                  </div>
                  {selectedFile.parseNotes && (
                    <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                      {selectedFile.parseNotes}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => copyText(selectedFile.path, "path")}
                    className="inline-flex items-center gap-1 rounded border border-[var(--border-default)] px-2 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
                  >
                    {copiedKey === "path" ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                    Copy Path
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const snippet =
                        rangeStart && rangeEnd
                          ? selectedFile.content
                              .split(/\r?\n/)
                              .slice(rangeStart - 1, rangeEnd)
                              .join("\n")
                          : selectedFile.content;
                      copyText(snippet, "code");
                    }}
                    className="inline-flex items-center gap-1 rounded border border-[var(--border-default)] px-2 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
                  >
                    {copiedKey === "code" ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                    {rangeStart && rangeEnd ? `Copy L${rangeStart}-${rangeEnd}` : "Copy Code"}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenImpact(selectedFile.path)}
                    className="inline-flex items-center gap-1 rounded border border-[var(--border-default)] px-2 py-1 text-[11px] hover:bg-[var(--bg-hover)]"
                  >
                    <GitCompareArrows className="h-3 w-3" />
                    Impact
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExplain()}
                    disabled={explaining}
                    className="inline-flex items-center gap-1 rounded bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-60"
                  >
                    {explaining ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    {rangeStart && rangeEnd
                      ? `Explain L${rangeStart}–${rangeEnd}`
                      : "Explain This File"}
                  </button>
                </div>
              </div>

              {/* Explanation Panel */}
              {explanation && (
                <div className="max-h-72 overflow-y-auto border-b border-blue-500/30 bg-blue-500/5 px-4 py-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400">
                      <Sparkles className="h-3.5 w-3.5" />
                      {explanation.rangeLabel ? `Explanation (${explanation.rangeLabel})` : "File Explanation"}
                      <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] font-normal text-[var(--text-muted)]">
                        {explanation.providerUsed}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setExplanation(null)}
                      aria-label="Close explanation"
                      className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <MarkdownRenderer
                    content={explanation.text}
                    onOpenFile={(p, l) => handleSelectFile(p, l)}
                  />
                </div>
              )}

              {/* Range hint */}
              <div className="flex items-center justify-between border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-1 text-[10px] text-[var(--text-muted)]">
                <span>Click a line number to focus, Shift+Click another line to select a range for explanation.</span>
                {rangeStart && (
                  <button
                    type="button"
                    onClick={() => {
                      setRangeStart(null);
                      setRangeEnd(null);
                    }}
                    className="text-blue-600 hover:underline dark:text-blue-400"
                  >
                    Clear selection
                  </button>
                )}
              </div>

              {/* Code Lines */}
              <div ref={codeContainerRef} className="flex-1 overflow-auto bg-[var(--bg-canvas)] font-mono text-xs leading-5">
                <table className="w-full border-collapse">
                  <tbody>
                    {highlightedLines.map((htmlLine, idx) => {
                      const lineNum = idx + 1;
                      const inRange =
                        rangeStart !== null &&
                        rangeEnd !== null &&
                        lineNum >= rangeStart &&
                        lineNum <= rangeEnd;
                      const isFocused = highlightLine === lineNum || inRange;
                      return (
                        <tr
                          key={lineNum}
                          id={`code-line-${lineNum}`}
                          className={isFocused ? "bg-blue-500/15" : "hover:bg-[var(--bg-subtle)]/60"}
                        >
                          <td className="w-12 select-none border-r border-[var(--border-default)] pr-2 text-right align-top text-[11px] text-[var(--text-muted)]">
                            <button
                              type="button"
                              onClick={(e) => handleLineClick(lineNum, e.shiftKey)}
                              className="w-full py-0 text-right hover:text-blue-500"
                            >
                              {lineNum}
                            </button>
                          </td>
                          <td className="whitespace-pre pl-3 pr-4">
                            <span
                              className="hljs"
                              dangerouslySetInnerHTML={{ __html: htmlLine || " " }}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {/* Right Context Sidebar */}
        {selectedFile && (
          <aside className="hidden w-64 shrink-0 overflow-y-auto border-l border-[var(--border-default)] bg-[var(--bg-surface)] p-3.5 text-xs xl:block">
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Symbols ({selectedFile.symbols.length})
            </h3>
            {selectedFile.symbols.length === 0 ? (
              <p className="mb-4 text-[11px] text-[var(--text-muted)]">No symbols extracted.</p>
            ) : (
              <ul className="mb-4 space-y-1">
                {selectedFile.symbols.map((s) => (
                  <li key={`${s.name}-${s.startLine}`}>
                    <div className="flex items-center justify-between gap-1 rounded px-1.5 py-1 hover:bg-[var(--bg-subtle)]">
                      <button
                        type="button"
                        onClick={() => setHighlightLine(s.startLine)}
                        className="min-w-0 flex-1 truncate text-left font-mono text-[11px] text-[var(--text-primary)]"
                        title={s.signature}
                      >
                        {s.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExplain(s.startLine, s.endLine)}
                        title={`Explain ${s.name}`}
                        className="shrink-0 text-[10px] text-blue-600 hover:underline dark:text-blue-400"
                      >
                        L{s.startLine}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Imports ({selectedFile.imports.length})
            </h3>
            {selectedFile.imports.length === 0 ? (
              <p className="mb-4 text-[11px] text-[var(--text-muted)]">None detected.</p>
            ) : (
              <ul className="mb-4 space-y-1 font-mono text-[11px]">
                {selectedFile.imports.slice(0, 15).map((imp, idx) => (
                  <li key={`${imp.specifier}-${idx}`} className="truncate">
                    {imp.resolvedPath ? (
                      <button
                        type="button"
                        onClick={() => handleSelectFile(imp.resolvedPath!)}
                        className="truncate text-blue-600 hover:underline dark:text-blue-400"
                      >
                        {imp.resolvedPath}
                      </button>
                    ) : (
                      <span className="text-[var(--text-muted)]">{imp.specifier}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Used By ({selectedFile.incomingDeps.length})
            </h3>
            {selectedFile.incomingDeps.length === 0 ? (
              <p className="text-[11px] text-[var(--text-muted)]">No indexed dependents.</p>
            ) : (
              <ul className="space-y-1 font-mono text-[11px]">
                {Array.from(new Set(selectedFile.incomingDeps.map((d) => d.sourcePath))).map((src) => (
                  <li key={src} className="truncate">
                    <button
                      type="button"
                      onClick={() => handleSelectFile(src)}
                      className="truncate text-emerald-600 hover:underline dark:text-emerald-400"
                    >
                      {src}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
