import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchPublicGitHubRepo,
  GITHUB_ARCHIVE_TIMEOUT_MS,
} from "@/lib/ingestion/githubFetcher";
import { LIMITS } from "@/lib/security";

const REPOSITORY_URL = "https://github.com/example/repo";
const ORIGINAL_GITHUB_TOKEN = process.env.GITHUB_TOKEN;

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function validZip(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("repo-main/README.md", "# RepoLens import test");
  return new Uint8Array(await zip.generateAsync({ type: "uint8array" }));
}

function mockGitHubFetch(archiveResponse: Response): void {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/commits/")) return jsonResponse({ sha: "1234567890abcdef" });
    if (url.includes("/zipball/") || url.startsWith("https://codeload.github.com/")) {
      return archiveResponse;
    }
    if (url === "https://api.github.com/repos/example/repo") {
      return jsonResponse({ default_branch: "main", description: "Test repository", private: false });
    }
    throw new Error(`Unexpected mocked GitHub request: ${url}`);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  if (ORIGINAL_GITHUB_TOKEN === undefined) delete process.env.GITHUB_TOKEN;
  else process.env.GITHUB_TOKEN = ORIGINAL_GITHUB_TOKEN;
});

describe("GitHub repository archive download", () => {
  it("downloads and extracts a normal ZIP archive", async () => {
    mockGitHubFetch(new Response(await validZip()));

    const result = await fetchPublicGitHubRepo(REPOSITORY_URL);

    expect(result.owner).toBe("example");
    expect(result.repo).toBe("repo");
    expect(result.commitHash).toBe("1234567890ab");
    expect(result.files.some((file) => file.path === "README.md")).toBe(true);
  });

  it("rejects an archive immediately when Content-Length exceeds the configured limit", async () => {
    mockGitHubFetch(
      new Response(new Uint8Array([1]), {
        headers: { "content-length": String(LIMITS.maxGitHubArchiveBytes + 1) },
      })
    );

    await expect(fetchPublicGitHubRepo(REPOSITORY_URL)).rejects.toMatchObject({
      detail: { code: "REPOSITORY_TOO_LARGE" },
      statusCode: 413,
    });
  });

  async function expectActualSizeLimit(contentLength?: string): Promise<void> {
    // Shrink the cap so the test does not allocate a 100 MB body.
    const originalCap = LIMITS.maxGitHubArchiveBytes;
    LIMITS.maxGitHubArchiveBytes = 1024;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(LIMITS.maxGitHubArchiveBytes));
        controller.enqueue(new Uint8Array(1));
      },
      cancel() {
        cancelled = true;
      },
    });
    const headers = contentLength ? { "content-length": contentLength } : undefined;
    mockGitHubFetch(new Response(stream, { headers }));

    try {
      await expect(fetchPublicGitHubRepo(REPOSITORY_URL)).rejects.toMatchObject({
        detail: { code: "REPOSITORY_TOO_LARGE" },
        statusCode: 413,
      });
      expect(cancelled).toBe(true);
    } finally {
      LIMITS.maxGitHubArchiveBytes = originalCap;
    }
  }

  it("enforces the actual byte limit when Content-Length is missing", async () => {
    await expectActualSizeLimit();
  });

  it("enforces the actual byte limit when Content-Length understates the body", async () => {
    await expectActualSizeLimit("1");
  });

  it("times out and cancels a response body that never finishes", async () => {
    vi.useFakeTimers();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
      },
      pull() {
        markStarted();
        return new Promise<void>(() => {
          // Simulate a stalled network body; the fetch abort signal must cancel it.
        });
      },
      cancel() {
        cancelled = true;
      },
    });
    mockGitHubFetch(new Response(stream));

    const pending = fetchPublicGitHubRepo(REPOSITORY_URL);
    await started;
    // Attach the rejection handler before advancing timers so the timeout
    // rejection is never briefly unhandled.
    const assertion = expect(pending).rejects.toMatchObject({
      detail: { code: "GITHUB_TIMEOUT" },
    });
    // Advance past the archive download deadline (raised to 120s with the
    // 100 MB import limit); hard-coding the old 45s here made this test hang.
    await vi.advanceTimersByTimeAsync(GITHUB_ARCHIVE_TIMEOUT_MS + 1);

    await assertion;
    expect(cancelled).toBe(true);
  });

  it("returns a controlled network error when the response stream is interrupted", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.error(new Error("simulated connection reset"));
      },
    });
    mockGitHubFetch(new Response(stream));

    await expect(fetchPublicGitHubRepo(REPOSITORY_URL)).rejects.toMatchObject({
      detail: { code: "NETWORK_ERROR" },
      statusCode: 502,
    });
  });

  it("blocks redirects to hosts outside the GitHub allowlist", async () => {
    mockGitHubFetch(
      new Response(null, {
        status: 302,
        headers: { location: "https://example.invalid/archive.zip" },
      })
    );

    await expect(fetchPublicGitHubRepo(REPOSITORY_URL)).rejects.toMatchObject({
      detail: { code: "BLOCKED_REDIRECT_HOST" },
    });
  });

  it("does not forward the GitHub API token to the codeload archive host", async () => {
    process.env.GITHUB_TOKEN = "test-secret-token";
    const archiveZip = await validZip();
    let codeloadAuthorization: string | null | undefined;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/commits/")) return jsonResponse({ sha: "1234567890abcdef" });
      if (url === "https://api.github.com/repos/example/repo") {
        return jsonResponse({ default_branch: "main", private: false });
      }
      if (url.includes("/zipball/")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://codeload.github.com/example/repo/legacy.zip/main" },
        });
      }
      if (url.startsWith("https://codeload.github.com/")) {
        codeloadAuthorization = new Headers(init?.headers).get("authorization");
        return new Response(archiveZip);
      }
      throw new Error(`Unexpected mocked GitHub request: ${url}`);
    });

    await fetchPublicGitHubRepo(REPOSITORY_URL);

    expect(codeloadAuthorization).toBeNull();
  });
});
