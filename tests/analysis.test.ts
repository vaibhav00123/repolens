import { describe, expect, it } from "vitest";
import {
  classifyFileCategory,
  detectLanguage,
  parseGitignore,
  shouldExcludePath,
} from "@/lib/analysis/exclusions";
import { parseTypeScriptFile } from "@/lib/analysis/parsers/tsParser";
import { parsePythonFile } from "@/lib/analysis/parsers/pythonParser";
import { parseJavaFile } from "@/lib/analysis/parsers/javaParser";
import { resolveAllDependencies } from "@/lib/analysis/dependencyResolver";
import { detectOutdatedDocReferences } from "@/lib/analysis/setupAndDocs";

describe("Exclusions & Language Detection", () => {
  it("detects languages and applies exclusion rules accurately", () => {
    expect(detectLanguage("src/App.tsx")).toBe("TypeScript");
    expect(detectLanguage("api/main.py")).toBe("Python");
    expect(detectLanguage("UserController.java")).toBe("Java");
    expect(detectLanguage("Dockerfile")).toBe("Dockerfile");
    expect(detectLanguage("prisma/schema.prisma")).toBe("Prisma");

    expect(shouldExcludePath("node_modules/react/index.js", 100, 300000)).toMatch(/Excluded directory/);
    expect(shouldExcludePath("dist/app.min.js", 100, 300000)).toMatch(/Excluded directory/);
    expect(shouldExcludePath("assets/logo.png", 100, 300000)).toMatch(/Binary/);
    expect(shouldExcludePath("package-lock.json", 100, 300000)).toMatch(/lockfile/);
    expect(shouldExcludePath("src/huge.ts", 500000, 300000)).toMatch(/size limit/);

    const patterns = parseGitignore("# comment\ntmp/\n*.log\n");
    expect(shouldExcludePath("tmp/cache.txt", 10, 300000, patterns)).toMatch(/\.gitignore/);
    expect(shouldExcludePath("debug.log", 10, 300000, patterns)).toMatch(/\.gitignore/);
    expect(shouldExcludePath("src/server.ts", 200, 300000, patterns)).toBeNull();
  });

  it("classifies file categories cleanly", () => {
    expect(classifyFileCategory("backend/src/routes/authRoutes.ts", "TypeScript")).toBe("api");
    expect(classifyFileCategory("frontend/src/api/authApi.ts", "TypeScript")).toBe("frontend");
    expect(classifyFileCategory("backend/src/services/AuthService.ts", "TypeScript")).toBe("service");
    expect(classifyFileCategory("backend/src/models/User.ts", "TypeScript")).toBe("model");
    expect(classifyFileCategory("backend/tests/auth.test.ts", "TypeScript")).toBe("test");
  });
});

describe("Multi-language Parsers", () => {
  it("extracts TS imports, symbols, line ranges, Express routes, fetch calls, prisma models, and env vars", () => {
    const code = `
import { prisma } from "../db/prisma";
const API_BASE = "/api";

/** Authenticates user credentials. */
export class AuthService {
  async login(email: string) {
    const secret = process.env.JWT_SECRET;
    await fetch(\`\${API_BASE}/auth/login\`, { method: "POST" });
    return prisma.user.findUnique({ where: { email } });
  }
}
`.trim();

    const parsed = parseTypeScriptFile("src/services/AuthService.ts", code);
    expect(parsed.analysisStatus).toBe("parsed");
    expect(parsed.imports[0]?.specifier).toBe("../db/prisma");
    expect(parsed.symbols.some((s) => s.name === "AuthService" && s.kind === "class" && s.startLine === 5)).toBe(true);
    expect(parsed.symbols.some((s) => s.name === "login" && s.kind === "method")).toBe(true);
    expect(parsed.envVars).toContain("JWT_SECRET");
    expect(parsed.dbModels).toContain("user");
    expect(parsed.apiEndpoints.some((e) => e.kind === "client_call" && e.method === "POST" && e.path === "/api/auth/login")).toBe(true);
  });

  it("extracts Python classes, FastAPI routes, imports, docstrings, and env vars", () => {
    const py = `
import os
from fastapi import APIRouter

router = APIRouter()

class UserModel(Base):
    """Stores application users."""
    pass

@router.post("/api/users")
async def create_user(name: str):
    key = os.getenv("APP_SECRET")
    return {"name": name, "ok": bool(key)}
`.trim();

    const parsed = parsePythonFile("app/routes/users.py", py);
    expect(parsed.imports.some((i) => i.specifier === "fastapi")).toBe(true);
    expect(parsed.symbols.some((s) => s.name === "UserModel" && s.kind === "model")).toBe(true);
    expect(parsed.symbols.some((s) => s.name === "create_user" && s.kind === "function")).toBe(true);
    expect(parsed.apiEndpoints.some((e) => e.method === "POST" && e.path === "/api/users")).toBe(true);
    expect(parsed.envVars).toContain("APP_SECRET");
  });

  it("extracts Java Spring annotations, entities, methods, and imports", () => {
    const java = `
package com.demo;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/orders")
public class OrderController {
    @GetMapping("/list")
    public String listOrders() {
        String env = System.getenv("ORDER_MODE");
        return env;
    }
}
`.trim();

    const parsed = parseJavaFile("src/main/java/com/demo/OrderController.java", java);
    expect(parsed.symbols.some((s) => s.name === "OrderController" && s.kind === "class")).toBe(true);
    expect(parsed.symbols.some((s) => s.name === "listOrders" && s.kind === "method")).toBe(true);
    expect(parsed.apiEndpoints.some((e) => e.method === "GET" && e.path === "/api/orders/list")).toBe(true);
    expect(parsed.envVars).toContain("ORDER_MODE");
  });
});

describe("Dependency Resolution & Outdated Docs Check", () => {
  it("resolves Express router mounts and links frontend fetch calls to backend routes", () => {
    const result = resolveAllDependencies(
      [
        {
          path: "frontend/api.ts",
          language: "TypeScript",
          category: "frontend",
          imports: [],
          exports: ["login"],
          apiEndpoints: [{ method: "POST", path: "/api/auth/login", line: 3, kind: "client_call" }],
          dbModels: [],
          externalServices: [],
        },
        {
          path: "backend/server.ts",
          language: "TypeScript",
          category: "entry",
          imports: [{ specifier: "./authRoutes", names: ["authRouter"], line: 1 }],
          exports: [],
          apiEndpoints: [
            { method: "USE", path: "/api/auth", handler: "authRouter", line: 4, kind: "router_mount" },
          ],
          dbModels: [],
          externalServices: [],
        },
        {
          path: "backend/authRoutes.ts",
          language: "TypeScript",
          category: "api",
          imports: [],
          exports: ["authRouter"],
          apiEndpoints: [{ method: "POST", path: "/login", handler: "loginCtrl", line: 5, kind: "server_route" }],
          dbModels: [],
          externalServices: [],
        },
      ],
      []
    );

    expect(result.resolvedServerRoutes.some((r) => r.fullPath === "/api/auth/login")).toBe(true);
    expect(
      result.dependencies.some(
        (d) => d.kind === "api_call" && d.sourcePath === "frontend/api.ts" && d.targetPath === "backend/authRoutes.ts"
      )
    ).toBe(true);
  });

  it("flags missing file paths and missing npm scripts documented in Markdown", () => {
    const issues = detectOutdatedDocReferences(
      [
        {
          path: "README.md",
          content: "See `src/missing/old.ts` and `src/real.ts`, then run `npm run ghost` or `npm run dev`.",
        },
      ],
      new Set(["README.md", "src/real.ts"]),
      new Set(["dev"])
    );

    expect(issues.some((i) => i.kind === "missing_path" && i.referencedValue === "src/missing/old.ts")).toBe(true);
    expect(issues.some((i) => i.kind === "missing_path" && i.referencedValue === "src/real.ts")).toBe(false);
    expect(issues.some((i) => i.kind === "missing_script" && i.referencedValue === "npm run ghost")).toBe(true);
    expect(issues.some((i) => i.kind === "missing_script" && i.referencedValue === "npm run dev")).toBe(false);
  });
});
