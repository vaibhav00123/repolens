import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import {
  isAllowedGitHubHost,
  isSensitiveFile,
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

  it("rejects empty and corrupted ZIP buffers with recoverable RepoLensError", async () => {
    await expect(extractZipSafely(Buffer.alloc(0))).rejects.toThrow(/empty/i);
    await expect(extractZipSafely(Buffer.from("not a zip file"))).rejects.toThrow(/Could not read/i);
  });
});
