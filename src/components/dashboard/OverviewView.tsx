"use client";

import { useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Compass,
  ExternalLink,
  FileCode2,
  FileText,
  Folder,
  GitBranch,
  Layers,
  Package,
  TestTube2,
} from "lucide-react";
import { formatRelativeDate } from "@/lib/utils";
import type { DashboardProject, DashboardTab } from "./types";

interface OverviewViewProps {
  project: DashboardProject;
  onOpenFile: (path: string, line?: number) => void;
  onNavigate: (tab: DashboardTab) => void;
}

export function OverviewView({ project, onOpenFile, onNavigate }: OverviewViewProps) {
  const [showExcluded, setShowExcluded] = useState(false);

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      {/* Header Banner */}
      <div className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5 md:flex-row md:items-start">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight">{project.name}</h1>
            {project.primaryLanguage && (
              <span className="rounded-full border border-blue-500/30 bg-blue-500/10 px-2.5 py-0.5 text-xs font-medium text-blue-600 dark:text-blue-400">
                {project.primaryLanguage}
              </span>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-muted)]">
            <span>Owner: {project.owner ?? "local"}</span>
            <span className="inline-flex items-center gap-1">
              <GitBranch className="h-3 w-3" />
              {project.defaultBranch}
            </span>
            {project.commitHash && (
              <span className="font-mono">rev: {project.commitHash}</span>
            )}
            <span>Analysed {formatRelativeDate(project.lastAnalyzedAt)}</span>
            {project.repoUrl && (
              <a
                href={project.repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-blue-600 hover:underline dark:text-blue-400"
              >
                GitHub
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-[var(--text-secondary)]">
            {project.summary}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigate("architecture")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            <Layers className="h-3.5 w-3.5" />
            View Architecture
          </button>
          <button
            type="button"
            onClick={() => onNavigate("ask")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--bg-hover)]"
          >
            Ask RepoLens
          </button>
        </div>
      </div>

      {/* Key Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: "Files Analysed", value: project.totalFiles, sub: `${project.excludedCount} excluded` },
          { label: "Folders", value: project.totalFolders, sub: `${project.totalLines.toLocaleString()} lines` },
          { label: "Symbols Indexed", value: project.counts.symbols, sub: "AST / structural" },
          { label: "Relationships", value: project.counts.dependencies, sub: "Verified & inferred" },
          { label: "Code Flows", value: project.counts.flows, sub: `${project.docIssues.length} doc alert(s)` },
        ].map((stat, idx) => (
          <div
            key={stat.label}
            className={`rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4 ${
              idx === 4 ? "col-span-2 sm:col-span-1" : ""
            }`}
          >
            <p className="text-xs text-[var(--text-muted)]">{stat.label}</p>
            <p className="mt-1 font-mono text-2xl font-semibold tracking-tight">
              {stat.value}
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{stat.sub}</p>
          </div>
        ))}
      </div>

      {/* How This Project Works + Language Distribution */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5 lg:col-span-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Compass className="h-4 w-4 text-blue-500" />
              How this project works
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
              {project.architectureSummary}
            </p>
          </div>

          {project.frameworks.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]">
                Detected Frameworks &amp; Tooling
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {project.frameworks.map((fw) => (
                  <span
                    key={fw}
                    className="rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)]"
                  >
                    {fw}
                  </span>
                ))}
              </div>
            </div>
          )}

          {project.metadata.externalServices && project.metadata.externalServices.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-[var(--text-muted)]">
                Detected Integrations &amp; External Services
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {project.metadata.externalServices.map((svc) => (
                  <span
                    key={svc}
                    className="rounded-md border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-700 dark:text-emerald-300"
                  >
                    {svc}
                  </span>
                ))}
              </div>
            </div>
          )}

          {project.docIssues.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigate("docs")}
              className="flex w-full items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-left text-xs hover:bg-amber-500/15"
            >
              <span className="flex items-center gap-2 text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                {project.docIssues.length} potentially outdated documentation reference(s) detected
              </span>
              <span className="font-medium text-amber-700 dark:text-amber-300">Inspect →</span>
            </button>
          )}
        </div>

        {/* Language Distribution */}
        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-sm font-semibold">Language Distribution</h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">Measured by indexed line count</p>

          {project.languages.length === 0 ? (
            <p className="mt-4 text-xs text-[var(--text-muted)]">No source languages detected.</p>
          ) : (
            <>
              <div className="mt-4 flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                {project.languages.map((l) => (
                  <div
                    key={l.language}
                    style={{ width: `${Math.max(l.percentage, 1)}%`, backgroundColor: l.color }}
                    title={`${l.language}: ${l.percentage}%`}
                  />
                ))}
              </div>
              <ul className="mt-4 space-y-2">
                {project.languages.map((l) => (
                  <li key={l.language} className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: l.color }}
                      />
                      <span className="font-medium text-[var(--text-primary)]">{l.language}</span>
                    </span>
                    <span className="font-mono text-[var(--text-muted)]">
                      {l.percentage}% ({l.files}f)
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>

      {/* Important Starting Points */}
      <section className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold">Important Starting Points</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Click any file to open it directly in the File Explorer.
            </p>
          </div>
        </div>
        {project.entryPoints.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">No standard entry points detected.</p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {project.entryPoints.map((ep) => (
              <button
                key={ep.path}
                type="button"
                onClick={() => onOpenFile(ep.path)}
                className="group flex items-start justify-between gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3 text-left transition-colors hover:border-blue-500/50 hover:bg-[var(--bg-subtle)]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <FileCode2 className="h-3.5 w-3.5 shrink-0 text-blue-500" />
                    <span className="truncate font-mono text-xs font-medium text-[var(--text-primary)]">
                      {ep.path}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">{ep.reason}</p>
                </div>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] group-hover:text-blue-500" />
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Config / Tests / Docs Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
          <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            <FileCode2 className="h-3.5 w-3.5" />
            Configuration Files ({project.configFiles.length})
          </h3>
          {project.configFiles.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">None detected</p>
          ) : (
            <ul className="space-y-1">
              {project.configFiles.slice(0, 10).map((f) => (
                <li key={f}>
                  <button
                    type="button"
                    onClick={() => onOpenFile(f)}
                    className="truncate font-mono text-xs text-blue-600 hover:underline dark:text-blue-400"
                  >
                    {f}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
          <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            <TestTube2 className="h-3.5 w-3.5" />
            Test Directories ({project.testDirs.length})
          </h3>
          {project.testDirs.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">No test directories detected</p>
          ) : (
            <ul className="space-y-1.5">
              {project.testDirs.map((d) => (
                <li key={d} className="flex items-center gap-1.5 font-mono text-xs text-[var(--text-secondary)]">
                  <Folder className="h-3.5 w-3.5 text-emerald-500" />
                  {d}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
          <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            <FileText className="h-3.5 w-3.5" />
            Documentation ({project.docFiles.length})
          </h3>
          {project.docFiles.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">No documentation files detected</p>
          ) : (
            <ul className="space-y-1">
              {project.docFiles.slice(0, 10).map((f) => (
                <li key={f}>
                  <button
                    type="button"
                    onClick={() => onOpenFile(f)}
                    className="truncate font-mono text-xs text-blue-600 hover:underline dark:text-blue-400"
                  >
                    {f}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Important Dependencies Table */}
      {project.dependencies.length > 0 && (
        <section className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Package className="h-4 w-4 text-blue-500" />
            Important Dependencies ({project.dependencies.length})
          </h2>
          <div className="overflow-x-auto rounded-lg border border-[var(--border-default)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                <tr>
                  <th className="px-3 py-2 font-medium">Package</th>
                  <th className="px-3 py-2 font-medium">Version</th>
                  <th className="px-3 py-2 font-medium">Scope</th>
                  <th className="px-3 py-2 font-medium">Ecosystem</th>
                  <th className="px-3 py-2 font-medium">Manifest</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {project.dependencies.slice(0, 30).map((dep, i) => (
                  <tr key={`${dep.name}-${dep.sourceFile}-${i}`} className="hover:bg-[var(--bg-subtle)]/50">
                    <td className="px-3 py-2 font-mono font-medium text-[var(--text-primary)]">
                      {dep.name}
                    </td>
                    <td className="px-3 py-2 font-mono text-[var(--text-secondary)]">{dep.version}</td>
                    <td className="px-3 py-2">
                      <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-secondary)]">
                        {dep.scope}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-[var(--text-secondary)]">{dep.ecosystem}</td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => onOpenFile(dep.sourceFile)}
                        className="font-mono text-blue-600 hover:underline dark:text-blue-400"
                      >
                        {dep.sourceFile}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Excluded Files Transparency */}
      <section className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)]">
        <button
          type="button"
          onClick={() => setShowExcluded((v) => !v)}
          className="flex w-full items-center justify-between px-5 py-3.5 text-left text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <span className="flex items-center gap-2">
            {showExcluded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            Excluded Files &amp; Analysis Transparency ({project.excludedCount})
          </span>
          <span className="text-[11px] text-[var(--text-muted)]">
            {showExcluded ? "Hide" : "Inspect exclusions"}
          </span>
        </button>
        {showExcluded && (
          <div className="border-t border-[var(--border-default)] px-5 py-3">
            {project.excludedFiles.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No files were excluded during this analysis run.
              </p>
            ) : (
              <ul className="max-h-64 space-y-1 overflow-y-auto font-mono text-[11px]">
                {project.excludedFiles.map((ex, i) => (
                  <li key={`${ex.path}-${i}`} className="flex items-center justify-between gap-4 py-0.5">
                    <span className="truncate text-[var(--text-primary)]">{ex.path}</span>
                    <span className="shrink-0 text-[var(--text-muted)]">{ex.reason}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
