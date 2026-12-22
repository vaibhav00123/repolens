import { isAllowedGitHubHost, LIMITS, validateGitHubUrl } from "../security";
import { RepoLensError, type ExcludedFileEntry, type RawRepoFile } from "../types";
import { extractZipSafely } from "./zipExtractor";

/** Deadline for downloading a repository archive, body included. */
export const GITHUB_ARCHIVE_TIMEOUT_MS = 120_000;

export interface GitHubFetchResult {
  owner: string;
  repo: string;
  repoUrl: string;
  defaultBranch: string;
  commitHash: string | null;
  description: string | null;
  files: RawRepoFile[];
  excluded: ExcludedFileEntry[];
}

interface GuardedResponse {
  response: Response;
  signal: AbortSignal;
  cleanup: () => void;
}

/**
 * Best-effort cancellation of a response body we will not consume.
 * Never throws: the body may already be consumed, locked by a reader,
 * or cancelled by an abort, and a cancellation failure must not mask
 * the original error the caller is about to throw.
 */
async function cancelResponseBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Body already consumed, locked, or cancelled — nothing to release.
  }
}

function timeoutError(): RepoLensError {
  return new RepoLensError({
    code: "GITHUB_TIMEOUT",
    message: "GitHub took too long to respond while downloading the repository.",
    recoveryAction: "Retry importing the repository, or download it locally and use Upload ZIP.",
    retryable: true,
  }, 504);
}

function networkError(message = "Could not download the repository archive from GitHub."): RepoLensError {
  return new RepoLensError({
    code: "NETWORK_ERROR",
    message,
    recoveryAction: "Check the connection and retry, or download the repository locally and use Upload ZIP.",
    retryable: true,
  }, 502);
}

function tooLargeError(reportedBytes?: number): RepoLensError {
  const limitMb = Math.round(LIMITS.maxGitHubArchiveBytes / (1024 * 1024));
  return new RepoLensError({
    code: "REPOSITORY_TOO_LARGE",
    message: `Repository archive exceeds the ${limitMb} MB GitHub import limit.`,
    reason: reportedBytes !== undefined
      ? `Archive is at least ${(reportedBytes / (1024 * 1024)).toFixed(1)} MB; the limit is ${limitMb} MB.`
      : `The limit is ${limitMb} MB.`,
    recoveryAction:
      "Remove large assets or generated files from the repository, or analyse a smaller repository. Binary/media files are skipped automatically, but they still count toward the archive download size.",
    retryable: false,
  }, 413);
}

function getGitHubHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent": "RepoLens/1.0",
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (process.env.GITHUB_TOKEN?.trim()) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN.trim()}`;
  }
  return headers;
}

async function fetchWithHostGuard(
  initialUrl: string,
  headers: Record<string, string>,
  timeoutMs = 20000,
  maxRedirects = 4
): Promise<GuardedResponse> {
  let currentUrl = initialUrl;
  const currentHeaders = { ...headers };
  const deadline = Date.now() + timeoutMs;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) throw timeoutError();
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      throw new RepoLensError({
        code: "INVALID_REDIRECT",
        message: "GitHub returned an invalid download redirect.",
        recoveryAction: "Retry importing the repository, or upload a ZIP archive instead.",
        retryable: true,
      });
    }

    if (parsed.protocol !== "https:" || !isAllowedGitHubHost(parsed.hostname)) {
      throw new RepoLensError({
        code: "BLOCKED_REDIRECT_HOST",
        message: "Blocked redirect to an unapproved external host.",
        reason: "Redirect target \"" + parsed.hostname + "\" is outside allowed GitHub domains.",
        recoveryAction: "Download the repository locally and use Upload ZIP.",
        retryable: false,
      });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remainingMs);
    let response: Response;
    try {
      response = await fetch(currentUrl, {
        headers: currentHeaders,
        redirect: "manual",
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
        throw timeoutError();
      }
      throw networkError("Could not reach GitHub.");
    }

    if (controller.signal.aborted) {
      await cancelResponseBody(response);
      clearTimeout(timer);
      throw timeoutError();
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (location) {
        let redirectedUrl: URL;
        try {
          redirectedUrl = new URL(location, currentUrl);
        } catch {
          clearTimeout(timer);
          await cancelResponseBody(response);
          throw new RepoLensError({
            code: "INVALID_REDIRECT",
            message: "GitHub returned an invalid download redirect.",
            recoveryAction: "Retry importing the repository, or upload a ZIP archive instead.",
            retryable: true,
          });
        }

        await cancelResponseBody(response);
        clearTimeout(timer);
        currentUrl = redirectedUrl.toString();

        // Credentials are only sent to the GitHub API host, never to archive/CDN hosts.
        if (redirectedUrl.hostname.toLowerCase() !== "api.github.com") {
          delete currentHeaders.Authorization;
        }
        continue;
      }
    }

    // Keep the timer alive until the caller has consumed or cancelled the response body.
    return {
      response,
      signal: controller.signal,
      cleanup: () => clearTimeout(timer),
    };
  }

  throw new RepoLensError({
    code: "TOO_MANY_REDIRECTS",
    message: "GitHub redirected too many times while downloading the repository.",
    recoveryAction: "Try again later or upload the repository as a ZIP file.",
    retryable: true,
  }, 502);
}

function handleGitHubStatus(response: Response, owner: string, repo: string): void {
  if (response.ok) return;

  if (response.status === 404) {
    throw new RepoLensError({
      code: "GITHUB_NOT_FOUND_OR_PRIVATE",
      message: `Repository "${owner}/${repo}" could not be accessed.`,
      reason:
        "It may be private, deleted, renamed, or misspelled. Private repository OAuth is not enabled in this MVP.",
      recoveryAction:
        "Verify the URL is a public GitHub repository, or download it locally and use Upload ZIP.",
      retryable: false,
    }, 404);
  }

  if (response.status === 403 || response.status === 429) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    const reset = response.headers.get("x-ratelimit-reset");
    const resetMsg = reset
      ? ` Rate limit resets around ${new Date(Number(reset) * 1000).toLocaleTimeString()}.`
      : "";
    throw new RepoLensError({
      code: "GITHUB_RATE_LIMIT",
      message:
        remaining === "0" || response.status === 429
          ? "GitHub API rate limit exceeded."
          : "GitHub rejected the request (403 Forbidden).",
      reason:
        remaining === "0"
          ? `Unauthenticated GitHub requests are capped at 60/hour.${resetMsg}`
          : "The repository may require authentication or the rate limit was reached.",
      recoveryAction:
        "Download the repository ZIP and use Upload ZIP, or configure a server-side GITHUB_TOKEN in .env.",
      retryable: true,
    }, 429);
  }

  if (response.status === 401) {
    throw new RepoLensError({
      code: "GITHUB_AUTH_ERROR",
      message: "GitHub rejected the configured server token.",
      reason: "The server's GITHUB_TOKEN environment variable may be expired or invalid.",
      recoveryAction: "Fix or remove GITHUB_TOKEN in the server environment, or use Upload ZIP.",
      retryable: false,
    }, 401);
  }

  if (response.status === 409) {
    throw new RepoLensError({
      code: "EMPTY_REPOSITORY",
      message: `Repository "${owner}/${repo}" appears to be empty.`,
      recoveryAction: "Push at least one commit/file to the repository before analysing.",
      retryable: false,
    }, 400);
  }

  throw new RepoLensError({
    code: "GITHUB_HTTP_ERROR",
    message: `GitHub returned an unexpected status (${response.status}).`,
    recoveryAction: "Wait a moment and retry, or upload the repository as a ZIP file.",
    retryable: true,
  }, 502);
}

async function readJson<T>(guarded: GuardedResponse): Promise<T> {
  try {
    return (await guarded.response.json()) as T;
  } catch {
    if (guarded.signal.aborted) throw timeoutError();
    throw networkError("GitHub returned an unreadable response.");
  } finally {
    guarded.cleanup();
  }
}

async function readArchiveBounded(guarded: GuardedResponse): Promise<Buffer> {
  const { response, signal } = guarded;
  const maxZipBytes = Math.max(0, Math.floor(LIMITS.maxGitHubArchiveBytes));
  const rawLength = response.headers.get("content-length");
  const contentLength = rawLength && /^\d+$/.test(rawLength) ? BigInt(rawLength) : null;

  if (contentLength !== null && contentLength > BigInt(maxZipBytes)) {
    await cancelResponseBody(response);
    const reportedBytes = contentLength <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(contentLength)
      : undefined;
    throw tooLargeError(reportedBytes);
  }

  if (!response.body) {
    throw networkError("GitHub returned an empty or unreadable archive response.");
  }

  const reader = response.body.getReader();
  let buffer = Buffer.allocUnsafe(Math.min(maxZipBytes, 64 * 1024));
  let totalBytes = 0;
  const cancelOnAbort = () => {
    void reader.cancel().catch(() => {
      // The response may already have been cancelled by the abort.
    });
  };
  signal.addEventListener("abort", cancelOnAbort, { once: true });

  try {
    while (true) {
      if (signal.aborted) throw timeoutError();
      const { done, value } = await reader.read();
      if (signal.aborted) throw timeoutError();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      if (totalBytes + value.byteLength > maxZipBytes) {
        await reader.cancel();
        throw tooLargeError(totalBytes + value.byteLength);
      }

      const nextTotal = totalBytes + value.byteLength;
      if (nextTotal > buffer.length) {
        const nextCapacity = Math.min(
          maxZipBytes,
          Math.max(nextTotal, buffer.length * 2)
        );
        const expanded = Buffer.allocUnsafe(nextCapacity);
        buffer.copy(expanded, 0, 0, totalBytes);
        buffer = expanded;
      }
      buffer.set(value, totalBytes);
      totalBytes = nextTotal;
    }

    if (signal.aborted) throw timeoutError();
    if (totalBytes === 0) {
      throw networkError("GitHub returned an empty repository archive.");
    }

    return buffer.subarray(0, totalBytes);
  } catch (err) {
    if (err instanceof RepoLensError) throw err;
    if (signal.aborted) throw timeoutError();
    throw networkError();
  } finally {
    signal.removeEventListener("abort", cancelOnAbort);
    try {
      reader.releaseLock();
    } catch {
      // A cancelled or errored stream may already have released its reader.
    }
  }
}

/**
 * Fetches metadata and archive contents of a public GitHub repository safely.
 */
export async function fetchPublicGitHubRepo(rawUrl: string): Promise<GitHubFetchResult> {
  const { owner, repo, branch: requestedBranch, normalizedUrl } = validateGitHubUrl(rawUrl);
  const headers = getGitHubHeaders();

  // 1. Repository metadata
  const metaUrl = "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo);
  const metaFetch = await fetchWithHostGuard(metaUrl, headers);
  let meta: {
    default_branch?: string;
    description?: string | null;
    private?: boolean;
    size?: number;
  };
  try {
    handleGitHubStatus(metaFetch.response, owner, repo);
    meta = await readJson(metaFetch);
  } catch (err) {
    await cancelResponseBody(metaFetch.response);
    metaFetch.cleanup();
    throw err;
  }

  if (meta.private) {
    throw new RepoLensError({
      code: "PRIVATE_REPO_UNSUPPORTED",
      message: "Repository \"" + owner + "/" + repo + "\" is private.",
      reason: "Private repository OAuth is planned for a future release.",
      recoveryAction: "Use a public repository or upload a local ZIP archive.",
      retryable: false,
    }, 403);
  }

  const defaultBranch = requestedBranch ?? meta.default_branch ?? "main";

  // 2. Latest commit hash (best effort)
  let commitHash: string | null = null;
  try {
    const commitUrl = "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/commits/" + encodeURIComponent(defaultBranch);
    const commitFetch = await fetchWithHostGuard(commitUrl, headers, 10000);
    try {
      if (commitFetch.response.ok) {
        const commitData = await readJson<{ sha?: string }>(commitFetch);
        commitHash = commitData.sha?.slice(0, 12) ?? null;
      } else {
        await cancelResponseBody(commitFetch.response);
        commitFetch.cleanup();
      }
    } catch {
      await cancelResponseBody(commitFetch.response);
      commitFetch.cleanup();
      // Non-fatal: continue without commit hash.
    }
  } catch {
    // Non-fatal: continue without commit hash.
  }

  // 3. Download repository archive (zipball). The timeout remains active while
  // the response body is streamed, not merely until the response headers arrive.
  const zipUrl = "https://api.github.com/repos/" + encodeURIComponent(owner) + "/" + encodeURIComponent(repo) + "/zipball/" + encodeURIComponent(defaultBranch);
  const zipFetch = await fetchWithHostGuard(zipUrl, headers, GITHUB_ARCHIVE_TIMEOUT_MS);
  let buffer: Buffer;
  try {
    handleGitHubStatus(zipFetch.response, owner, repo);
    buffer = await readArchiveBounded(zipFetch);
  } catch (err) {
    await cancelResponseBody(zipFetch.response);
    throw err;
  } finally {
    zipFetch.cleanup();
  }

  const extracted = await extractZipSafely(buffer, {
    maxArchiveBytes: LIMITS.maxGitHubArchiveBytes,
  });

  return {
    owner,
    repo,
    repoUrl: normalizedUrl,
    defaultBranch,
    commitHash,
    description: meta.description ?? null,
    files: extracted.files,
    excluded: extracted.excluded,
  };
}
