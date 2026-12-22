"use client";

import { useEffect, useState } from "react";
import {
  Background,
  MarkerType,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import type { ArchitectureEdge, ArchitectureNode } from "@/lib/types";
import { useTheme } from "./ThemeProvider";

const CATEGORY_BORDER: Record<string, string> = {
  frontend: "#3b82f6",
  entry: "#8b5cf6",
  api: "#10b981",
  controller: "#06b6d4",
  service: "#f59e0b",
  model: "#ec4899",
  database: "#6366f1",
  middleware: "#14b8a6",
};

export function LandingGraphPreview({ demoProjectId }: { demoProjectId: string | null }) {
  const { theme } = useTheme();
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);

  useEffect(() => {
    if (!demoProjectId) return;
    let mounted = true;
    fetch(`/api/projects/${demoProjectId}/architecture?external=false`)
      .then((r) => r.json())
      .then((data: { nodes?: ArchitectureNode[]; edges?: ArchitectureEdge[] }) => {
        if (!mounted || !data.nodes || !data.edges) return;
        const selected = data.nodes
          .filter((n) =>
            ["frontend", "api", "controller", "service", "model", "database"].includes(n.category)
          )
          .slice(0, 12);
        const selIds = new Set(selected.map((n) => n.id));
        const byLayer = new Map<number, ArchitectureNode[]>();
        for (const n of selected) {
          const list = byLayer.get(n.layer) ?? [];
          list.push(n);
          byLayer.set(n.layer, list);
        }
        const layerKeys = Array.from(byLayer.keys()).sort((a, b) => a - b);
        const rfNodes: Node[] = [];
        layerKeys.forEach((lk, col) => {
          const items = byLayer.get(lk) ?? [];
          items.forEach((n, row) => {
            rfNodes.push({
              id: n.id,
              position: { x: col * 195 + 16, y: row * 72 + 24 },
              data: { label: n.label },
              style: {
                background: theme === "dark" ? "#18181c" : "#ffffff",
                color: theme === "dark" ? "#f4f4f5" : "#09090b",
                border: `1.5px solid ${CATEGORY_BORDER[n.category] ?? "#64748b"}`,
                borderRadius: 8,
                padding: "8px 12px",
                fontSize: 11,
                fontFamily: "var(--font-mono)",
                width: 158,
              },
            });
          });
        });

        const rfEdges: Edge[] = data.edges
          .filter((e) => selIds.has(e.source) && selIds.has(e.target))
          .map((e) => ({
            id: e.id,
            source: e.source,
            target: e.target,
            animated: e.kind === "api_call",
            style: {
              stroke: e.kind === "api_call" ? "#10b981" : theme === "dark" ? "#52525b" : "#a1a1aa",
              strokeWidth: e.kind === "api_call" ? 2 : 1.25,
            },
            markerEnd: {
              type: MarkerType.ArrowClosed,
              color: e.kind === "api_call" ? "#10b981" : theme === "dark" ? "#71717a" : "#71717a",
            },
          }));

        setNodes(rfNodes);
        setEdges(rfEdges);
      })
      .catch(() => {});

    return () => {
      mounted = false;
    };
  }, [demoProjectId, theme]);

  if (!demoProjectId || nodes.length === 0) {
    return (
      <div className="flex h-[320px] items-center justify-center rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] text-xs text-[var(--text-muted)]">
        Click &ldquo;Explore Demo Project&rdquo; to analyse TaskPulse and inspect its live architecture graph.
      </div>
    );
  }

  return (
    <div className="relative h-[320px] overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)]">
      <div className="absolute left-3 top-3 z-10 inline-flex items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)]/95 px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
        <span className="h-2 w-2 rounded-full bg-emerald-500" />
        Live graph from analyzed TaskPulse demo fixture
      </div>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        fitViewOptions={{ padding: 0.2 }}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        panOnDrag
        zoomOnScroll={false}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={18} size={1} color={theme === "dark" ? "#27272a" : "#e4e4e7"} />
      </ReactFlow>
    </div>
  );
}
