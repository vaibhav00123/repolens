import type { EntryPointItem, PackageDependency } from "../types";
import { safeJsonParse } from "../utils";

export interface FrameworkDetectionResult {
  frameworks: string[];
  dependencies: PackageDependency[];
  entryPoints: EntryPointItem[];
  description?: string;
}

interface ParsedFileLite {
  path: string;
  name: string;
  language: string;
  category: string;
  content: string;
  apiEndpointsCount: number;
}

const NPM_FRAMEWORKS: Array<{ pkg: string; label: string }> = [
  { pkg: "next", label: "Next.js" },
  { pkg: "react", label: "React" },
  { pkg: "vue", label: "Vue.js" },
  { pkg: "nuxt", label: "Nuxt" },
  { pkg: "svelte", label: "Svelte" },
  { pkg: "@angular/core", label: "Angular" },
  { pkg: "express", label: "Express" },
  { pkg: "fastify", label: "Fastify" },
  { pkg: "@nestjs/core", label: "NestJS" },
  { pkg: "koa", label: "Koa" },
  { pkg: "hono", label: "Hono" },
  { pkg: "@prisma/client", label: "Prisma ORM" },
  { pkg: "mongoose", label: "Mongoose" },
  { pkg: "drizzle-orm", label: "Drizzle ORM" },
  { pkg: "typeorm", label: "TypeORM" },
  { pkg: "sequelize", label: "Sequelize" },
  { pkg: "tailwindcss", label: "Tailwind CSS" },
  { pkg: "vite", label: "Vite" },
  { pkg: "vitest", label: "Vitest" },
  { pkg: "jest", label: "Jest" },
  { pkg: "@playwright/test", label: "Playwright" },
  { pkg: "stripe", label: "Stripe" },
  { pkg: "zod", label: "Zod" },
  { pkg: "jsonwebtoken", label: "JWT Auth" },
  { pkg: "next-auth", label: "NextAuth" },
  { pkg: "graphql", label: "GraphQL" },
  { pkg: "@trpc/server", label: "tRPC" },
];

const PYTHON_FRAMEWORKS: Array<{ pkg: string; label: string }> = [
  { pkg: "fastapi", label: "FastAPI" },
  { pkg: "flask", label: "Flask" },
  { pkg: "django", label: "Django" },
  { pkg: "sqlalchemy", label: "SQLAlchemy" },
  { pkg: "pydantic", label: "Pydantic" },
  { pkg: "pytest", label: "pytest" },
  { pkg: "celery", label: "Celery" },
  { pkg: "torch", label: "PyTorch" },
  { pkg: "tensorflow", label: "TensorFlow" },
  { pkg: "streamlit", label: "Streamlit" },
];

export function detectFrameworksAndMetadata(
  files: ParsedFileLite[]
): FrameworkDetectionResult {
  const frameworks = new Set<string>();
  const dependencies: PackageDependency[] = [];
  const entryPoints: EntryPointItem[] = [];
  let description: string | undefined;

  for (const file of files) {
    const lowerName = file.name.toLowerCase();

    // package.json
    if (lowerName === "package.json") {
      const pkg = safeJsonParse<Record<string, unknown>>(file.content, {});
      if (file.path === "package.json" && typeof pkg.description === "string") {
        description = pkg.description;
      }

      const sections: Array<[string, PackageDependency["scope"]]> = [
        ["dependencies", "runtime"],
        ["devDependencies", "dev"],
        ["peerDependencies", "peer"],
      ];

      for (const [key, scope] of sections) {
        const block = pkg[key];
        if (!block || typeof block !== "object") continue;
        for (const [depName, ver] of Object.entries(block as Record<string, unknown>)) {
          if (typeof ver !== "string") continue;
          dependencies.push({
            name: depName,
            version: ver,
            scope,
            ecosystem: "npm",
            sourceFile: file.path,
          });
          for (const fw of NPM_FRAMEWORKS) {
            if (depName === fw.pkg) frameworks.add(fw.label);
          }
        }
      }

      entryPoints.push({
        path: file.path,
        reason: "Node.js package manifest and scripts",
        kind: "config",
      });
    }

    // requirements.txt
    if (lowerName === "requirements.txt") {
      for (const rawLine of file.content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#") || line.startsWith("-")) continue;
        const m = line.match(/^([A-Za-z0-9_.\-\[\]]+)\s*([<>=!~]+.*)?$/);
        if (!m) continue;
        const name = m[1];
        const ver = m[2]?.trim() || "*";
        dependencies.push({
          name,
          version: ver,
          scope: "runtime",
          ecosystem: "pip",
          sourceFile: file.path,
        });
        for (const fw of PYTHON_FRAMEWORKS) {
          if (name.toLowerCase() === fw.pkg) frameworks.add(fw.label);
        }
      }
      entryPoints.push({
        path: file.path,
        reason: "Python dependency manifest",
        kind: "config",
      });
    }

    // pyproject.toml
    if (lowerName === "pyproject.toml") {
      const lower = file.content.toLowerCase();
      for (const fw of PYTHON_FRAMEWORKS) {
        if (lower.includes(`"${fw.pkg}`) || lower.includes(`'${fw.pkg}`) || lower.includes(`${fw.pkg} `)) {
          frameworks.add(fw.label);
        }
      }
      entryPoints.push({
        path: file.path,
        reason: "Python project configuration",
        kind: "config",
      });
    }

    // pom.xml
    if (lowerName === "pom.xml") {
      if (file.content.includes("spring-boot")) frameworks.add("Spring Boot");
      if (file.content.includes("hibernate")) frameworks.add("Hibernate");
      const artMatches = file.content.matchAll(
        /<artifactId>([^<]+)<\/artifactId>(?:\s*<version>([^<]+)<\/version>)?/g
      );
      let count = 0;
      for (const m of artMatches) {
        if (count++ > 40) break;
        dependencies.push({
          name: m[1].trim(),
          version: m[2]?.trim() || "managed",
          scope: "runtime",
          ecosystem: "maven",
          sourceFile: file.path,
        });
      }
      entryPoints.push({
        path: file.path,
        reason: "Maven build and dependency descriptor",
        kind: "config",
      });
    }

    // Entry files & docs
    if (/^readme(\.md)?$/i.test(file.name) && !file.path.includes("/")) {
      entryPoints.unshift({
        path: file.path,
        reason: "Primary project documentation",
        kind: "docs",
      });
    } else if (lowerName === "schema.prisma") {
      frameworks.add("Prisma ORM");
      entryPoints.push({
        path: file.path,
        reason: "Prisma relational database schema",
        kind: "schema",
      });
    } else if (lowerName === "dockerfile") {
      frameworks.add("Docker");
    } else if (lowerName.startsWith("docker-compose")) {
      frameworks.add("Docker Compose");
    } else if (file.category === "entry") {
      const isFrontend =
        file.name.endsWith(".tsx") ||
        file.name.endsWith(".jsx") ||
        file.path.toLowerCase().includes("frontend") ||
        file.path.toLowerCase().includes("client");
      entryPoints.push({
        path: file.path,
        reason: isFrontend
          ? "Frontend application entry point"
          : "Backend / application entry point",
        kind: isFrontend ? "frontend" : "server",
      });
    } else if (
      file.category === "api" &&
      file.apiEndpointsCount > 0 &&
      entryPoints.filter((e) => e.kind === "router").length < 6
    ) {
      entryPoints.push({
        path: file.path,
        reason: `Defines ${file.apiEndpointsCount} API route/endpoint declaration(s)`,
        kind: "router",
      });
    }
  }

  // Deduplicate dependencies by ecosystem+name+sourceFile
  const seenDeps = new Set<string>();
  const uniqueDeps = dependencies.filter((d) => {
    const key = `${d.ecosystem}:${d.name}:${d.scope}`;
    if (seenDeps.has(key)) return false;
    seenDeps.add(key);
    return true;
  });

  // Deduplicate entry points
  const seenEntries = new Set<string>();
  const uniqueEntries = entryPoints.filter((e) => {
    if (seenEntries.has(e.path)) return false;
    seenEntries.add(e.path);
    return true;
  });

  return {
    frameworks: Array.from(frameworks),
    dependencies: uniqueDeps,
    entryPoints: uniqueEntries.slice(0, 18),
    description,
  };
}
