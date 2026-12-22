import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import {
  isAllowedGitHubHost,
  isSensitiveFile,
  LIMITS,
  redactSecretsInContent,
  sanitizeArchivePath,
  validateGitHubUrl,
} from "@/lib/security";
import { extractZipSafely } from "@/lib/ingestion/zipExtractor";

describe("Security & URL Validation", () => {
  it("accepts valid public GitHub repository URLs", () => {
    const res = validateGitHubUrl("https://github.com/vercel/next.js");
    expect(res.owner).toBe("vercel");
    expect(res.repo).toBe("next.js");
    expect(res.normalizedUrl).toBe("https://github.com/vercel/next.js");

    const withGit = validateGitHubUrl("https://github.com/expressjs/express.git");
    expect(withGit.repo).toBe("express");

    const withBranch = validateGitHubUrl("https://github.com/foo/bar/tree/develop");
    expect(withBranch.branch).toBe("develop");
  });

  it("rejects SSRF, non-HTTPS, credentials, non-GitHub hosts, and malformed URLs", () => {
    expect(() => validateGitHubUrl("")).toThrow();
    expect(() => validateGitHubUrl("http://github.com/foo/bar")).toThrow();
    expect(() => validateGitHubUrl("https://evil.com/foo/bar")).toThrow();
    expect(() => validateGitHubUrl("https://127.0.0.1/foo/bar")).toThrow();
    expect(() => validateGitHubUrl("https://user:pass@github.com/foo/bar")).toThrow();
    expect(() => validateGitHubUrl("https://github.com/only-owner")).toThrow();
    expect(() => validateGitHubUrl("https://github.com:8080/foo/bar")).toThrow();
    expect(() => validateGitHubUrl("not-a-url")).toThrow();
  });

  it("validates redirect host allowlist strictly", () => {
    expect(isAllowedGitHubHost("api.github.com")).toBe(true);
    expect(isAllowedGitHubHost("codeload.github.com")).toBe(true);
    expect(isAllowedGitHubHost("169.254.169.254")).toBe(false);
    expect(isAllowedGitHubHost("evil-github.com")).toBe(false);
  });

  it("blocks path traversal and absolute paths inside ZIP archives", () => {
    expect(sanitizeArchivePath("../../etc/passwd")).toBeNull();
    expect(sanitizeArchivePath("/etc/passwd")).toBeNull();
    expect(sanitizeArchivePath("C:\\Windows\\System32\\cmd.exe")).toBeNull();
    expect(sanitizeArchivePath("src/bad\0file.ts")).toBeNull();
    expect(sanitizeArchivePath("repo-main/src/index.ts")).toBe("repo-main/src/index.ts");
  });

  it("detects nested and environment-specific .env files without treating templates as secrets", () => {
    const sensitivePaths = [
      ".env.local",
      ".env.development.local",
      ".env.production.local",
      ".env.test.local",
      "backend/.env.staging.local",
      "apps/api/.env.preview",
    ];

    for (const filePath of sensitivePaths) {
      expect(isSensitiveFile(filePath)).toBe(true);
      const redacted = redactSecretsInContent(filePath, "DATABASE_URL=top-secret-value");
      expect(redacted.wasRedacted).toBe(true);
      expect(redacted.content).toContain("DATABASE_URL=[REDACTED]");
      expect(redacted.content).not.toContain("top-secret-value");
    }

    expect(isSensitiveFile(".env.example")).toBe(false);
    expect(isSensitiveFile("backend/.env.sample")).toBe(false);
    expect(isSensitiveFile(".env.template")).toBe(false);
  });

  it("redacts real .env values while preserving variable names and leaves templates intact", () => {
    expect(isSensitiveFile(".env")).toBe(true);
    expect(isSensitiveFile("backend/.env.production")).toBe(true);
    expect(isSensitiveFile(".env.example")).toBe(false);

    const envRedacted = redactSecretsInContent(
      ".env",
      "DATABASE_URL=postgres://admin:supersecret@db:5432/app\nAPI_KEY=sk-1234567890abcdefghij1234\n"
    );
    expect(envRedacted.wasRedacted).toBe(true);
    expect(envRedacted.content).toContain("DATABASE_URL=[REDACTED]");
    expect(envRedacted.content).toContain("API_KEY=[REDACTED]");
    expect(envRedacted.content).not.toContain("supersecret");

    const keyRedacted = redactSecretsInContent("config/server.key", "PRIVATE-DATA");
    expect(keyRedacted.wasRedacted).toBe(true);
    expect(keyRedacted.content).not.toContain("PRIVATE-DATA");
  });
});

describe("ZIP Extraction Validation", () => {
  it("strips single common top-level directory, blocks traversal entries, and excludes node_modules", async () => {
    const zip = new JSZip();
    zip.file("my-repo-main/README.md", "# Hello");
    zip.file("my-repo-main/src/index.ts", "export const ok = true;");
    zip.file("aaa/evil.sh", "rm -rf /");
    zip.file("my-repo-main/node_modules/pkg/index.js", "module.exports = 1;");

    const rawBuf = await zip.generateAsync({ type: "nodebuffer" });
    // Patch entry name in raw ZIP bytes to simulate a real zip-slip archive entry
    const buf = Buffer.from(
      rawBuf.toString("latin1").replaceAll("aaa/evil.sh", "../evil.sh!"),
      "latin1"
    );
    const result = await extractZipSafely(buf);

    expect(result.rootPrefixStripped).toBe("my-repo-main");
    expect(result.files.map((f) => f.path).sort()).toEqual(["README.md", "src/index.ts"]);
    expect(result.excluded.some((e) => e.reason.includes("unsafe"))).toBe(true);
    expect(result.excluded.some((e) => e.reason.includes("Excluded directory"))).toBe(true);
  });

  it("streams a highly-compressible oversized file only up to the per-file limit", async () => {
    const originalMaxFileBytes = LIMITS.maxFileBytes;
    try {
      LIMITS.maxFileBytes = 32;
      const zip = new JSZip();
      zip.file("repo-main/src/huge.txt", "x".repeat(500_000));
      const archive = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });

      const result = await extractZipSafely(archive);

      expect(result.files).toHaveLength(0);
      expect(result.excluded.some((entry) => entry.reason.includes("file exceeds maximum analysis size"))).toBe(true);
    } finally {
      LIMITS.maxFileBytes = originalMaxFileBytes;
    }
  });

  it("enforces the actual decompressed size when ZIP size metadata understates it", async () => {
    const originalMaxFileBytes = LIMITS.maxFileBytes;
    try {
      LIMITS.maxFileBytes = 32;
      const zip = new JSZip();
      zip.file("repo-main/src/understated.txt", "x".repeat(500_000));
      const generated = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
      const archive = Buffer.from(generated);
      const fileName = Buffer.from("repo-main/src/understated.txt");
      const centralNameOffset = archive.lastIndexOf(fileName);
      const centralHeader = centralNameOffset - 46;
      expect(centralNameOffset).toBeGreaterThanOrEqual(0);
      expect(archive.subarray(centralHeader, centralHeader + 4)).toEqual(
        Buffer.from([0x50, 0x4b, 0x01, 0x02])
      );

      // Lie about the central-directory uncompressed size while leaving payload intact.
      archive.writeUInt32LE(1, centralHeader + 24);

      const result = await extractZipSafely(archive);

      expect(result.files).toHaveLength(0);
      expect(result.excluded.some((entry) => entry.reason.includes("file exceeds maximum analysis size"))).toBe(true);
    } finally {
      LIMITS.maxFileBytes = originalMaxFileBytes;
    }
  });

  it("stops extraction at the aggregate uncompressed-size limit", async () => {
    const originalMaxFileBytes = LIMITS.maxFileBytes;
    const originalMaxTotal = LIMITS.maxTotalUncompressedBytes;
    try {
      LIMITS.maxFileBytes = 64;
      LIMITS.maxTotalUncompressedBytes = 64;

      const zip = new JSZip();
      zip.file("repo-main/first.txt", "a".repeat(40));
      zip.file("repo-main/second.txt", "b".repeat(40));
      const archive = await zip.generateAsync({ type: "nodebuffer" });

      const result = await extractZipSafely(archive);

      expect(result.files.map((file) => file.path)).toEqual(["first.txt"]);
      expect(result.excluded.some((entry) => entry.reason.includes("repository uncompressed size limit"))).toBe(true);
    } finally {
      LIMITS.maxFileBytes = originalMaxFileBytes;
      LIMITS.maxTotalUncompressedBytes = originalMaxTotal;
    }
  });

  it("verifies each streamed file CRC without eagerly decompressing all ZIP entries", async () => {
    const zip = new JSZip();
    zip.file("repo-main/README.md", "hello", { compression: "STORE" });
    const original = await zip.generateAsync({ type: "nodebuffer", compression: "STORE" });
    const corrupted = Buffer.from(original);
    const contentOffset = corrupted.indexOf(Buffer.from("hello"));
    expect(contentOffset).toBeGreaterThanOrEqual(0);
    corrupted[contentOffset] = "j".charCodeAt(0);

    await expect(extractZipSafely(corrupted)).rejects.toMatchObject({
      detail: { code: "CORRUPTED_ZIP" },
    });
  });

  it("skips binary/media and lockfiles before decompression without spending the size budget", async () => {
    const originalMaxTotal = LIMITS.maxTotalUncompressedBytes;
    try {
      // Budget fits only the small source file; the large binary and
      // lockfile must be skipped pre-decompression, not counted.
      LIMITS.maxTotalUncompressedBytes = 64;
      const zip = new JSZip();
      zip.file("repo-main/assets/logo.png", "x".repeat(100_000));
      zip.file("repo-main/package-lock.json", "x".repeat(100_000));
      zip.file("repo-main/src/index.ts", "export const ok = true;");
      const archive = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });

      const result = await extractZipSafely(archive);

      expect(result.files.map((f) => f.path)).toEqual(["src/index.ts"]);
      expect(result.excluded.some((e) => e.path.endsWith("logo.png"))).toBe(true);
      expect(result.excluded.some((e) => e.path.endsWith("package-lock.json"))).toBe(true);
    } finally {
      LIMITS.maxTotalUncompressedBytes = originalMaxTotal;
    }
  });

  it("enforces a caller-supplied archive cap (GitHub import path)", async () => {
    const zip = new JSZip();
    zip.file("repo-main/README.md", "hello ".repeat(1000));
    const archive = await zip.generateAsync({ type: "nodebuffer" });

    await expect(
      extractZipSafely(archive, { maxArchiveBytes: 16 })
    ).rejects.toMatchObject({ detail: { code: "ZIP_TOO_LARGE" }, statusCode: 413 });

    const result = await extractZipSafely(archive, {
      maxArchiveBytes: LIMITS.maxGitHubArchiveBytes,
    });
    expect(result.files).toHaveLength(1);
  });

  it("rejects empty and corrupted ZIP buffers with recoverable RepoLensError", async () => {
    await expect(extractZipSafely(Buffer.alloc(0))).rejects.toThrow(/empty/i);
    await expect(extractZipSafely(Buffer.from("not a zip file"))).rejects.toThrow(/Could not read/i);
  });
});
