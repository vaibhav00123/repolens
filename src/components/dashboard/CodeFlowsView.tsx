"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUpRight, CheckCircle2, HelpCircle, Loader2, Route } from "lucide-react";
import { MermaidDiagram } from "../MermaidDiagram";
import type { FlowStep } from "@/lib/types";

interface FlowItem {
  id: string;
  slug: string;
  category: string;
  title: string;
  description: string;
  entryFile: string;
  confidence: string;
  steps: FlowStep[];
  mermaidDiagram: string;
}

export function CodeFlowsView({
  projectId,
  onOpenFile,
}: {
  projectId: string;
  onOpenFile: (path: string, line?: number) => void;
}) {
  const [flows, setFlows] = useState<FlowItem[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/projects/${projectId}/flows`)
      .then((r) => r.json())
      .then((data: { flows?: FlowItem[] }) => {
        const list = data.flows ?? [];
        setFlows(list);
        if (list.length > 0) setSelectedSlug(list[0].slug);
      })
      .finally(() => setLoading(false));
  }, [projectId]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-[var(--text-muted)]">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading detected code flows…
      </div>
    );
  }

  if (flows.length === 0) {
    return (
      <div className="mx-auto max-w-2xl p-8">
        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-8 text-center">
          <Route className="mx-auto mb-3 h-7 w-7 text-[var(--text-muted)]" />
          <h2 className="text-base font-semibold">No end-to-end flows detected</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            RepoLens only displays flows backed by actual static imports, API route links, or database references found in the repository. Try inspecting the Architecture graph or File Explorer directly.
          </p>
        </div>
      </div>
    );
  }

  const activeFlow = flows.find((f) => f.slug === selectedSlug) ?? flows[0];

  return (
    <div className="mx-auto grid max-w-6xl grid-cols-1 gap-6 p-4 sm:p-6 lg:grid-cols-3">
      {/* Flow Selector */}
      <aside className="space-y-2 lg:col-span-1">
        <div className="mb-3">
          <h1 className="text-lg font-bold tracking-tight">Code Flows</h1>
          <p className="text-xs text-[var(--text-muted)]">
            {flows.length} flow(s) traced from static call, import &amp; API evidence.
          </p>
        </div>
        {flows.map((flow) => {
          const active = flow.slug === activeFlow.slug;
          return (
            <button
              key={flow.id}
              type="button"
              onClick={() => setSelectedSlug(flow.slug)}
              className={`w-full rounded-xl border p-3.5 text-left transition-colors ${
                active
                  ? "border-blue-500/60 bg-blue-500/10"
                  : "border-[var(--border-default)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text-primary)]">
                  {flow.title}
                </span>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    flow.confidence === "verified"
                      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                      : "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                  }`}
                >
                  {flow.confidence === "verified" ? (
                    <CheckCircle2 className="h-2.5 w-2.5" />
                  ) : (
                    <HelpCircle className="h-2.5 w-2.5" />
                  )}
                  {flow.confidence}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                {flow.steps.length} step(s) · {flow.category.replace("_", " ")}
              </p>
            </button>
          );
        })}
      </aside>

      {/* Active Flow Details */}
      <div className="space-y-6 lg:col-span-2">
        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">{activeFlow.title}</h2>
            <span className="rounded border border-[var(--border-default)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-medium uppercase text-[var(--text-muted)]">
              {activeFlow.confidence === "verified" ? "Verified Static Path" : "Contains Inferred Links"}
            </span>
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            {activeFlow.description}
          </p>

          {/* Interactive Stepper */}
          <div className="mt-5 space-y-1">
            {activeFlow.steps.map((step, idx) => (
              <div key={`${step.filePath}-${idx}`}>
                <button
                  type="button"
                  onClick={() => onOpenFile(step.filePath, step.line)}
                  className="group flex w-full items-start justify-between gap-3 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3.5 text-left transition-colors hover:border-blue-500/50 hover:bg-[var(--bg-subtle)]"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-600/15 font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                      {step.order}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                          {step.label}
                        </span>
                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                          {step.role}
                        </span>
                        {step.confidence === "inferred" && (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                            uncertain / inferred
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-blue-600 dark:text-blue-400">
                        {step.filePath}
                        {step.line ? `:${step.line}` : ""}
                      </p>
                      <p className="mt-1 text-[11px] text-[var(--text-secondary)]">{step.detail}</p>
                    </div>
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0 text-[var(--text-muted)] group-hover:text-blue-500" />
                </button>
                {idx < activeFlow.steps.length - 1 && (
                  <div className="flex items-center justify-center py-1 text-[var(--text-muted)]">
                    <ArrowDown className="h-3.5 w-3.5" />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Mermaid Diagram */}
        {activeFlow.mermaidDiagram && (
          <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
            <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Flow Diagram
            </h3>
            <MermaidDiagram chart={activeFlow.mermaidDiagram} />
          </div>
        )}
      </div>
    </div>
  );
}
