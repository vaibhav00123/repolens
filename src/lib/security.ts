import path from "node:path";
import { RepoLensError } from "./types";

export const LIMITS = {
  // ZIP uploaded through the browser. Note: on Vercel the platform itself
  // caps function request bodies at 4.5 MB, so hosted ZIP uploads above
  // that never reach this code — GitHub import is the large-repo path.
  maxZipBytes: (Number(process.env.REPOLENS_MAX_ZIP_MB) || 25) * 1024 * 1024,
  // Archive downloaded server-side from GitHub (not subject to the
  // request-body cap). Streamed with a bounded reader, so memory stays
  // capped at this size even for hostile archives.
  maxGitHubArchiveBytes:
    (Number(process.env.REPOLENS_MAX_GITHUB_ARCHIVE_MB) || 100) * 1024 * 1024,
  maxFiles: Number(process.env.REPOLENS_MAX_FILES) || 1000,
  maxFileBytes: Number(process.env.REPOLENS_MAX_FILE_BYTES) || 300 * 1024,
  // Retained (post-skip) uncompressed source. Binary/media/lockfiles are
  // skipped before decompression and do not count against this budget.
  maxTotalUncompressedBytes:
    (Number(process.env.REPOLENS_MAX_TOTAL_MB) || 80) * 1024 * 1024,
  maxZipEntries: 20000,
};

export interface ParsedGitHubUrl {
  owner: string;
  repo: string;
  branch?: string;
  normalizedUrl: string;
}

const GITHUB_NAME_REGEX = /^[A-Za-z0-9_.-]{1,100}$/;
const BRANCH_REGEX = /^[A-Za-z0-9._/-]{1,120}$/;

/**
 * Strictly validates and parses a public GitHub repository URL.
 * Blocks SSRF attempts, credentials in URLs, non-HTTPS schemes, and non-GitHub hosts.
 */
export function validateGitHubUrl(rawUrl: string): ParsedGitHubUrl {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new RepoLensError({
      code: "INVALID_GITHUB_URL",
      message: "Please enter a GitHub repository URL.",
      reason: "The URL field was empty.",
      recoveryAction:
        "Paste a public URL such as https://github.com/vercel/next.js.",
      retryable: true,
    });
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new RepoLensError({
      code: "INVALID_GITHUB_URL",
      message: "The URL format is invalid.",
      reason: `"${trimmed.slice(0, 80)}" could not be parsed as a valid web address.`,
      recoveryAction:
        "Use the full format: https://github.com/<owner>/<repository>.",
      retryable: true,
    });
  }

  if (parsed.protocol !== "https:") {
    throw new RepoLensError({
      code: "INVALID_GITHUB_URL",
      message: "Only HTTPS GitHub URLs are supported.",
      reason: `Scheme "${parsed.protocol}" is not permitted for security reasons.`,
      recoveryAction: "Replace the URL scheme with https://github.com/...",
      retryable: true,
    });
  }

  if (parsed.username || parsed.password) {
    throw new RepoLensError({
      code: "INVALID_GITHUB_URL",
      message: "URLs containing embedded credentials are rejected.",
      reason: "RepoLens does not accept tokens or passwords inside repository URLs.",
      recoveryAction:
        "Remove credentials from the URL. Private repositories require OAuth (not yet enabled).",
      retryable: true,
    });
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") {
    throw new RepoLensError({
      code: "UNSUPPORTED_HOST",
      message: "Only public GitHub.com repositories are supported right now.",
      reason: `Host "${parsed.hostname}" is not github.com.`,
      recoveryAction:
        "Provide a github.com repository URL, or download your repo as a ZIP and use Upload ZIP.",
      retryable: true,
    });
  }

  if (parsed.port && parsed.port !== "443") {
    throw new RepoLensError({
      code: "INVALID_GITHUB_URL",
      message: "Non-standard ports are not allowed.",
      recoveryAction: "Use a standard https://github.com/<owner>/<repo> URL.",
      retryable: true,
    });
  }

  const segments = parsed.pathname
    .split("/")
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        throw new RepoLensError({
          code: "INVALID_GITHUB_URL",
          message: "Repository path contains invalid URL encoding.",
          recoveryAction: "Copy the URL directly from your browser address bar.",
          retryable: true,
        });
      }
    });

  if (segments.length < 2) {
    throw new RepoLensError({
      code: "INVALID_GITHUB_URL",
      message: "The GitHub URL is missing the owner or repository name.",
      reason: "Expected at least /<owner>/<repo> in the path.",
      recoveryAction:
        "Enter the repository root URL, e.g., https://github.com/facebook/react.",
      retryable: true,
    });
  }

  const owner = segments[0];
  const rawRepo = segments[1].replace(/\.git$/i, "");

  if (
    !GITHUB_NAME_REGEX.test(owner) ||
    !GITHUB_NAME_REGEX.test(rawRepo) ||
    owner === "." ||
    owner === ".." ||
    rawRepo === "." ||
    rawRepo === ".."
  ) {
    throw new RepoLensError({
      code: "INVALID_GITHUB_URL",
      message: "Owner or repository name contains unsupported characters.",
      recoveryAction: "Verify the owner and repository name on GitHub.",
      retryable: true,
    });
  }

  let branch: string | undefined;
  if (segments.length >= 4 && segments[2] === "tree") {
    const candidate = segments.slice(3).join("/");
    if (BRANCH_REGEX.test(candidate) && !candidate.includes("..")) {
      branch = candidate;
    }
  }

  return {
    owner,
    repo: rawRepo,
    branch,
    normalizedUrl: `https://github.com/${owner}/${rawRepo}`,
  };
}

/**
 * Validates that an entry path inside a ZIP or repository cannot traverse directories.
 */
export function sanitizeArchivePath(rawPath: string): string | null {
  if (!rawPath || rawPath.includes("\0")) return null;
  if (rawPath.startsWith("/") || rawPath.startsWith("\\")) return null;
  if (/^[A-Za-z]:/.test(rawPath)) return null;

  const unixPath = rawPath.replace(/\\/g, "/");
  const normalized = path.posix.normalize(unixPath);

  if (
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.includes("/../") ||
    normalized.startsWith("/")
  ) {
    return null;
  }

  return normalized.replace(/\/+$/, "");
}

const SENSITIVE_FILE_PATTERNS = [
  // Treat every real .env variant as sensitive (for example .env.development.local).
  // Explicit template exclusions below keep sample files indexable.
  /(^|\/)\.env(?:\.[^/]+)?$/i,
  /(^|\/)id_rsa$/i,
  /(^|\/)id_ed25519$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /(^|\/)credentials\.json$/i,
  /(^|\/)service[-_]?account.*\.json$/i,

];

const ENV_TEMPLATE_PATTERNS = [
  /\.env\.example$/i,
  /\.env\.sample$/i,
  /\.env\.template$/i,
  /\.env\.dist$/i,
];

export function isEnvTemplate(filePath: string): boolean {
  return ENV_TEMPLATE_PATTERNS.some((re) => re.test(filePath));
}

export function isSensitiveFile(filePath: string): boolean {
  if (isEnvTemplate(filePath)) return false;
  return SENSITIVE_FILE_PATTERNS.some((re) => re.test(filePath));
}

const SECRET_VALUE_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  {
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: "[REDACTED_PRIVATE_KEY]",
  },
  {
    pattern: /\b(sk-[A-Za-z0-9_-]{20,})\b/g,
    replacement: "[REDACTED_API_KEY]",
  },
  {
    pattern: /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    replacement: "[REDACTED_GITHUB_TOKEN]",
  },
  {
    pattern: /\b(AKIA[0-9A-Z]{16})\b/g,
    replacement: "[REDACTED_AWS_KEY]",
  },
  {
    pattern: /\b(AIza[0-9A-Za-z_-]{30,})\b/g,
    replacement: "[REDACTED_GOOGLE_API_KEY]",
  },
  {
    pattern: /\b(xox[baprs]-[A-Za-z0-9-]{16,})\b/g,
    replacement: "[REDACTED_SLACK_TOKEN]",
  },
];

/**
 * Redacts potential secrets from text. For real `.env` files, keeps only variable names!
 */
export function redactSecretsInContent(
  filePath: string,
  rawContent: string
): { content: string; wasRedacted: boolean } {
  const baseName = filePath.split("/").pop() ?? filePath;

  // Real .env files: preserve only keys, never values.
  if (isSensitiveFile(filePath) && /^\.env/i.test(baseName)) {
    const lines = rawContent.split(/\r?\n/).map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return line;
      const eqIdx = line.indexOf("=");
      if (eqIdx === -1) return line;
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1).trim();
      if (!val) return line;
      return `${key}=[REDACTED]`;
    });
    return { content: lines.join("\n"), wasRedacted: true };
  }

  // Private key / cert / credential files: omit raw contents entirely.
  if (isSensitiveFile(filePath)) {
    return {
      content:
        "// [RepoLens Security] Contents of this sensitive credential/key file were omitted.\n// File metadata is retained for structural awareness.",
      wasRedacted: true,
    };
  }

  let content = rawContent;
  let wasRedacted = false;

  for (const { pattern, replacement } of SECRET_VALUE_PATTERNS) {
    if (pattern.test(content)) {
      wasRedacted = true;
      pattern.lastIndex = 0;
      content = content.replace(pattern, replacement);
    }
  }

  return { content, wasRedacted };
}

/**
 * Checks whether an allowed external redirect host is permitted for GitHub downloads.
 */
export function isAllowedGitHubHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === "github.com" ||
    lower === "api.github.com" ||
    lower === "codeload.github.com" ||
    lower === "raw.githubusercontent.com"
  );
}
