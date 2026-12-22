"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  FolderTree,
  GitBranch,
  GitCompareArrows,
  LayoutDashboard,
  Loader2,
  Menu,
  MessageSquareCode,
  Moon,
  Network,
  RefreshCw,
  Route,
  Search,
  Sun,
  TerminalSquare,
  Trash2,
  X,
} from "lucide-react";
import { BrandLogo } from "../BrandLogo";
import { AccountMenu } from "../AccountMenu";
import { useTheme } from "../ThemeProvider";
import { ErrorBanner } from "../ErrorBanner";
import type { ErrorDetail } from "@/lib/types";
import type { DashboardProject, DashboardTab } from "./types";
import { OverviewView } from "./OverviewView";
import { ArchitectureView } from "./ArchitectureView";
import { FileExplorerView } from "./FileExplorerView";
import { CodeFlowsView } from "./CodeFlowsView";
import { SearchView } from "./SearchView";
import { AskView } from "./AskView";
import { SetupGuideView } from "./SetupGuideView";
import { ImpactAnalysisView } from "./ImpactAnalysisView";
import { DocsView } from "./DocsView";

const NAV_ITEMS: Array<{
  id: DashboardTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "architecture", label: "Architecture", icon: Network },
  { id: "files", label: "File Explorer", icon: FolderTree },
  { id: "flows", label: "Code Flows", icon: Route },
  { id: "search", label: "Search", icon: Search },
  { id: "ask", label: "Ask RepoLens", icon: MessageSquareCode },
  { id: "setup", label: "Setup Guide", icon: TerminalSquare },
  { id: "impact", label: "Impact Analysis", icon: GitCompareArrows },
  { id: "docs", label: "Docs & Knowledge", icon: BookOpen },
];

const VALID_TABS = new Set<DashboardTab>(NAV_ITEMS.map((i) => i.id));

export function DashboardShell({
  projectId,
  user,
}: {
  projectId: string;
  user: { name: string | null; githubLogin: string; image: string | null };
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { theme, toggleTheme } = useTheme();

  const rawTab = searchParams.get("tab") as DashboardTab | null;
  const activeTab: DashboardTab = rawTab && VALID_TABS.has(rawTab) ? rawTab : "overview";
  const paramPath = searchParams.get("path") ?? undefined;
  const paramLine = searchParams.get("line") ? Number(searchParams.get("line")) : undefined;

  const [project, setProject] = useState<DashboardProject | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ErrorDetail | null>(null);
  const [aiStatus, setAiStatus] = useState<{
    configured: boolean;
    provider: string | null;
    model: string | null;
    envHint: string;
  } | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [reanalyzing, setReanalyzing] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadProject = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}`);
      const data = (await res.json()) as {
        project?: DashboardProject;
        error?: ErrorDetail;
      };
      if (!res.ok || !data.project) {
        setError(
          data.error ?? {
            code: "LOAD_FAILED",
            message: "Unable to load this repository project.",
            recoveryAction: "Return home and select a valid project.",
            retryable: true,
          }
        );
        return;
      }
      setProject(data.project);
    } catch {
      setError({
        code: "NETWORK_ERROR",
        message: "Failed to reach the RepoLens server.",
        recoveryAction: "Check your connection and click Retry.",
        retryable: true,
      });
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadProject();
    fetch("/api/ai/status")
      .then((r) => r.json())
      .then(setAiStatus)
      .catch(() => {});
  }, [loadProject]);

  const navigate = useCallback(
    (tab: DashboardTab, extra?: { path?: string; line?: number }) => {
      const qs = new URLSearchParams();
      qs.set("tab", tab);
      if (extra?.path) qs.set("path", extra.path);
      if (extra?.line) qs.set("line", String(extra.line));
      router.push(`/projects/${projectId}?${qs.toString()}`);
      setMobileMenuOpen(false);
    },
    [projectId, router]
  );

  // Cmd/Ctrl+K shortcut to open Smart Search
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        navigate("search");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);

  const openFile = useCallback(
    (filePath: string, line?: number) => {
      navigate("files", { path: filePath, line });
    },
    [navigate]
  );

  const openImpact = useCallback(
    (filePath: string) => {
      navigate("impact", { path: filePath });
    },
    [navigate]
  );

  async function handleReanalyze() {
    if (reanalyzing || project?.analysisStatus === "running") return;
    setReanalyzing(true);
    setError(null);
    setProject((current) => current
      ? { ...current, analysisStatus: "running", errorMessage: null }
      : current
    );
    try {
      const res = await fetch(`/api/projects/${projectId}/reanalyze`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as { error?: ErrorDetail };
      if (!res.ok) {
        await loadProject();
        setError(
          data.error ?? {
            code: "REANALYZE_FAILED",
            message: "Could not re-analyse this project.",
            recoveryAction: "The previous analysis is still available. Refresh the project and retry.",
            retryable: true,
          }
        );
        return;
      }
      await loadProject();
    } catch {
      await loadProject();
      setError({
        code: "NETWORK_ERROR",
        message: "Failed to trigger reanalysis.",
        recoveryAction: "The previous analysis is still available. Check server connectivity and retry.",
        retryable: true,
      });
    } finally {
      setReanalyzing(false);
    }
  }

  async function handleConfirmDelete() {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}`, { method: "DELETE" });
      if (res.ok) {
        router.push("/");
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: ErrorDetail };
      setError(data.error ?? {
        code: "DELETE_FAILED",
        message: "Could not delete this project.",
        recoveryAction: "Retry the delete action or refresh the page.",
        retryable: true,
      });
    } catch {
      setError({
        code: "NETWORK_ERROR",
        message: "Failed to delete the project.",
        recoveryAction: "Check your connection and retry.",
        retryable: true,
      });
    } finally {
      setDeleting(false);
    }
  }


  if (loading && !project) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]">
        <Loader2 className="h-6 w-6 animate-spin text-blue-500" />
        Loading repository intelligence…
      </div>
    );
  }

  if (error && !project) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20">
        <ErrorBanner error={error} onRetry={loadProject} />
        <div className="mt-4">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 hover:text-blue-500 dark:text-blue-400"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to RepoLens Home
          </Link>
        </div>
      </div>
    );
  }

  if (!project) return null;

  const currentNav = NAV_ITEMS.find((i) => i.id === activeTab)!;

  const SidebarContent = (
    <div className="flex h-full flex-col">
      {/* Brand + Home link */}
      <div className="flex h-14 items-center justify-between border-b border-[var(--border-default)] px-4">
        <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <BrandLogo className="h-5 w-5" />
          <span className="text-sm">RepoLens</span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="rounded p-1 text-[var(--text-muted)] lg:hidden"
          aria-label="Close navigation menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Current Project Badge */}
      <div className="border-b border-[var(--border-default)] px-4 py-3">
        <p className="truncate text-sm font-semibold text-[var(--text-primary)]" title={project.name}>
          {project.name}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--text-muted)]">
          {project.owner && <span className="truncate">{project.owner}</span>}
          <span className="inline-flex items-center gap-1">
            <GitBranch className="h-3 w-3" />
            {project.defaultBranch}
          </span>
        </div>
        <div className="mt-2 flex items-center gap-1.5">
          <span className="rounded border border-[var(--border-default)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium uppercase text-[var(--text-secondary)]">
            {project.sourceType}
          </span>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
              project.analysisStatus === "completed"
                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : project.analysisStatus === "failed"
                  ? "bg-red-500/10 text-red-600 dark:text-red-400"
                  : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
            }`}
          >
            {project.analysisStatus}
          </span>
        </div>
      </div>

      {/* Navigation Links */}
      <nav aria-label="Dashboard sections" className="flex-1 space-y-0.5 overflow-y-auto px-2.5 py-3">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = item.id === activeTab;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.id)}
              aria-current={active ? "page" : undefined}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                active
                  ? "bg-blue-600/10 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
              {item.id === "flows" && project.counts.flows > 0 && (
                <span className="ml-auto rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
                  {project.counts.flows}
                </span>
              )}
              {item.id === "docs" && project.docIssues.length > 0 && (
                <span className="ml-auto rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-600 dark:text-amber-400">
                  {project.docIssues.length}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Footer Actions */}
      <div className="space-y-1.5 border-t border-[var(--border-default)] p-3">
        <button
          type="button"
          onClick={handleReanalyze}
          disabled={reanalyzing || project.analysisStatus === "running"}
          className="flex w-full items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${reanalyzing ? "animate-spin" : ""}`} />
          {reanalyzing || project.analysisStatus === "running" ? "Re-analysing…" : "Re-analyse Repo"}
        </button>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleTheme}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            {theme === "dark" ? "Light" : "Dark"}
          </button>
          <button
            type="button"
            onClick={() => setConfirmDeleteOpen(true)}
            aria-label="Delete project"
            className="inline-flex items-center justify-center rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-muted)] hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-500"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
        <Link
          href="/"
          className="flex w-full items-center gap-1.5 px-1 pt-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3 w-3" />
          All Projects / Import New
        </Link>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 border-r border-[var(--border-default)] bg-[var(--bg-surface)] lg:block">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[80vw] border-r border-[var(--border-default)] bg-[var(--bg-surface)]">
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-default)] bg-[var(--bg-surface)] px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-xs sm:text-sm">
              <span className="hidden truncate text-[var(--text-muted)] sm:inline">
                {project.name}
              </span>
              <span className="hidden text-[var(--text-muted)] sm:inline">/</span>
              <span className="truncate font-semibold text-[var(--text-primary)]">
                {currentNav.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate("search")}
              className="inline-flex items-center gap-2 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1 text-xs text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Search repo…</span>
              <kbd className="hidden rounded border border-[var(--border-default)] bg-[var(--bg-subtle)] px-1 font-mono text-[10px] sm:inline">
                ⌘K / Ctrl K
              </kbd>
            </button>
            {aiStatus && (
              <span
                title={aiStatus.envHint}
                className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium md:inline-flex ${
                  aiStatus.configured
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    : "border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    aiStatus.configured ? "bg-emerald-500" : "bg-amber-500"
                  }`}
                />
                {aiStatus.configured ? `${aiStatus.provider}` : "Static Mode"}
              </span>
            )}
            <AccountMenu name={user.name} githubLogin={user.githubLogin} image={user.image} />
          </div>
        </header>

        {error && (
          <div className="px-4 pt-3">
            <ErrorBanner error={error} onRetry={loadProject} />
          </div>
        )}

        {project.analysisStatus === "running" && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 border-b border-blue-500/20 bg-blue-500/5 px-4 py-2.5 text-xs text-[var(--text-secondary)]"
          >
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-500" />
            <span>
              Re-analysis is in progress. Your previous successful results remain available until the new snapshot is ready.
            </span>
          </div>
        )}

        {/* Section Body */}
        <main className="min-h-0 flex-1 overflow-y-auto">
          {activeTab === "overview" && (
            <OverviewView
              project={project}
              onOpenFile={openFile}
              onNavigate={navigate}
            />
          )}
          {activeTab === "architecture" && (
            <ArchitectureView
              projectId={project.id}
              onOpenFile={openFile}
              onOpenImpact={openImpact}
            />
          )}
          {activeTab === "files" && (
            <FileExplorerView
              projectId={project.id}
              initialPath={paramPath}
              initialLine={paramLine}
              onSelectFileUrl={(p) => {
                const qs = new URLSearchParams({ tab: "files", path: p });
                router.replace(`/projects/${projectId}?${qs.toString()}`);
              }}
              onOpenImpact={openImpact}
            />
          )}
          {activeTab === "flows" && (
            <CodeFlowsView projectId={project.id} onOpenFile={openFile} />
          )}
          {activeTab === "search" && (
            <SearchView projectId={project.id} onOpenFile={openFile} />
          )}
          {activeTab === "ask" && (
            <AskView
              projectId={project.id}
              aiStatus={aiStatus}
              onOpenFile={openFile}
            />
          )}
          {activeTab === "setup" && (
            <SetupGuideView project={project} onOpenFile={openFile} />
          )}
          {activeTab === "impact" && (
            <ImpactAnalysisView
              projectId={project.id}
              initialPath={paramPath}
              onOpenFile={openFile}
            />
          )}
          {activeTab === "docs" && (
            <DocsView projectId={project.id} onOpenFile={openFile} />
          )}
        </main>
      </div>

      {/* Delete confirmation modal */}
      {confirmDeleteOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-6 shadow-xl">
            <h2 className="text-base font-semibold">Delete &ldquo;{project.name}&rdquo;?</h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
              This permanently removes the imported files, symbols, dependency graph, code flows, generated documentation, and Q&amp;A history for this project from the local SQLite database.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                disabled={deleting}
                className="rounded-md border border-[var(--border-default)] px-3.5 py-1.5 text-xs font-medium hover:bg-[var(--bg-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-60"
              >
                {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
