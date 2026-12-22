import path from "node:path";
import type { ApiEndpointRef, ConfidenceLevel, DependencyKind, ImportRef } from "../types";

export interface ResolvableFile {
  path: string;
  language: string;
  category: string;
  imports: ImportRef[];
  exports: string[];
  apiEndpoints: ApiEndpointRef[];
  dbModels: string[];
  externalServices: string[];
}

export interface ResolvedDependency {
  sourcePath: string;
  targetPath: string | null;
  targetExternal: string | null;
  kind: DependencyKind;
  evidence: string;
  line?: number;
  confidence: ConfidenceLevel;
  symbolNames: string[];
}

const TS_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

interface TsPathAlias {
  pattern: string;
  target: string;
  baseDir: string;
}

function resolveTsCandidate(basePath: string, allPaths: Set<string>): string | null {
  const base = path.posix.normalize(basePath);
  if (allPaths.has(base)) return base;

  const knownExtension = TS_EXTENSIONS.find((extension) => base.endsWith(extension));
  if (knownExtension) {
    if (/\.(js|jsx|mjs|cjs)$/.test(base)) {
      const noExtension = base.replace(/\.(js|jsx|mjs|cjs)$/, "");
      for (const extension of [".ts", ".tsx", ".mts", ".cts"]) {
        const candidate = noExtension + extension;
        if (allPaths.has(candidate)) return candidate;
      }
    }
    return null;
  }

  for (const extension of TS_EXTENSIONS) {
    if (allPaths.has(base + extension)) return base + extension;
  }
  for (const extension of TS_EXTENSIONS) {
    const candidate = base + "/index" + extension;
    if (allPaths.has(candidate)) return candidate;
  }
  return null;
}

function applyPathAlias(specifier: string, alias: TsPathAlias): string | null {
  const wildcardIndex = alias.pattern.indexOf("*");
  if (wildcardIndex === -1) {
    return specifier === alias.pattern ? alias.target : null;
  }

  const before = alias.pattern.slice(0, wildcardIndex);
  const after = alias.pattern.slice(wildcardIndex + 1);
  if (!specifier.startsWith(before) || !specifier.endsWith(after)) return null;
  if (specifier.length < before.length + after.length) return null;

  const matched = specifier.slice(before.length, specifier.length - after.length);
  return alias.target.replace("*", matched);
}

function tryResolveTsImport(
  sourcePath: string,
  specifier: string,
  allPaths: Set<string>,
  aliases: TsPathAlias[],
  baseUrl: string | null
): string | null {
  const candidates: string[] = [];

  if (specifier.startsWith(".")) {
    candidates.push(path.posix.join(path.posix.dirname(sourcePath), specifier));
  } else {
    for (const alias of aliases) {
      const mapped = applyPathAlias(specifier, alias);
      if (mapped !== null) candidates.push(path.posix.join(alias.baseDir, mapped));
    }
    if (baseUrl) candidates.push(path.posix.join(baseUrl, specifier));
  }

  for (const candidate of candidates) {
    const resolved = resolveTsCandidate(candidate, allPaths);
    if (resolved) return resolved;
  }
  return null;
}

function tryResolvePythonImport(
  sourcePath: string,
  specifier: string,
  allPaths: Set<string>
): string | null {
  if (!specifier) return null;
  const baseDir = path.posix.dirname(sourcePath);
  const candidates: string[] = [];

  if (specifier.startsWith(".")) {
    const dotsMatch = specifier.match(/^(\.+)(.*)$/);
    if (!dotsMatch) return null;

    let packageDir = baseDir;
    for (let index = 1; index < dotsMatch[1].length; index++) {
      packageDir = path.posix.dirname(packageDir);
    }
    const modulePath = dotsMatch[2].replace(/\./g, "/");
    const target = modulePath
      ? path.posix.normalize(path.posix.join(packageDir, modulePath))
      : packageDir;
    candidates.push(target + ".py", target + "/__init__.py");
  } else {
    const modulePath = specifier.replace(/\./g, "/");
    candidates.push(
      modulePath + ".py",
      modulePath + "/__init__.py",
      "src/" + modulePath + ".py",
      "src/" + modulePath + "/__init__.py",
      "app/" + modulePath + ".py",
      "app/" + modulePath + "/__init__.py",
      "backend/" + modulePath + ".py",
      "backend/" + modulePath + "/__init__.py"
    );
  }

  for (const candidate of candidates) {
    if (allPaths.has(candidate)) return candidate;
  }

  // Do not select an arbitrary suffix match when multiple packages share a module name.
  const modulePath = specifier.replace(/^\.+/, "").replace(/\./g, "/");
  const suffixMatches = Array.from(allPaths).filter((filePath) =>
    filePath.endsWith("/" + modulePath + ".py") ||
    filePath.endsWith("/" + modulePath + "/__init__.py")
  );
  return suffixMatches.length === 1 ? suffixMatches[0] : null;
}

function findJavaImportTargets(specifier: string, allPaths: Set<string>): string[] {
  if (specifier.endsWith(".*")) {
    const packagePath = specifier.slice(0, -2).replace(/\./g, "/").replace(/^\/+|\/+$/g, "");
    return Array.from(allPaths)
      .filter((filePath) => {
        if (!filePath.endsWith(".java")) return false;
        const directory = path.posix.dirname(filePath);
        return directory === packagePath || directory.endsWith("/" + packagePath);
      })
      .sort();
  }

  const relativePath = specifier.replace(/\./g, "/") + ".java";
  if (allPaths.has(relativePath)) return [relativePath];

  const suffixMatches = Array.from(allPaths).filter((filePath) =>
    filePath.endsWith("/" + relativePath)
  );
  return suffixMatches.length === 1 ? suffixMatches : [];
}

function stripJsonComments(source: string): string {
  let output = "";
  let inString = false;
  let escaped = false;

  for (let index = 0; index < source.length; index++) {
    const current = source[index];
    const next = source[index + 1];

    if (inString) {
      output += current;
      if (escaped) escaped = false;
      else if (current === "\\") escaped = true;
      else if (current === '"') inString = false;
      continue;
    }

    if (current === '"') {
      inString = true;
      output += current;
      continue;
    }
    if (current === "/" && next === "/") {
      index += 2;
      while (index < source.length && source[index] !== "\n") index++;
      if (index < source.length) output += "\n";
      continue;
    }
    if (current === "/" && next === "*") {
      index += 2;
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) {
        if (source[index] === "\n") output += "\n";
        index++;
      }
      index++;
      continue;
    }
    output += current;
  }

  return output;
}

function removeJsonTrailingCommas(source: string): string {
  let output = "";
  let inString = false;
  let escaped = false;

  for (let index = 0; index < source.length; index++) {
    const current = source[index];
    if (inString) {
      output += current;
      if (escaped) escaped = false;
      else if (current === "\\") escaped = true;
      else if (current === '"') inString = false;
      continue;
    }
    if (current === '"') {
      inString = true;
      output += current;
      continue;
    }
    if (current === ",") {
      let lookahead = index + 1;
      while (lookahead < source.length && /\s/.test(source[lookahead])) lookahead++;
      if (source[lookahead] === "}" || source[lookahead] === "]") continue;
    }
    output += current;
  }

  return output;
}

function parseJsonc(source: string): unknown {
  return JSON.parse(removeJsonTrailingCommas(stripJsonComments(source)));
}

function normalizeRoutePattern(p: string): string {
  let clean = p.trim().split("?")[0];
  if (!clean.startsWith("/")) clean = `/${clean}`;
  if (clean.length > 1) clean = clean.replace(/\/+$/, "");
  return clean.replace(/:[A-Za-z0-9_]+/g, ":param").replace(/\{[^}]+\}/g, ":param");
}

function pathsMatch(clientPath: string, serverPath: string): { matched: boolean; exact: boolean } {
  const c = normalizeRoutePattern(clientPath);
  const s = normalizeRoutePattern(serverPath);
  if (c === s) return { matched: true, exact: true };

  const cParts = c.split("/");
  const sParts = s.split("/");
  if (cParts.length !== sParts.length) return { matched: false, exact: false };
  for (let i = 0; i < cParts.length; i++) {
    if (cParts[i] === sParts[i]) continue;
    if (cParts[i] === ":param" || sParts[i] === ":param") continue;
    return { matched: false, exact: false };
  }
  return { matched: true, exact: false };
}

/**
 * Resolves imports, Express router mounts, Frontend→Backend API calls, DB schema links,
 * test-to-source links, and external service relationships strictly from extracted metadata.
 */
export function resolveAllDependencies(
  files: ResolvableFile[],
  tsconfigContents: Array<{ path: string; content: string }>
): {
  dependencies: ResolvedDependency[];
  resolvedServerRoutes: Array<{
    method: string;
    fullPath: string;
    filePath: string;
    handler?: string;
    line: number;
  }>;
} {
  const allPaths = new Set(files.map((f) => f.path));
  const dependencies: ResolvedDependency[] = [];
  const seenEdgeKeys = new Set<string>();

  function pushDep(dep: ResolvedDependency) {
    const key = `${dep.sourcePath}|${dep.targetPath ?? ""}|${dep.targetExternal ?? ""}|${dep.kind}`;
    if (seenEdgeKeys.has(key)) return;
    seenEdgeKeys.add(key);
    dependencies.push(dep);
  }

  // Extract TypeScript path aliases, respecting tsconfig baseUrl and all
  // configured targets. JSONC comments/trailing commas are handled safely.
  const aliases: TsPathAlias[] = [];
  let baseUrl: string | null = null;

  for (const tsconfig of tsconfigContents) {
    const configDir = path.posix.dirname(tsconfig.path);
    try {
      const parsed = parseJsonc(tsconfig.content) as {
        compilerOptions?: {
          baseUrl?: string;
          paths?: Record<string, string[]>;
        };
      };
      const configuredBaseUrl = parsed.compilerOptions?.baseUrl;
      const resolutionBase = configuredBaseUrl
        ? path.posix.normalize(path.posix.join(configDir, configuredBaseUrl))
        : configDir === "." ? "." : configDir;

      if (configuredBaseUrl) baseUrl = resolutionBase;

      for (const [pattern, targets] of Object.entries(parsed.compilerOptions?.paths ?? {})) {
        for (const target of targets ?? []) {
          if (typeof target !== "string") continue;
          aliases.push({
            pattern,
            target,
            baseDir: resolutionBase,
          });
        }
      }
    } catch {
      // Ignore malformed tsconfig JSONC without blocking repository analysis.
    }
  }

  // Retain the starter-project conventions as fallbacks, after explicit tsconfig mappings.
  aliases.push(
    { pattern: "@/*", target: "src/*", baseDir: "." },
    { pattern: "~/*", target: "src/*", baseDir: "." }
  );

  // 1. Resolve file-to-file imports and record router mounts
  const routerMountPrefixes = new Map<string, string[]>(); // targetPath -> ["/api/auth", ...]

  for (const file of files) {
    const importedSymbolToTarget = new Map<string, string>();

    for (const imp of file.imports) {
      let resolvedTargets: string[] = [];
      if (file.language === "TypeScript" || file.language === "JavaScript") {
        const resolved = tryResolveTsImport(file.path, imp.specifier, allPaths, aliases, baseUrl);
        if (resolved) resolvedTargets = [resolved];
      } else if (file.language === "Python") {
        const resolved = tryResolvePythonImport(file.path, imp.specifier, allPaths);
        if (resolved) resolvedTargets = [resolved];
      } else if (file.language === "Java") {
        resolvedTargets = findJavaImportTargets(imp.specifier, allPaths);
      }

      imp.resolvedPath = resolvedTargets[0] ?? null;
      for (const resolved of resolvedTargets) {
        if (resolved === file.path) continue;
        const kind: DependencyKind = file.category === "test" ? "test_for" : "import";
        pushDep({
          sourcePath: file.path,
          targetPath: resolved,
          targetExternal: null,
          kind,
          evidence: (imp.isDynamic ? "dynamic import" : "import") + ' "' + imp.specifier + '"',
          line: imp.line,
          confidence: imp.isDynamic ? "inferred" : "verified",
          symbolNames: imp.names,
        });

        for (const name of (imp.localNames ?? imp.names)) {
          const cleanName = name.replace(/^\*\s+as\s+/, "");
          importedSymbolToTarget.set(cleanName, resolved);
        }
      }
    }

    // Track router mounts like app.use('/api/auth', authRouter)
    for (const ep of file.apiEndpoints) {
      if (ep.kind === "router_mount" && ep.handler) {
        const targetFile = importedSymbolToTarget.get(ep.handler);
        if (targetFile) {
          const list = routerMountPrefixes.get(targetFile) ?? [];
          list.push(ep.path.replace(/\/+$/, ""));
          routerMountPrefixes.set(targetFile, list);
        }
      }
    }

    // External services
    for (const svc of file.externalServices) {
      pushDep({
        sourcePath: file.path,
        targetPath: null,
        targetExternal: svc,
        kind: "external_service",
        evidence: `Imports/references ${svc}`,
        confidence: "verified",
        symbolNames: [],
      });
    }
  }

  // 2. Compose full server routes (supporting multi-level mounts like app.use('/api/auth', authRouter) + router.post('/login'))
  const resolvedServerRoutes: Array<{
    method: string;
    fullPath: string;
    filePath: string;
    handler?: string;
    line: number;
  }> = [];

  for (const file of files) {
    const prefixes = routerMountPrefixes.get(file.path) ?? [];
    for (const ep of file.apiEndpoints) {
      if (ep.kind !== "server_route") continue;
      if (prefixes.length > 0 && !ep.path.startsWith("/api/")) {
        for (const prefix of prefixes) {
          const combined =
            ep.path === "/" ? prefix : `${prefix}${ep.path.startsWith("/") ? "" : "/"}${ep.path}`;
          resolvedServerRoutes.push({
            method: ep.method,
            fullPath: combined,
            filePath: file.path,
            handler: ep.handler,
            line: ep.line,
          });
        }
      } else {
        resolvedServerRoutes.push({
          method: ep.method,
          fullPath: ep.path,
          filePath: file.path,
          handler: ep.handler,
          line: ep.line,
        });
      }
    }
  }

  // 3. Match frontend client API calls (`fetch('/api/...')`) to backend server routes
  for (const file of files) {
    for (const ep of file.apiEndpoints) {
      if (ep.kind !== "client_call") continue;
      for (const route of resolvedServerRoutes) {
        const methodOk =
          route.method === "ALL" || ep.method === route.method;
        if (!methodOk) continue;
        const { matched, exact } = pathsMatch(ep.path, route.fullPath);
        if (matched && file.path !== route.filePath) {
          pushDep({
            sourcePath: file.path,
            targetPath: route.filePath,
            targetExternal: null,
            kind: "api_call",
            evidence: `${ep.method} ${ep.path} → ${route.method} ${route.fullPath}`,
            line: ep.line,
            confidence: exact ? "verified" : "inferred",
            symbolNames: route.handler ? [route.handler] : [],
          });
        }
      }
    }
  }

  // 4. Link DB model users to schema.prisma (or SQL model files)
  const schemaFiles = files.filter(
    (f) => f.language === "Prisma" || f.path.toLowerCase().endsWith("/schema.prisma") || f.path.toLowerCase() === "schema.prisma"
  );
  if (schemaFiles.length > 0) {
    const primarySchema = schemaFiles[0];
    const schemaModelNames = new Map<string, string>();
    for (const m of primarySchema.dbModels) {
      schemaModelNames.set(m.toLowerCase(), m);
    }
    for (const file of files) {
      if (file.path === primarySchema.path) continue;
      const matchedModels = file.dbModels
        .map((m) => schemaModelNames.get(m.toLowerCase()))
        .filter((m): m is string => !!m);
      if (matchedModels.length > 0) {
        pushDep({
          sourcePath: file.path,
          targetPath: primarySchema.path,
          targetExternal: null,
          kind: "db_model",
          evidence: `Queries Prisma model(s): ${Array.from(new Set(matchedModels)).join(", ")}`,
          confidence: "verified",
          symbolNames: Array.from(new Set(matchedModels)),
        });
      }
    }
  }

  return { dependencies, resolvedServerRoutes };
}
