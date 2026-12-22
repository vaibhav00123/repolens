"use client";

import { useState } from "react";
import { AlertTriangle, Check, Copy, Lock, ShieldAlert, Terminal } from "lucide-react";
import type { DashboardProject } from "./types";

export function SetupGuideView({
  project,
  onOpenFile,
}: {
  project: DashboardProject;
  onOpenFile: (path: string) => void;
}) {
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);
  const guide = project.setupGuide;

  function copyCmd(cmd: string) {
    navigator.clipboard.writeText(cmd).then(() => {
      setCopiedCmd(cmd);
      setTimeout(() => setCopiedCmd(null), 1500);
    });
  }

  if (!guide) {
    return (
      <div className="p-6 text-xs text-[var(--text-muted)]">
        No setup guide metadata was generated for this project.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-lg font-bold tracking-tight">Project Setup Guide</h1>
        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
          Extracted statically from manifests, Docker files, README, and environment templates. RepoLens never executes imported scripts or exposes secret values.
        </p>
      </div>

      {/* Warnings */}
      {guide.missingOrWarnings.length > 0 && (
        <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4">
          {guide.missingOrWarnings.map((w, i) => (
            <div key={i} className="flex items-start gap-2 text-xs text-amber-800 dark:text-amber-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {/* Summary Cards: Runtimes / Package Managers / Services */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Required Runtimes
          </h2>
          {guide.runtimes.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">Manual verification needed</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {guide.runtimes.map((r, i) => (
                <li key={i} className="flex flex-col">
                  <span className="font-semibold text-[var(--text-primary)]">{r.name}</span>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    {r.version ?? "unspecified"} ({r.sourceFile})
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Package Managers
          </h2>
          {guide.packageManagers.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">None detected</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {guide.packageManagers.map((pm, i) => (
                <li key={i}>
                  <span className="font-semibold">{pm.name}</span>{" "}
                  {pm.version && <span className="font-mono text-[var(--text-muted)]">{pm.version}</span>}
                  <span className="block font-mono text-[11px] text-[var(--text-muted)]">{pm.sourceFile}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Detected Services
          </h2>
          {guide.externalServices.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">No external backing services detected</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {guide.externalServices.slice(0, 8).map((s, i) => (
                <li key={i}>
                  <span className="font-medium text-[var(--text-primary)]">{s.name}</span>
                  <span className="block font-mono text-[10px] text-[var(--text-muted)]">{s.sourceFile}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Step-by-Step Instructions */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">Step-by-Step Setup</h2>
        {guide.steps.map((step) => (
          <div
            key={step.order}
            className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-600/15 font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                  {step.order}
                </span>
                <h3 className="text-sm font-semibold">{step.title}</h3>
              </div>
              {step.needsManualVerification && (
                <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                  Verify manually
                </span>
              )}
            </div>
            <p className="mt-2 pl-8 text-xs leading-relaxed text-[var(--text-secondary)]">
              {step.description}
            </p>
            {step.commands.length > 0 && (
              <div className="mt-3 space-y-1.5 pl-8">
                {step.commands.map((cmd) => (
                  <div
                    key={cmd}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs"
                  >
                    <span className="flex items-center gap-2 overflow-x-auto">
                      <Terminal className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                      <code>{cmd}</code>
                    </span>
                    <button
                      type="button"
                      onClick={() => copyCmd(cmd)}
                      className="shrink-0 rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      aria-label={`Copy command ${cmd}`}
                    >
                      {copiedCmd === cmd ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {step.sourceFiles.length > 0 && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 pl-8 text-[10px] text-[var(--text-muted)]">
                <span>Evidence:</span>
                {step.sourceFiles.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => onOpenFile(f)}
                    className="font-mono text-blue-600 hover:underline dark:text-blue-400"
                  >
                    {f}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </section>

      {/* Environment Variable NAMES Only */}
      {guide.envVars.length > 0 && (
        <section className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Lock className="h-4 w-4 text-emerald-500" />
              Environment Variables ({guide.envVars.length})
            </h2>
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
              <ShieldAlert className="h-3.5 w-3.5" />
              Names only — secret values are never exposed
            </span>
          </div>
          <div className="overflow-x-auto rounded-lg border border-[var(--border-default)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                <tr>
                  <th className="px-3 py-2 font-medium">Variable Name</th>
                  <th className="px-3 py-2 font-medium">Source File</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {guide.envVars.map((env) => (
                  <tr key={env.name}>
                    <td className="px-3 py-2 font-mono font-medium text-[var(--text-primary)]">
                      {env.name}
                    </td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        onClick={() => onOpenFile(env.sourceFile)}
                        className="font-mono text-blue-600 hover:underline dark:text-blue-400"
                      >
                        {env.sourceFile}
                      </button>
                    </td>
                    <td className="px-3 py-2">
                      {env.isRedacted ? (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                          Value redacted
                        </span>
                      ) : env.hasPlaceholderValue ? (
                        <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-600 dark:text-emerald-400">
                          In template
                        </span>
                      ) : (
                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
                          Referenced in code
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Scripts */}
      {guide.scripts.length > 0 && (
        <section className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5">
          <h2 className="mb-3 text-sm font-semibold">Detected Scripts ({guide.scripts.length})</h2>
          <div className="overflow-x-auto rounded-lg border border-[var(--border-default)]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                <tr>
                  <th className="px-3 py-2 font-medium">Script</th>
                  <th className="px-3 py-2 font-medium">Command</th>
                  <th className="px-3 py-2 font-medium">File</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {guide.scripts.map((sc, i) => (
                  <tr key={`${sc.sourceFile}-${sc.name}-${i}`}>
                    <td className="px-3 py-2 font-mono font-medium text-[var(--text-primary)]">{sc.name}</td>
                    <td className="px-3 py-2 font-mono text-[var(--text-secondary)]">{sc.command}</td>
                    <td className="px-3 py-2 font-mono text-[var(--text-muted)]">{sc.sourceFile}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
