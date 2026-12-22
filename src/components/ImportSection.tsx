"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  FileArchive,
  Github,
  Loader2,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { ErrorBanner } from "./ErrorBanner";
import type { ErrorDetail } from "@/lib/types";

const STAGES = [
  "Repository received",
  "Fetching & extracting files",
  "Identifying languages",
  "Building dependency index",
  "Detecting project structure",
  "Generating architecture",
  "Preparing documentation",
  "Analysis completed",
];

interface ImportSectionProps {
  onImported?: (projectId: string) => void;
}

export function ImportSection({ onImported }: ImportSectionProps) {
  const router = useRouter();
  const [mode, setMode] = useState<"github" | "zip">("github");
  const [repoUrl, setRepoUrl] = useState("");
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [customName, setCustomName] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [activeStage, setActiveStage] = useState<number>(-1);
  const [error, setError] = useState<ErrorDetail | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handleGitHubSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);

    if (!repoUrl.trim()) {
      setError({
        code: "INVALID_GITHUB_URL",
        message: "Please enter a GitHub repository URL.",
        recoveryAction: "Example: https://github.com/expressjs/express",
        retryable: true,
      });
      return;
    }

    setIsSubmitting(true);
    setActiveStage(0);

    // Subtle UI indicator for active server request — stops honestly at stage 2 until backend responds
    const progressHint = setTimeout(() => setActiveStage((s) => (s === 0 ? 1 : s)), 800);

    try {
      const res = await fetch("/api/projects/import/github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: repoUrl.trim() }),
      });
      const data = (await res.json()) as {
        projectId?: string;
        error?: ErrorDetail;
      };

      clearTimeout(progressHint);
      if (!res.ok || !data.projectId) {
        setActiveStage(-1);
        setError(
          data.error ?? {
            code: "IMPORT_FAILED",
            message: "Repository import failed.",
            recoveryAction: "Verify the public GitHub URL or upload a ZIP archive.",
            retryable: true,
          }
        );
        return;
      }

      // Now analysis actually completed on server — reflect completion honestly
      setActiveStage(7);
      if (onImported) {
        onImported(data.projectId);
      } else {
        router.push(`/projects/${data.projectId}`);
      }
    } catch {
      clearTimeout(progressHint);
      setActiveStage(-1);
      setError({
        code: "NETWORK_ERROR",
        message: "Unable to reach the RepoLens server.",
        reason: "Network connection interrupted during import.",
        recoveryAction: "Confirm the server is running and retry.",
        retryable: true,
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleZipSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (isSubmitting) return;
    setError(null);

    if (!zipFile) {
      setError({
        code: "MISSING_FILE",
        message: "Please select a .zip repository archive first.",
        recoveryAction: "Drag and drop a .zip file or click Browse.",
        retryable: true,
      });
      return;
    }

    if (!zipFile.name.toLowerCase().endsWith(".zip")) {
      setError({
        code: "UNSUPPORTED_FILE_TYPE",
        message: `"${zipFile.name}" is not a supported archive format.`,
        reason: "Only .zip files are supported for local uploads.",
        recoveryAction: "Compress your project directory as a .zip file.",
        retryable: true,
      });
      return;
    }

    setIsSubmitting(true);
    setActiveStage(0);
    const progressHint = setTimeout(() => setActiveStage((s) => (s === 0 ? 1 : s)), 500);

    try {
      const formData = new FormData();
      formData.append("file", zipFile);
      if (customName.trim()) formData.append("projectName", customName.trim());

      const res = await fetch("/api/projects/import/zip", {
        method: "POST",
        body: formData,
      });
      const data = (await res.json()) as {
        projectId?: string;
        error?: ErrorDetail;
      };

      clearTimeout(progressHint);
      if (!res.ok || !data.projectId) {
        setActiveStage(-1);
        setError(
          data.error ?? {
            code: "ZIP_IMPORT_FAILED",
            message: "ZIP archive analysis failed.",
            recoveryAction: "Verify the ZIP is valid. On the hosted site uploads are capped near 4.5 MB by the platform — for larger repositories use GitHub import (up to 100 MB).",
            retryable: true,
          }
        );
        return;
      }

      setActiveStage(7);
      if (onImported) {
        onImported(data.projectId);
      } else {
        router.push(`/projects/${data.projectId}`);
      }
    } catch {
      clearTimeout(progressHint);
      setActiveStage(-1);
      setError({
        code: "NETWORK_ERROR",
        message: "Upload failed due to a network error.",
        recoveryAction: "Check your connection and retry the upload.",
        retryable: true,
      });
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-6 shadow-sm">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Repository import method"
          className="inline-flex rounded-lg border border-[var(--border-default)] bg-[var(--bg-subtle)] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "github"}
            onClick={() => {
              setMode("github");
              setError(null);
            }}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              mode === "github"
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Github className="h-3.5 w-3.5" />
            GitHub URL
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "zip"}
            onClick={() => {
              setMode("zip");
              setError(null);
            }}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              mode === "zip"
                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs"
                : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            }`}
          >
            <FileArchive className="h-3.5 w-3.5" />
            Upload ZIP
          </button>
        </div>

        <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
          Static analysis only — repo code is never executed
        </span>
      </div>

      {mode === "github" ? (
        <form onSubmit={handleGitHubSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="github-url-input"
              className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Public GitHub Repository URL
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="github-url-input"
                type="text"
                value={repoUrl}
                onChange={(e) => setRepoUrl(e.target.value)}
                placeholder="https://github.com/owner/repository"
                disabled={isSubmitting}
                className="flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Analysing…
                  </>
                ) : (
                  "Analyse Repository"
                )}
              </button>
            </div>
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            Supports public <code className="font-mono">github.com</code> repositories (optional branch via{" "}
            <code className="font-mono">/tree/branch</code>). Private repositories require OAuth (planned for a future release) — download privately and use <strong>Upload ZIP</strong> instead.
          </p>
        </form>
      ) : (
        <form onSubmit={handleZipSubmit} className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const dropped = e.dataTransfer.files?.[0];
              if (dropped) {
                setZipFile(dropped);
                setError(null);
              }
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer rounded-lg border border-dashed p-6 text-center transition-colors ${
              isDragging
                ? "border-blue-500 bg-blue-500/5"
                : "border-[var(--border-strong)] bg-[var(--bg-canvas)] hover:border-blue-500/60"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                if (picked) {
                  setZipFile(picked);
                  setError(null);
                }
              }}
            />
            <Upload className="mx-auto mb-2 h-6 w-6 text-[var(--text-muted)]" />
            {zipFile ? (
              <p className="text-sm font-medium text-[var(--text-primary)]">
                {zipFile.name}{" "}
                <span className="font-normal text-[var(--text-muted)]">
                  ({(zipFile.size / (1024 * 1024)).toFixed(2)} MB)
                </span>
              </p>
            ) : (
              <>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  Drop a repository .zip archive here, or click to browse
                </p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  GitHub import up to 100 MB · ZIP upload up to 25 MB (hosted site: ~4.5 MB platform cap) · Up to 1000 indexed source files · Path traversal &amp; zip-bomb protected
                </p>
              </>
            )}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="Optional project display name"
              disabled={isSubmitting}
              className="flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={isSubmitting || !zipFile}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Extracting &amp; Analysing…
                </>
              ) : (
                "Upload & Analyse"
              )}
            </button>
          </div>
        </form>
      )}

      {error && <ErrorBanner error={error} className="mt-4" />}

      {activeStage >= 0 && (
        <div className="mt-5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-subtle)] p-4">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-medium text-[var(--text-primary)]">
              {activeStage === 7
                ? "Analysis completed — opening dashboard…"
                : "Running real static repository analysis on server…"}
            </span>
            <span className="font-mono text-[var(--text-muted)]">
              {activeStage === 7 ? "8 / 8" : "In progress"}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
            {STAGES.map((label, idx) => {
              const done = activeStage === 7 || idx < activeStage;
              const current = activeStage !== 7 && idx === activeStage;
              return (
                <div
                  key={label}
                  className={`flex items-center gap-1.5 text-xs ${
                    done
                      ? "text-emerald-600 dark:text-emerald-400"
                      : current
                        ? "font-medium text-blue-600 dark:text-blue-400"
                        : "text-[var(--text-muted)]"
                  }`}
                >
                  {done ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  ) : current ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  ) : (
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--border-strong)]" />
                  )}
                  <span className="truncate">{label}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
