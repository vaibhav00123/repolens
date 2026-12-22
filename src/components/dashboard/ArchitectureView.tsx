"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  useReactFlow,
  ReactFlowProvider,
} from "@xyflow/react";
import {
  Eye,
  EyeOff,
  FileCode2,
  GitCompareArrows,
  Loader2,
  Maximize2,
  Search,
  X,
} from "lucide-react";
import type { ArchitectureEdge, ArchitectureNode } from "@/lib/types";
import { useTheme } from "../ThemeProvider";

const CATEGORY_STYLE: Record<
  string,
  { color: string; label: string; badgeBg: string }
> = {
  frontend: { color: "#3b82f6", label: "Frontend", badgeBg: "rgba(59,130,246,0.14)" },
  entry: { color: "#8b5cf6", label: "Entry Point", badgeBg: "rgba(139,92,246,0.14)" },
  api: { color: "#10b981", label: "API Route", badgeBg: "rgba(16,185,129,0.14)" },
  middleware: { color: "#14b8a6", label: "Middleware", badgeBg: "rgba(20,184,166,0.14)" },
  controller: { color: "#06b6d4", label: "Controller", badgeBg: "rgba(6,182,212,0.14)" },
  service: { color: "#f59e0b", label: "Service", badgeBg: "rgba(245,158,11,0.14)" },
  model: { color: "#ec4899", label: "Model", badgeBg: "rgba(236,72,153,0.14)" },
  database: { color: "#6366f1", label: "Database / Ext", badgeBg: "rgba(99,102,241,0.14)" },
  config: { color: "#64748b", label: "Config", badgeBg: "rgba(100,116,139,0.14)" },
  util: { color: "#94a3b8", label: "Utility", badgeBg: "rgba(148,163,184,0.14)" },
  other: { color: "#71717a", label: "Module", badgeBg: "rgba(113,113,122,0.14)" },
};

interface ArchNodeData extends Record<string, unknown> {
  raw: ArchitectureNode;
  dimmed: boolean;
  selected: boolean;
  relation: "none" | "selected" | "upstream" | "downstream";
}

function CustomArchNode({ data }: NodeProps<Node<ArchNodeData>>) {
  const { raw, dimmed, relation } = data;
  const meta = CATEGORY_STYLE[raw.category] ?? CATEGORY_STYLE.other;
  const ring =
    relation === "selected"
      ? "ring-2 ring-blue-500"
      : relation === "upstream"
        ? "ring-2 ring-amber-500/80"
        : relation === "downstream"
          ? "ring-2 ring-emerald-500/80"
          : "";

  return (
    <div
      style={{ borderColor: meta.color, opacity: dimmed ? 0.25 : 1 }}
      className={`w-[186px] rounded-lg border-[1.5px] bg-[var(--bg-surface)] px-3 py-2 shadow-sm transition-opacity ${
        raw.isExternal ? "border-dashed" : ""
      } ${ring}`}
    >
      <Handle type="target" position={Position.Left} className="!h-2 !w-2 !bg-[var(--border-strong)]" />
      <div className="flex items-center justify-between gap-1.5">
        <span
          style={{ backgroundColor: meta.badgeBg, color: meta.color }}
          className="rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide"
        >
          {raw.isExternal ? "External" : meta.label}
        </span>
        {raw.symbolCount > 0 && (
          <span className="font-mono text-[9px] text-[var(--text-muted)]">
            {raw.symbolCount} sym
          </span>
        )}
      </div>
      <p className="mt-1 truncate font-mono text-[11px] font-semibold text-[var(--text-primary)]">
        {raw.label}
      </p>
      {!raw.isExternal && (
        <p className="truncate text-[9px] text-[var(--text-muted)]">
          {raw.path.includes("/") ? raw.path.slice(0, raw.path.lastIndexOf("/")) : "/"}
        </p>
      )}
      <Handle type="source" position={Position.Right} className="!h-2 !w-2 !bg-[var(--border-strong)]" />
    </div>
  );
}

const nodeTypes = { archNode: CustomArchNode };

function ArchitectureInner({
  projectId,
  onOpenFile,
  onOpenImpact,
}: {
  projectId: string;
  onOpenFile: (path: string, line?: number) => void;
  onOpenImpact: (path: string) => void;
}) {
  const { theme } = useTheme();
  const { fitView } = useReactFlow();

  const [rawNodes, setRawNodes] = useState<ArchitectureNode[]>([]);
  const [rawEdges, setRawEdges] = useState<ArchitectureEdge[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [showExternal, setShowExternal] = useState(true);
  const [hiddenCategories, setHiddenCategories] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/projects/${projectId}/architecture?external=${showExternal}`)
      .then((r) => r.json())
      .then((data: { nodes?: ArchitectureNode[]; edges?: ArchitectureEdge[] }) => {
        setRawNodes(data.nodes ?? []);
        setRawEdges(data.edges ?? []);
      })
      .finally(() => setLoading(false));
  }, [projectId, showExternal]);

  const availableCategories = useMemo(
    () => Array.from(new Set(rawNodes.map((n) => n.category))).sort(),
    [rawNodes]
  );

  const toggleCategory = (cat: string) => {
    setHiddenCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  // Compute direct upstream & downstream sets when a node is selected
  const { upstreamIds, downstreamIds, visibleNodes, visibleEdges } = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = rawNodes.filter((n) => {
      if (hiddenCategories.has(n.category)) return false;
      return true;
    });
    const visibleIds = new Set(filtered.map((n) => n.id));
    const vEdges = rawEdges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target));

    const up = new Set<string>();
    const down = new Set<string>();
    if (selectedId) {
      for (const e of vEdges) {
        if (e.target === selectedId) up.add(e.source);
        if (e.source === selectedId) down.add(e.target);
      }
    }

    // Deterministic layered layout
    const byLayer = new Map<number, ArchitectureNode[]>();
    for (const n of filtered) {
      const list = byLayer.get(n.layer) ?? [];
      list.push(n);
      byLayer.set(n.layer, list);
    }
    const sortedLayers = Array.from(byLayer.keys()).sort((a, b) => a - b);

    const rfNodes: Node<ArchNodeData>[] = [];
    sortedLayers.forEach((lk, col) => {
      const items = (byLayer.get(lk) ?? []).sort((a, b) => a.label.localeCompare(b.label));
      items.forEach((n, row) => {
        const matchesSearch =
          !query || n.label.toLowerCase().includes(query) || n.path.toLowerCase().includes(query);
        const isConnected =
          !selectedId || n.id === selectedId || up.has(n.id) || down.has(n.id);
        const relation: ArchNodeData["relation"] =
          n.id === selectedId
            ? "selected"
            : up.has(n.id)
              ? "upstream"
              : down.has(n.id)
                ? "downstream"
                : "none";

        rfNodes.push({
          id: n.id,
          type: "archNode",
          position: { x: col * 245 + 24, y: row * 94 + 24 },
          data: {
            raw: n,
            dimmed: !matchesSearch || !isConnected,
            selected: n.id === selectedId,
            relation,
          },
        });
      });
    });

    const rfEdges: Edge[] = vEdges.map((e) => {
      const touchesSelection =
        !selectedId || e.source === selectedId || e.target === selectedId;
      const stroke =
        e.kind === "api_call"
          ? "#10b981"
          : e.kind === "db_model"
            ? "#6366f1"
            : e.kind === "external_service"
              ? "#a855f7"
              : theme === "dark"
                ? "#52525b"
                : "#a1a1aa";
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        animated: e.kind === "api_call" && touchesSelection,
        label: e.kind === "api_call" ? "API" : e.confidence === "inferred" ? "inferred" : undefined,
        labelStyle: { fontSize: 9, fill: theme === "dark" ? "#a1a1aa" : "#52525b" },
        style: {
          stroke,
          strokeWidth: touchesSelection && selectedId ? 2.2 : e.kind === "api_call" ? 2 : 1.25,
          strokeDasharray: e.confidence === "inferred" ? "4 3" : undefined,
          opacity: touchesSelection ? 1 : 0.14,
        },
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke },
      };
    });

    return {
      upstreamIds: up,
      downstreamIds: down,
      visibleNodes: rfNodes,
      visibleEdges: rfEdges,
    };
  }, [rawNodes, rawEdges, search, hiddenCategories, selectedId, theme]);

  const selectedNode = useMemo(
    () => rawNodes.find((n) => n.id === selectedId) ?? null,
    [rawNodes, selectedId]
  );

  const handleFitView = useCallback(() => {
    fitView({ padding: 0.18, duration: 250 });
  }, [fitView]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-[var(--text-muted)]">
        <Loader2 className="h-4 w-4 animate-spin" />
        Building architecture graph from extracted dependencies…
      </div>
    );
  }

  if (rawNodes.length === 0) {
    return (
      <div className="m-6 rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-8 text-center">
        <p className="text-sm font-medium">Insufficient dependency evidence for an architecture graph.</p>
        <p className="mt-1 text-xs text-[var(--text-muted)]">
          RepoLens only renders nodes and edges derived from real imports, routes, and configuration files.
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-surface)] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search nodes…"
              className="w-44 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] py-1 pl-8 pr-2.5 text-xs focus:border-blue-500 focus:outline-none sm:w-52"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowExternal((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium ${
              showExternal
                ? "border-purple-500/40 bg-purple-500/10 text-purple-600 dark:text-purple-300"
                : "border-[var(--border-default)] text-[var(--text-muted)]"
            }`}
          >
            {showExternal ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
            External Services
          </button>
          <button
            type="button"
            onClick={handleFitView}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
          >
            <Maximize2 className="h-3 w-3" />
            Fit View
          </button>
          {selectedId && (
            <button
              type="button"
              onClick={() => setSelectedId(null)}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] px-2 py-1 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
              Clear Focus
            </button>
          )}
        </div>

        {/* Layer filter pills (collapse/hide groups) */}
        <div className="flex flex-wrap items-center gap-1">
          {availableCategories.map((cat) => {
            const meta = CATEGORY_STYLE[cat] ?? CATEGORY_STYLE.other;
            const hidden = hiddenCategories.has(cat);
            return (
              <button
                key={cat}
                type="button"
                onClick={() => toggleCategory(cat)}
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition-opacity ${
                  hidden ? "opacity-40 line-through" : ""
                }`}
                style={{
                  borderColor: meta.color,
                  color: meta.color,
                  backgroundColor: hidden ? "transparent" : meta.badgeBg,
                }}
              >
                {meta.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Graph Canvas + Detail Panel */}
      <div className="relative flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <ReactFlow
            nodes={visibleNodes}
            edges={visibleEdges}
            nodeTypes={nodeTypes}
            onNodeClick={(_evt, node) => setSelectedId(node.id)}
            onPaneClick={() => setSelectedId(null)}
            fitView
            fitViewOptions={{ padding: 0.28 }}
            minZoom={0.2}
            maxZoom={2}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={20} size={1} color={theme === "dark" ? "#26262c" : "#e4e4e7"} />
            <Controls position="bottom-left" />
            <MiniMap
              position="top-right"
              pannable
              zoomable
              className="!h-24 !w-36"
              nodeColor={(n) => {
                const raw = (n.data as ArchNodeData | undefined)?.raw;
                return CATEGORY_STYLE[raw?.category ?? "other"]?.color ?? "#64748b";
              }}
              nodeStrokeWidth={2}
              maskColor={theme === "dark" ? "rgba(9,9,11,0.6)" : "rgba(250,250,250,0.6)"}
            />
          </ReactFlow>

          {/* Legend */}
          <div className="pointer-events-none absolute bottom-3 left-14 hidden rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)]/95 px-3 py-2 text-[10px] text-[var(--text-secondary)] shadow-sm sm:flex sm:items-center sm:gap-3">
            <span className="flex items-center gap-1">
              <span className="inline-block h-0.5 w-4 bg-zinc-400" /> Import
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-0.5 w-4 bg-emerald-500" /> API Call
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-0.5 w-4 bg-indigo-500" /> DB Model
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-0.5 w-4 border-t border-dashed border-zinc-400" /> Inferred
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full ring-2 ring-amber-500" /> Upstream
            </span>
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full ring-2 ring-emerald-500" /> Downstream
            </span>
          </div>
        </div>

        {/* Side Inspector */}
        {selectedNode && (
          <aside className="absolute right-0 top-0 z-20 h-full w-80 max-w-[90vw] overflow-y-auto border-l border-[var(--border-default)] bg-[var(--bg-surface)] p-4 shadow-lg md:static md:shadow-none">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium uppercase text-[var(--text-muted)]">
                  {selectedNode.isExternal ? "External Service" : selectedNode.category}
                </span>
                <h3 className="mt-1 truncate font-mono text-sm font-semibold">
                  {selectedNode.label}
                </h3>
                {!selectedNode.isExternal && (
                  <p className="mt-0.5 break-all font-mono text-[11px] text-[var(--text-muted)]">
                    {selectedNode.path}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
              {selectedNode.description}
            </p>

            {!selectedNode.isExternal && (
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => onOpenFile(selectedNode.path)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  Open File
                </button>
                <button
                  type="button"
                  onClick={() => onOpenImpact(selectedNode.path)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
                >
                  <GitCompareArrows className="h-3.5 w-3.5" />
                  Impact
                </button>
              </div>
            )}

            <div className="mt-4 space-y-4 text-xs">
              <div>
                <h4 className="mb-1.5 font-semibold text-amber-600 dark:text-amber-400">
                  Upstream / Used By ({upstreamIds.size})
                </h4>
                {upstreamIds.size === 0 ? (
                  <p className="text-[var(--text-muted)]">None detected in graph.</p>
                ) : (
                  <ul className="space-y-1">
                    {Array.from(upstreamIds).map((id) => (
                      <li key={id}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(id)}
                          className="truncate font-mono text-[11px] text-blue-600 hover:underline dark:text-blue-400"
                        >
                          {id}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <h4 className="mb-1.5 font-semibold text-emerald-600 dark:text-emerald-400">
                  Downstream / Depends On ({downstreamIds.size})
                </h4>
                {downstreamIds.size === 0 ? (
                  <p className="text-[var(--text-muted)]">None detected in graph.</p>
                ) : (
                  <ul className="space-y-1">
                    {Array.from(downstreamIds).map((id) => (
                      <li key={id}>
                        <button
                          type="button"
                          onClick={() => setSelectedId(id)}
                          className="truncate font-mono text-[11px] text-blue-600 hover:underline dark:text-blue-400"
                        >
                          {id}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {selectedNode.symbols.length > 0 && (
                <div>
                  <h4 className="mb-1.5 font-semibold text-[var(--text-primary)]">
                    Detected Symbols ({selectedNode.symbols.length})
                  </h4>
                  <ul className="space-y-1">
                    {selectedNode.symbols.map((s) => (
                      <li key={`${s.name}-${s.startLine}`}>
                        <button
                          type="button"
                          onClick={() => onOpenFile(selectedNode.path, s.startLine)}
                          className="flex w-full items-center justify-between rounded px-1.5 py-0.5 font-mono text-[11px] hover:bg-[var(--bg-subtle)]"
                        >
                          <span className="truncate text-[var(--text-primary)]">{s.name}</span>
                          <span className="text-[10px] text-[var(--text-muted)]">
                            {s.kind}:{s.startLine}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

export function ArchitectureView(props: {
  projectId: string;
  onOpenFile: (path: string, line?: number) => void;
  onOpenImpact: (path: string) => void;
}) {
  return (
    <ReactFlowProvider>
      <ArchitectureInner {...props} />
    </ReactFlowProvider>
  );
}
