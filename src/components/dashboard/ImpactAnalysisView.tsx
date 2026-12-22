"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Background,
  Controls,
  MarkerType,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import {
  Check,
  CheckSquare,
  Copy,
  FileCode2,
  GitCompareArrows,
  Loader2,
  Square,
} from "lucide-react";
import type { ImpactResult } from "@/lib/impact";
import type { FileListItem } from "./types";
import { useTheme } from "../ThemeProvider";

const RELATION_COLOR: Record<string, string> = {
  target: "#2563eb",
  direct_dependent: "#ef4444",
  indirect_dependent: "#f59e0b",
  test: "#10b981",
  direct_import: "#6366f1",
};

export function ImpactAnalysisView({
  projectId,
  initialPath,
  onOpenFile,
}: {
  projectId: string;
  initialPath?: string;
  onOpenFile: (path: string, line?: number) => void;
}) {
  const { theme } = useTheme();
  const [files, setFiles] = useState<FileListItem[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>(initialPath ?? "");
  const [impact, setImpact] = useState<ImpactResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [showChecklist, setShowChecklist] = useState(false);
  const [checkedItems, setCheckedItems] = useState<Set<string>>(new Set());
  const [copiedChecklist, setCopiedChecklist] = useState(false);

  useEffect(() => {
    fetch(`/api/projects/${projectId}/files`)
      .then((r) => r.json())
      .then((data: { files?: FileListItem[] }) => {
        const list = (data.files ?? []).filter((f) => f.category !== "docs");
        setFiles(list);
        if (!initialPath && list.length > 0) {
          const preferred =
            list.find((f) => f.category === "model") ??
            list.find((f) => f.category === "service") ??
            list.find((f) => f.isImportant) ??
            list[0];
          setSelectedPath(preferred.path);
        }
      });
  }, [projectId, initialPath]);

  useEffect(() => {
    if (!selectedPath) return;
    setLoading(true);
    setCheckedItems(new Set());
    fetch(`/api/projects/${projectId}/impact?path=${encodeURIComponent(selectedPath)}`)
      .then((r) => r.json())
      .then((data: { impact?: ImpactResult }) => {
        setImpact(data.impact ?? null);
      })
      .finally(() => setLoading(false));
  }, [projectId, selectedPath]);

  const { rfNodes, rfEdges } = useMemo(() => {
    if (!impact) return { rfNodes: [] as Node[], rfEdges: [] as Edge[] };

    const cols = new Map<string, typeof impact.graph.nodes>();
    for (const n of impact.graph.nodes) {
      const colKey =
        n.relation === "indirect_dependent"
          ? "0"
          : n.relation === "direct_dependent" || n.relation === "test"
            ? "1"
            : n.relation === "target"
              ? "2"
              : "3";
      const list = cols.get(colKey) ?? [];
      list.push(n);
      cols.set(colKey, list);
    }

    const nodes: Node[] = [];
    ["0", "1", "2", "3"].forEach((key, colIdx) => {
      const items = cols.get(key) ?? [];
      items.forEach((n, rowIdx) => {
        nodes.push({
          id: n.id,
          position: { x: colIdx * 230 + 24, y: rowIdx * 76 + 30 },
          data: { label: `${n.label}` },
          style: {
            background: theme === "dark" ? "#18181c" : "#ffffff",
            color: theme === "dark" ? "#f4f4f5" : "#09090b",
            border: `2px solid ${RELATION_COLOR[n.relation] ?? "#64748b"}`,
            borderRadius: 8,
            padding: "8px 12px",
            fontSize: 11,
            fontFamily: "var(--font-mono)",
            width: 175,
          },
        });
      });
    });

    const edges: Edge[] = impact.graph.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      animated: e.kind === "api_call",
      style: {
        stroke: e.confidence === "inferred" ? "#f59e0b" : theme === "dark" ? "#71717a" : "#71717a",
        strokeWidth: 1.5,
        strokeDasharray: e.confidence === "inferred" ? "4 3" : undefined,
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: e.confidence === "inferred" ? "#f59e0b" : "#71717a",
      },
    }));

    return { rfNodes: nodes, rfEdges: edges };
  }, [impact, theme]);

  function copyChecklistMarkdown() {
    if (!impact) return;
    const md = [
      `# Change Impact Checklist: ${impact.targetFile.path}`,
      "",
      ...impact.checklist.map(
        (c) => `- [${checkedItems.has(c.id) ? "x" : " "}] **[${c.priority.toUpperCase()}] ${c.category}:** \`${c.filePath}\` — ${c.action}`
      ),
    ].join("\n");
    navigator.clipboard.writeText(md).then(() => {
      setCopiedChecklist(true);
      setTimeout(() => setCopiedChecklist(false), 1500);
    });
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <GitCompareArrows className="h-5 w-5 text-blue-500" />
            Impact Analysis
          </h1>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
            Advisory static dependency analysis — never modifies repository files.
          </p>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <select
            value={selectedPath}
            onChange={(e) => setSelectedPath(e.target.value)}
            aria-label="Select file for impact analysis"
            className="max-w-xs rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none"
          >
            {files.map((f) => (
              <option key={f.path} value={f.path}>
                {f.path}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setShowChecklist(true)}
            disabled={!impact}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            <CheckSquare className="h-3.5 w-3.5" />
            Generate Change Checklist
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--text-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Computing dependency graph…
        </div>
      ) : !impact ? (
        <p className="text-xs text-[var(--text-muted)]">Select a file to inspect its impact radius.</p>
      ) : (
        <>
          {/* Summary */}
          <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">{impact.summary}</p>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3">
                <p className="text-[11px] text-[var(--text-muted)]">Direct Imports</p>
                <p className="font-mono text-xl font-semibold text-indigo-500">
                  {impact.directImports.length}
                </p>
              </div>
              <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3">
                <p className="text-[11px] text-[var(--text-muted)]">Direct Dependents</p>
                <p className="font-mono text-xl font-semibold text-red-500">
                  {impact.directDependents.length}
                </p>
              </div>
              <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3">
                <p className="text-[11px] text-[var(--text-muted)]">Indirect Dependents</p>
                <p className="font-mono text-xl font-semibold text-amber-500">
                  {impact.indirectDependents.length}
                </p>
              </div>
              <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3">
                <p className="text-[11px] text-[var(--text-muted)]">Associated Tests</p>
                <p className="font-mono text-xl font-semibold text-emerald-500">
                  {impact.associatedTests.length}
                </p>
              </div>
            </div>
          </div>

          {/* Interactive Impact Graph */}
          <div className="h-[420px] overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)]">
            <ReactFlow
              key={impact.targetFile.path}
              nodes={rfNodes}
              edges={rfEdges}
              fitView
              fitViewOptions={{ padding: 0.24 }}
              minZoom={0.2}
              maxZoom={2}
              onNodeClick={(_evt, node) => onOpenFile(node.id)}
              proOptions={{ hideAttribution: true }}
            >
              <Background gap={18} size={1} color={theme === "dark" ? "#26262c" : "#e4e4e7"} />
              <Controls showInteractive={false} />
            </ReactFlow>
          </div>

          {/* Dependency Breakdown Lists */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
              <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-red-500">
                Directly Affected Files ({impact.directDependents.length})
              </h2>
              {impact.directDependents.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No direct dependents detected.</p>
              ) : (
                <ul className="space-y-2">
                  {impact.directDependents.map((d) => (
                    <li key={d.path} className="rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] p-2.5 text-xs">
                      <button
                        type="button"
                        onClick={() => onOpenFile(d.path, d.line ?? undefined)}
                        className="flex items-center gap-1.5 font-mono font-medium text-blue-600 hover:underline dark:text-blue-400"
                      >
                        <FileCode2 className="h-3.5 w-3.5" />
                        {d.path}
                      </button>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                        {d.evidence} · <span className="uppercase">{d.confidence}</span>
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
              <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-amber-500">
                Indirect / Transitive ({impact.indirectDependents.length}) &amp; Tests ({impact.associatedTests.length})
              </h2>
              <ul className="space-y-2">
                {impact.associatedTests.map((t) => (
                  <li key={t.path} className="rounded-md border border-emerald-500/25 bg-emerald-500/5 p-2.5 text-xs">
                    <button
                      type="button"
                      onClick={() => onOpenFile(t.path)}
                      className="font-mono font-medium text-emerald-600 hover:underline dark:text-emerald-400"
                    >
                      [TEST] {t.path}
                    </button>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{t.evidence}</p>
                  </li>
                ))}
                {impact.indirectDependents.map((ind) => (
                  <li key={ind.path} className="rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] p-2.5 text-xs">
                    <button
                      type="button"
                      onClick={() => onOpenFile(ind.path)}
                      className="font-mono font-medium text-blue-600 hover:underline dark:text-blue-400"
                    >
                      {ind.path}
                    </button>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      Indirect via {ind.via} (depth {ind.depth}, inferred)
                    </p>
                  </li>
                ))}
                {impact.associatedTests.length === 0 && impact.indirectDependents.length === 0 && (
                  <p className="text-xs text-[var(--text-muted)]">None detected.</p>
                )}
              </ul>
            </div>
          </div>

          {/* Change Checklist */}
          {showChecklist && (
            <section className="rounded-xl border border-blue-500/30 bg-[var(--bg-surface)] p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">
                  Change Inspection Checklist ({checkedItems.size}/{impact.checklist.length})
                </h2>
                <button
                  type="button"
                  onClick={copyChecklistMarkdown}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-xs hover:bg-[var(--bg-hover)]"
                >
                  {copiedChecklist ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  Copy as Markdown
                </button>
              </div>
              <ul className="space-y-2">
                {impact.checklist.map((item) => {
                  const checked = checkedItems.has(item.id);
                  return (
                    <li
                      key={item.id}
                      className="flex items-start gap-2.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] p-2.5 text-xs"
                    >
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        aria-label={`Mark ${item.category} ${item.filePath} as inspected`}
                        onClick={() =>
                          setCheckedItems((prev) => {
                            const next = new Set(prev);
                            if (next.has(item.id)) next.delete(item.id);
                            else next.add(item.id);
                            return next;
                          })
                        }
                        className="mt-0.5 text-[var(--text-muted)] hover:text-blue-500"
                      >
                        {checked ? (
                          <CheckSquare className="h-4 w-4 text-emerald-500" />
                        ) : (
                          <Square className="h-4 w-4" />
                        )}
                      </button>
                      <div className={checked ? "opacity-60 line-through" : ""}>
                        <span className="font-semibold text-[var(--text-primary)]">{item.category}:</span>{" "}
                        <button
                          type="button"
                          onClick={() => onOpenFile(item.filePath)}
                          className="font-mono text-blue-600 hover:underline dark:text-blue-400"
                        >
                          {item.filePath}
                        </button>
                        <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{item.action}</p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
