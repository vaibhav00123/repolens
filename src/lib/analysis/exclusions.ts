import type { FileCategory } from "../types";

const EXCLUDED_DIRS = new Set([
  "node_modules",
  ".git",
  ".svn",
  ".hg",
  "dist",
  "build",
  ".next",
  "out",
  ".nuxt",
  ".svelte-kit",
  ".output",
  "coverage",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".venv",
  "venv",
  "env",
  "target",
  "vendor",
  ".cache",
  ".turbo",
  ".parcel-cache",
  ".gradle",
  ".idea",
  ".vscode",
  "__MACOSX",
  "pods",
]);

const BINARY_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "ico", "bmp", "tiff", "avif",
  "woff", "woff2", "ttf", "otf", "eot",
  "mp3", "mp4", "wav", "ogg", "webm", "mov", "avi",
  "pdf", "zip", "tar", "gz", "tgz", "rar", "7z", "bz2",
  "exe", "dll", "so", "dylib", "class", "jar", "war", "pyc", "pyo",
  "wasm", "bin", "dat", "sqlite", "sqlite3", "db", "lockb", "o", "a",
  "doc", "docx", "xls", "xlsx", "ppt", "pptx", "psd", "ai", "sketch",
]);

const LOCK_FILES = new Set([
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "poetry.lock",
  "cargo.lock",
  "composer.lock",
  "gemfile.lock",
  "go.sum",
]);

const LANGUAGE_COLORS: Record<string, string> = {
  TypeScript: "#3178c6",
  JavaScript: "#f1e05a",
  Python: "#3572A5",
  Java: "#b07219",
  Go: "#00ADD8",
  Rust: "#dea584",
  Ruby: "#701516",
  PHP: "#4F5D95",
  "C#": "#178600",
  "C++": "#f34b7d",
  C: "#555555",
  SQL: "#e38c00",
  Prisma: "#2D3748",
  HTML: "#e34c26",
  CSS: "#563d7c",
  JSON: "#8b949e",
  YAML: "#cb171e",
  TOML: "#9c4221",
  Markdown: "#083fa1",
  Shell: "#89e051",
  Dockerfile: "#384d54",
  Environment: "#6b7280",
  Text: "#64748b",
};

const EXT_TO_LANGUAGE: Record<string, string> = {
  ts: "TypeScript",
  mts: "TypeScript",
  cts: "TypeScript",
  tsx: "TypeScript",
  js: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  jsx: "JavaScript",
  py: "Python",
  pyw: "Python",
  java: "Java",
  kt: "Kotlin",
  go: "Go",
  rs: "Rust",
  rb: "Ruby",
  php: "PHP",
  cs: "C#",
  cpp: "C++",
  cc: "C++",
  cxx: "C++",
  hpp: "C++",
  c: "C",
  h: "C",
  swift: "Swift",
  sql: "SQL",
  prisma: "Prisma",
  html: "HTML",
  htm: "HTML",
  css: "CSS",
  scss: "CSS",
  sass: "CSS",
  less: "CSS",
  json: "JSON",
  jsonc: "JSON",
  yml: "YAML",
  yaml: "YAML",
  toml: "TOML",
  xml: "XML",
  md: "Markdown",
  mdx: "Markdown",
  sh: "Shell",
  bash: "Shell",
  zsh: "Shell",
  graphql: "GraphQL",
  gql: "GraphQL",
  txt: "Text",
  cfg: "Config",
  ini: "Config",
  conf: "Config",
  gradle: "Gradle",
  properties: "Config",
};

export function getLanguageColor(language: string): string {
  return LANGUAGE_COLORS[language] ?? "#64748b";
}

export function detectLanguage(filePath: string): string {
  const baseName = filePath.split("/").pop() ?? filePath;
  const lower = baseName.toLowerCase();

  if (lower === "dockerfile" || lower.startsWith("dockerfile.")) return "Dockerfile";
  if (lower === "makefile") return "Shell";
  if (lower.startsWith(".env")) return "Environment";
  if (lower === ".gitignore" || lower === ".dockerignore" || lower === ".editorconfig") {
    return "Config";
  }

  const ext = getExtension(baseName);
  return EXT_TO_LANGUAGE[ext] ?? "Text";
}

export function getExtension(fileName: string): string {
  const idx = fileName.lastIndexOf(".");
  if (idx <= 0 || idx === fileName.length - 1) return "";
  return fileName.slice(idx + 1).toLowerCase();
}

export function isBinaryBuffer(buffer: Buffer): boolean {
  const sampleLen = Math.min(buffer.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

export function shouldExcludePath(
  filePath: string,
  size: number,
  maxFileBytes: number,
  gitignorePatterns: string[] = []
): string | null {
  const parts = filePath.split("/");
  const baseName = parts[parts.length - 1] ?? filePath;
  const lowerBase = baseName.toLowerCase();

  for (const part of parts.slice(0, -1)) {
    if (EXCLUDED_DIRS.has(part) || EXCLUDED_DIRS.has(part.toLowerCase())) {
      return `Excluded directory (${part})`;
    }
  }

  if (lowerBase === ".ds_store" || lowerBase === "thumbs.db") {
    return "OS metadata file";
  }

  if (LOCK_FILES.has(lowerBase)) {
    return "Package lockfile (excluded from source indexing)";
  }

  if (/\.min\.(js|css)$/i.test(lowerBase) || /\.bundle\.js$/i.test(lowerBase)) {
    return "Minified or bundled generated file";
  }

  if (/\.map$/i.test(lowerBase)) {
    return "Source map file";
  }

  const ext = getExtension(lowerBase);
  if (BINARY_EXTENSIONS.has(ext)) {
    return `Binary/media asset (.${ext})`;
  }

  if (size > maxFileBytes) {
    return `File exceeds size limit (${Math.round(size / 1024)} KB > ${Math.round(maxFileBytes / 1024)} KB)`;
  }

  for (const pattern of gitignorePatterns) {
    if (matchesSimpleGitignore(filePath, pattern)) {
      return `Matched .gitignore rule (${pattern})`;
    }
  }

  return null;
}

export function parseGitignore(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && !line.startsWith("!"));
}

function matchesSimpleGitignore(filePath: string, pattern: string): boolean {
  const clean = pattern.replace(/^\//, "").replace(/\/$/, "");
  if (!clean) return false;
  if (clean.includes("*")) {
    const escaped = clean
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, ".*")
      .replace(/\*/g, "[^/]*");
    const re = new RegExp(`(^|/)${escaped}($|/)`);
    return re.test(filePath);
  }
  const parts = filePath.split("/");
  return filePath === clean || filePath.startsWith(`${clean}/`) || parts.includes(clean);
}

export function classifyFileCategory(filePath: string, language: string): FileCategory {
  const lower = filePath.toLowerCase();
  const base = lower.split("/").pop() ?? lower;

  // Tests
  if (
    /(^|\/)(__tests__|tests?|spec|e2e)(\/|$)/.test(lower) ||
    /\.(test|spec)\.(ts|tsx|js|jsx|py|java|go|rb)$/.test(base) ||
    /^test_.*\.py$/.test(base) ||
    /test\.java$/.test(base)
  ) {
    return "test";
  }

  // Docs
  if (
    language === "Markdown" ||
    /(^|\/)(docs?|documentation)(\/|$)/.test(lower) ||
    /^readme|^changelog|^contributing|^license/.test(base)
  ) {
    return "docs";
  }

  // Database & schema
  if (
    language === "Prisma" ||
    language === "SQL" ||
    /(^|\/)(db|database|prisma|migrations|seeds?)(\/|$)/.test(lower) ||
    base === "schema.prisma"
  ) {
    return "database";
  }

  // Config
  if (
    language === "Dockerfile" ||
    language === "Environment" ||
    base === "package.json" ||
    base === "tsconfig.json" ||
    base === "requirements.txt" ||
    base === "pyproject.toml" ||
    base === "pom.xml" ||
    base === "build.gradle" ||
    base.startsWith("docker-compose") ||
    base.startsWith("next.config") ||
    base.startsWith("vite.config") ||
    base.startsWith("tailwind.config") ||
    base.startsWith("eslint.config") ||
    /(^|\/)(config|configs|settings)(\/|$)/.test(lower) ||
    language === "YAML" ||
    language === "TOML"
  ) {
    return "config";
  }

  // Middleware
  if (/(^|\/)middlewares?(\/|$)/.test(lower) || /middleware\./.test(base)) {
    return "middleware";
  }

  // Routes / API handlers
  if (
    /(^|\/)(routes?|api|endpoints?)(\/|$)/.test(lower) ||
    /route\.(ts|tsx|js|jsx)$/.test(base) ||
    /routes?\.(ts|js|py|java)$/.test(base)
  ) {
    // Distinguish frontend api client files
    if (/(^|\/)(frontend|client|web|ui)(\/|$)/.test(lower) && /api\.(ts|tsx|js|jsx)$/.test(base)) {
      return "frontend";
    }
    return "api";
  }

  // Controllers
  if (/(^|\/)controllers?(\/|$)/.test(lower) || /controller\.(ts|js|py|java)$/.test(base)) {
    return "controller";
  }

  // Services
  if (/(^|\/)(services?|usecases?|domain)(\/|$)/.test(lower) || /service\.(ts|js|py|java)$/.test(base)) {
    return "service";
  }

  // Models / entities
  if (/(^|\/)(models?|entities|schemas?)(\/|$)/.test(lower) || /model\.(ts|js|py|java)$/.test(base)) {
    return "model";
  }

  // Entry points
  if (
    /^(server|app|index|main|manage|wsgi|asgi)\.(ts|tsx|js|jsx|py|java|go|rs)$/.test(base) &&
    filePath.split("/").length <= 3
  ) {
    return "entry";
  }
  if (/application\.java$/.test(base)) {
    return "entry";
  }

  // Frontend components & pages
  if (
    base.endsWith(".tsx") ||
    base.endsWith(".jsx") ||
    base.endsWith(".html") ||
    base.endsWith(".css") ||
    base.endsWith(".scss") ||
    /(^|\/)(components?|pages?|views?|hooks?|frontend|client|ui)(\/|$)/.test(lower)
  ) {
    return "frontend";
  }

  // Utilities
  if (/(^|\/)(utils?|helpers?|lib|common|shared|core)(\/|$)/.test(lower)) {
    return "util";
  }

  return "other";
}

export function isImportantFile(filePath: string, category: FileCategory): boolean {
  const base = (filePath.split("/").pop() ?? filePath).toLowerCase();
  if (
    /^readme(\.md)?$/.test(base) ||
    base === "package.json" ||
    base === "requirements.txt" ||
    base === "pyproject.toml" ||
    base === "pom.xml" ||
    base === "build.gradle" ||
    base === "schema.prisma" ||
    base === "dockerfile" ||
    base.startsWith("docker-compose") ||
    base.startsWith(".env.example")
  ) {
    return true;
  }

  return ["entry", "api", "controller", "service", "model", "database", "middleware"].includes(
    category
  );
}
