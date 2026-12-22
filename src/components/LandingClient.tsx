"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Clock,
  FolderGit2,
  GitBranch,
  Layers,
  Loader2,
  MessageSquareCode,
  Moon,
  Route,
  SearchCode,
  ShieldCheck,
  Sun,
  Trash2,
} from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import { AccountMenu } from "./AccountMenu";
import { ImportSection } from "./ImportSection";
import { LandingGraphPreview } from "./LandingGraphPreview";
import { useTheme } from "./ThemeProvider";
import { ErrorBanner } from "./ErrorBanner";
import { formatRelativeDate } from "@/lib/utils";
import type { ErrorDetail } from "@/lib/types";

export interface ProjectSummaryCard {
  id: string;
  name: string;
  sourceType: string;
  owner: string | null;
  defaultBranch: string;
  primaryLanguage: string | null;
  totalFiles: number;
  analysisStatus: string;
  lastAnalyzedAt: string | null;
}

interface LandingClientProps {
  initialProjects: ProjectSummaryCard[];
  demoProjectId: string | null;
  aiConfigured: boolean;
  user: { name: string | null; githubLogin: string; image: string | null };
}

export function LandingClient({
  initialProjects,
  demoProjectId,
  aiConfigured,
  user,
}: LandingClientProps) {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [projects, setProjects] = useState(initialProjects);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [demoError, setDemoError] = useState<ErrorDetail | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  async function handleExploreDemo() {
    if (loadingDemo) return;
    setLoadingDemo(true);
    setDemoError(null);
    try {
      const res = await fetch("/api/projects/demo", { method: "POST" });
      const data = (await res.json()) as { projectId?: string; error?: ErrorDetail };
      if (!res.ok || !data.projectId) {
        setDemoError(
          data.error ?? {
            code: "DEMO_ERROR",
            message: "Could not initialize the demo repository.",
            recoveryAction: "Try again or import a repository via ZIP.",
            retryable: true,
          }
        );
        return;
      }
      router.push(`/projects/${data.projectId}`);
    } catch {
      setDemoError({
        code: "NETWORK_ERROR",
        message: "Failed to contact the server while preparing the demo project.",
        recoveryAction: "Ensure the RepoLens server is running and retry.",
        retryable: true,
      });
    } finally {
      setLoadingDemo(false);
    }
  }

  async function handleDeleteProject(id: string) {
    setDeletingId(id);
    try {
      const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
      if (res.ok) {
        setProjects((prev) => prev.filter((p) => p.id !== id));
      }
    } finally {
      setDeletingId(null);
    }
  }

  function scrollToImport() {
    document.getElementById("import-section")?.scrollIntoView({ behavior: "smooth" });
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-default)] bg-[var(--bg-canvas)]/90 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
            <BrandLogo className="h-6 w-6" />
            <span>RepoLens</span>
          </Link>

          <nav className="flex items-center gap-4 text-xs font-medium text-[var(--text-secondary)]">
            <a href="#features" className="hidden hover:text-[var(--text-primary)] sm:inline">
              Features
            </a>
            <a href="#import-section" className="hidden hover:text-[var(--text-primary)] sm:inline">
              Import
            </a>
            <a href="#security" className="hidden hover:text-[var(--text-primary)] sm:inline">
              Security
            </a>
            <span
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] md:inline-flex ${
                aiConfigured
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : "border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-muted)]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  aiConfigured ? "bg-emerald-500" : "bg-amber-500"
                }`}
              />
              {aiConfigured ? "AI Ready" : "Static Mode (AI Optional)"}
            </span>
            <AccountMenu name={user.name} githubLogin={user.githubLogin} image={user.image} />
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="rounded-md border border-[var(--border-default)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </nav>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="mx-auto max-w-6xl px-4 pb-14 pt-16 sm:px-6 sm:pt-20">
          <div className="mx-auto max-w-3xl text-center">
            <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-1 text-xs text-[var(--text-secondary)]">
              <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
              Deterministic static analysis · Evidence-cited Q&amp;A
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-5xl sm:leading-[1.1]">
              Understand Any Codebase. Without Getting Lost.
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-[var(--text-secondary)] sm:text-lg">
              Turn unfamiliar repositories into interactive architecture maps, understandable documentation and searchable engineering knowledge.
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <button
                type="button"
                onClick={scrollToImport}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 sm:w-auto"
              >
                Analyse a Repository
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleExploreDemo}
                disabled={loadingDemo}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-6 py-2.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-60 sm:w-auto"
              >
                {loadingDemo ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Preparing Demo…
                  </>
                ) : (
                  "Explore Demo Project"
                )}
              </button>
            </div>
            {demoError && <ErrorBanner error={demoError} onRetry={handleExploreDemo} className="mt-5 text-left" />}
          </div>

          <div className="mt-12">
            <LandingGraphPreview demoProjectId={demoProjectId} />
          </div>
        </section>

        {/* How it works */}
        <section className="border-y border-[var(--border-default)] bg-[var(--bg-surface)] py-14">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mb-8">
              <h2 className="text-xl font-semibold tracking-tight">How RepoLens works</h2>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                Static parsing first, optional AI synthesis second — never inventing relationships.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              {[
                {
                  step: "01",
                  title: "Import safely",
                  desc: "Paste a public GitHub URL or upload a local ZIP archive. Sensitive files are redacted and repo code is never executed.",
                },
                {
                  step: "02",
                  title: "Parse real structure",
                  desc: "AST & structural parsers extract imports, symbols, API routes, DB models, tests, scripts, and outdated documentation references.",
                },
                {
                  step: "03",
                  title: "Navigate with evidence",
                  desc: "Explore architecture graphs, end-to-end flows, impact checklists, setup commands, and line-cited repository answers.",
                },
              ].map((item) => (
                <div
                  key={item.step}
                  className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-canvas)] p-5"
                >
                  <span className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                    STEP {item.step}
                  </span>
                  <h3 className="mt-2 text-base font-semibold">{item.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                    {item.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="features" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <div className="mb-8">
            <h2 className="text-xl font-semibold tracking-tight">Built for real repository onboarding</h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Every insight links directly to the source file and line range that supports it.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                icon: Layers,
                title: "Interactive Architecture",
                desc: "Inspect frontend, API, controller, service, model, and database links derived strictly from real imports and routes.",
              },
              {
                icon: Route,
                title: "Code Flow Tracing",
                desc: "Follow login, registration, API, upload, webhook, and database flows step-by-step straight into the source code.",
              },
              {
                icon: SearchCode,
                title: "Smart Code & Impact Search",
                desc: "Search files, symbols, routes, and imports instantaneously. Check upstream & downstream impact before editing.",
              },
              {
                icon: MessageSquareCode,
                title: "Evidence-Cited Q&A",
                desc: "Ask questions about the codebase using targeted retrieval and verified citations. Works honestly even without an AI key.",
              },
            ].map((feat) => {
              const Icon = feat.icon;
              return (
                <div
                  key={feat.title}
                  className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-5"
                >
                  <div className="mb-3 inline-flex rounded-lg border border-[var(--border-default)] bg-[var(--bg-subtle)] p-2">
                    <Icon className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  </div>
                  <h3 className="text-sm font-semibold">{feat.title}</h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {feat.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Import Section */}
        <section id="import-section" className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
          <div className="mb-5">
            <h2 className="text-xl font-semibold tracking-tight">Import a Repository</h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Analyse a public GitHub project or upload a local ZIP archive directly into your SQLite workspace.
            </p>
          </div>
          <ImportSection />
        </section>

        {/* Recent Analyzed Projects */}
        {projects.length > 0 && (
          <section className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-semibold tracking-tight">Recent Projects</h2>
              <span className="text-xs text-[var(--text-muted)]">
                Persisted locally in SQLite
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="group flex flex-col justify-between rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4 transition-colors hover:border-[var(--border-strong)]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        href={`/projects/${p.id}`}
                        className="flex items-center gap-2 text-sm font-semibold hover:text-blue-600 dark:hover:text-blue-400"
                      >
                        <FolderGit2 className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                        <span className="truncate">{p.name}</span>
                      </Link>
                      <span className="shrink-0 rounded border border-[var(--border-default)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium uppercase text-[var(--text-muted)]">
                        {p.sourceType}
                      </span>
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-muted)]">
                      <span>{p.primaryLanguage ?? "Mixed"}</span>
                      <span className="inline-flex items-center gap-1">
                        <GitBranch className="h-3 w-3" />
                        {p.defaultBranch}
                      </span>
                      <span>{p.totalFiles} files</span>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[var(--border-default)] pt-3">
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                      <Clock className="h-3 w-3" />
                      {formatRelativeDate(p.lastAnalyzedAt)}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleDeleteProject(p.id)}
                        disabled={deletingId === p.id}
                        aria-label={`Delete ${p.name}`}
                        className="rounded p-1 text-[var(--text-muted)] hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50"
                      >
                        {deletingId === p.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <Link
                        href={`/projects/${p.id}`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-500 dark:text-blue-400"
                      >
                        Open
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Privacy & Security */}
        <section
          id="security"
          className="border-t border-[var(--border-default)] bg-[var(--bg-surface)] py-12"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
              <div className="space-y-2">
                <h2 className="text-base font-semibold">Privacy &amp; Security Guarantees</h2>
                <p className="max-w-3xl text-xs leading-relaxed text-[var(--text-secondary)]">
                  RepoLens performs static analysis only — it never executes imported source code or package install scripts.
                  GitHub URLs are strictly validated against SSRF, ZIP uploads enforce path-traversal and size/entry limits,
                  and secret values inside <code className="font-mono">.env</code> files or credential patterns are automatically redacted before storage or display.
                  Each project&rsquo;s indexed content and Q&amp;A history are strictly isolated by project ID. When an external AI provider is configured via server environment variables, only targeted retrieved code excerpts are sent to that provider.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border-default)] py-6">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 text-xs text-[var(--text-muted)] sm:flex-row sm:px-6">
          <div className="flex items-center gap-2">
            <BrandLogo className="h-4 w-4" />
            <span>RepoLens · Codebase Understanding Platform</span>
          </div>
          <span>Deeper AST parsing: TypeScript, JavaScript, Python &amp; Java</span>
        </div>
      </footer>
    </div>
  );
}
