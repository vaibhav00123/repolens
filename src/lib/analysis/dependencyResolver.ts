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

function tryResolveTsImport(
  sourcePath: string,
  specifier: string,
  allPaths: Set<string>,
  aliasPrefixes: Array<{ prefix: string; target: string }>
): string | null {
  const candidates: string[] = [];

  if (specifier.startsWith(".")) {
    const baseDir = path.posix.dirname(sourcePath);
    const joined = path.posix.normalize(path.posix.join(baseDir, specifier));
    candidates.push(joined);
  } else {
    for (const alias of aliasPrefixes) {
      if (specifier.startsWith(alias.prefix)) {
        const rest = specifier.slice(alias.prefix.length);
        candidates.push(path.posix.normalize(path.posix.join(alias.target, rest)));
      }
    }
  }

  for (const base of candidates) {
    if (allPaths.has(base)) return base;
    for (const ext of TS_EXTENSIONS) {
      if (allPaths.has(`${base}${ext}`)) return `${base}${ext}`;
    }
    // ESM `.js` import mapping to `.ts`
    if (/\.(js|jsx|mjs)$/.test(base)) {
      const noExt = base.replace(/\.(js|jsx|mjs)$/, "");
      for (const ext of [".ts", ".tsx", ".mts"]) {
        if (allPaths.has(`${noExt}${ext}`)) return `${noExt}${ext}`;
      }
    }
    for (const ext of TS_EXTENSIONS) {
      if (allPaths.has(`${base}/index${ext}`)) return `${base}/index${ext}`;
    }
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

  if (specifier.startsWith(".")) {
    const dotsMatch = specifier.match(/^(\.+)(.*)$/);
    if (!dotsMatch) return null;
    const upLevels = dotsMatch[1].length - 1;
    let dir = baseDir;
    for (let i = 0; i < upLevels; i++) dir = path.posix.dirname(dir);
    const rel = dotsMatch[2].replace(/\./g, "/");
    const target = rel ? path.posix.normalize(path.posix.join(dir, rel)) : dir;
    if (allPaths.has(`${target}.py`)) return `${target}.py`;
    if (allPaths.has(`${target}/__init__.py`)) return `${target}/__init__.py`;
    return null;
  }

  const modPath = specifier.replace(/\./g, "/");
  for (const p of allPaths) {
    if (!p.endsWith(".py")) continue;
    if (
      p === `${modPath}.py` ||
      p === `src/${modPath}.py` ||
      p === `app/${modPath}.py` ||
      p === `backend/${modPath}.py` ||
      p.endsWith(`/${modPath}.py`) ||
      p.endsWith(`/${modPath}/__init__.py`)
    ) {
      return p;
    }
  }
  return null;
}

function tryResolveJavaImport(specifier: string, allPaths: Set<string>): string | null {
  if (specifier.endsWith(".*")) return null;
  const rel = `${specifier.replace(/\./g, "/")}.java`;
  for (const p of allPaths) {
    if (p === rel || p.endsWith(`/${rel}`)) return p;
  }
  return null;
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

  // Extract simple path aliases from tsconfig.json
  const aliasPrefixes: Array<{ prefix: string; target: string }> = [
    { prefix: "@/", target: "src/" },
    { prefix: "~/", target: "src/" },
  ];
  for (const tc of tsconfigContents) {
    const dir = path.posix.dirname(tc.path);
    try {
      const cleaned = tc.content.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      const parsed = JSON.parse(cleaned) as {
        compilerOptions?: { paths?: Record<string, string[]> };
      };
      const paths = parsed.compilerOptions?.paths;
      if (!paths) continue;
      for (const [k, targets] of Object.entries(paths)) {
        if (!targets?.[0]) continue;
        const prefix = k.replace(/\*$/, "");
        const targetRel = targets[0].replace(/\*$/, "");
        const fullTarget = dir === "." ? targetRel : path.posix.join(dir, targetRel);
        aliasPrefixes.push({ prefix, target: fullTarget });
      }
    } catch {
      // Ignore malformed tsconfig JSONC
    }
  }

  // 1. Resolve file-to-file imports and record router mounts
  const routerMountPrefixes = new Map<string, string[]>(); // targetPath -> ["/api/auth", ...]

  for (const file of files) {
    const importedSymbolToTarget = new Map<string, string>();

    for (const imp of file.imports) {
      let resolved: string | null = null;
      if (file.language === "TypeScript" || file.language === "JavaScript") {
        resolved = tryResolveTsImport(file.path, imp.specifier, allPaths, aliasPrefixes);
      } else if (file.language === "Python") {
        resolved = tryResolvePythonImport(file.path, imp.specifier, allPaths);
      } else if (file.language === "Java") {
        resolved = tryResolveJavaImport(imp.specifier, allPaths);
      }

      imp.resolvedPath = resolved;
      if (resolved && resolved !== file.path) {
        const kind: DependencyKind = file.category === "test" ? "test_for" : "import";
        pushDep({
          sourcePath: file.path,
          targetPath: resolved,
          targetExternal: null,
          kind,
          evidence: `${imp.isDynamic ? "dynamic import" : "import"} "${imp.specifier}"`,
          line: imp.line,
          confidence: imp.isDynamic ? "inferred" : "verified",
          symbolNames: imp.names,
        });

        for (const name of imp.names) {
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
