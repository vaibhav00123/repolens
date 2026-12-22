"use client";

import { AlertCircle, RefreshCw } from "lucide-react";
import type { ErrorDetail } from "@/lib/types";

interface ErrorBannerProps {
  error: ErrorDetail | string;
  onRetry?: () => void;
  className?: string;
}

export function ErrorBanner({ error, onRetry, className = "" }: ErrorBannerProps) {
  const detail: ErrorDetail =
    typeof error === "string"
      ? {
          code: "ERROR",
          message: error,
          recoveryAction: "Please review your input and try again.",
          retryable: Boolean(onRetry),
        }
      : error;

  return (
    <div
      role="alert"
      className={`rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm ${className}`}
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="font-medium text-red-600 dark:text-red-400">{detail.message}</p>
          {detail.reason && (
            <p className="text-xs text-[var(--text-secondary)]">
              <span className="font-medium">Why:</span> {detail.reason}
            </p>
          )}
          {detail.recoveryAction && (
            <p className="text-xs text-[var(--text-secondary)]">
              <span className="font-medium">Next step:</span> {detail.recoveryAction}
            </p>
          )}
          {onRetry && detail.retryable && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-red-500/30 bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
