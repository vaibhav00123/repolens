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
import { detectCodeFlows } from "@/lib/analysis/flowTracer";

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

  it("marks TypeScript files with parser diagnostics as basic rather than fully parsed", () => {
    const parsed = parseTypeScriptFile("src/broken.ts", "export const broken = ;");

    expect(parsed.analysisStatus).toBe("basic");
    expect(parsed.parseNotes).toContain("line 1");
  });

  it("records the local name of aliased TypeScript named imports", () => {
    const parsed = parseTypeScriptFile(
      "src/server.ts",
      'import { authRouter as localAuthRouter } from "./authRoutes";'
    );

    expect(parsed.imports[0]?.names).toContain("authRouter");
    expect(parsed.imports[0]?.localNames).toContain("localAuthRouter");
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

  it("extracts all Flask route methods declared through methods=[...]", () => {
    const py = [
      "from flask import Flask",
      "app = Flask(__name__)",
      '@app.route("/items", methods=["GET", "POST", "PATCH"])',
      "def items():",
      "    return []",
    ].join("\n");

    const parsed = parsePythonFile("app/routes/items.py", py);
    expect(parsed.apiEndpoints.map((endpoint) => endpoint.method)).toEqual(["GET", "POST", "PATCH"]);
    expect(parsed.apiEndpoints.every((endpoint) => endpoint.path === "/items")).toBe(true);
  });

  it("preserves Python local names for aliased imports", () => {
    const py = [
      "from .routes import auth_router as localAuthRouter",
      "import package.router as packageRouter",
    ].join("\n");

    const parsed = parsePythonFile("app/server.py", py);
    expect(parsed.imports[0]?.names).toContain("auth_router");
    expect(parsed.imports[0]?.localNames).toContain("localAuthRouter");
    expect(parsed.imports[1]?.names).toHaveLength(0);
    expect(parsed.imports[1]?.localNames).toContain("packageRouter");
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

  it("normalizes Java static member imports to the declaring class", () => {
    const parsed = parseJavaFile(
      "src/Main.java",
      "import static com.demo.Constants.MAX_VALUE;\npublic class Main {}"
    );

    expect(parsed.imports[0]?.specifier).toBe("com.demo.Constants");
    expect(parsed.imports[0]?.names).toContain("MAX_VALUE");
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

  it("calculates exact Java class and method end lines using balanced braces", () => {
    const java = [
      "public class RangeController {",
      "  public String first() {",
      '    String text = "}";',
      "    /* } */",
      "    return text;",
      "  }",
      '  public String second() { return "ok"; }',
      "}",
    ].join("\n");

    const parsed = parseJavaFile("src/RangeController.java", java);
    const controller = parsed.symbols.find((symbol) => symbol.name === "RangeController");
    const first = parsed.symbols.find((symbol) => symbol.name === "first");
    const second = parsed.symbols.find((symbol) => symbol.name === "second");

    expect(controller?.endLine).toBe(8);
    expect(first?.endLine).toBe(6);
    expect(second?.endLine).toBe(7);
  });

  it("resolves configured TypeScript path aliases with JSONC and fallback targets", () => {
    const files = [
      {
        path: "src/api/client.ts",
        language: "TypeScript",
        category: "frontend",
        imports: [{ specifier: "@shared/types", names: ["UserType"], line: 1 }],
        exports: [],
        apiEndpoints: [],
        dbModels: [],
        externalServices: [],
      },
      {
        path: "common/types.ts",
        language: "TypeScript",
        category: "other",
        imports: [],
        exports: ["UserType"],
        apiEndpoints: [],
        dbModels: [],
        externalServices: [],
      },
    ];

    const result = resolveAllDependencies(files, [{
      path: "tsconfig.json",
      content: [
        "{",
        '  "compilerOptions": {',
        '    "baseUrl": ".",',
        '    "paths": { "@shared/*": ["src/shared/*", "common/*"], }, // trailing comma and comment',
        "  },",
        "}",
      ].join("\n"),
    }]);

    expect(result.dependencies.some((dependency) =>
      dependency.sourcePath === "src/api/client.ts" &&
      dependency.targetPath === "common/types.ts"
    )).toBe(true);
  });

  it("resolves Express router mounts when the imported router uses an alias", () => {
    const result = resolveAllDependencies([
      {
        path: "backend/server.ts",
        language: "TypeScript",
        category: "entry",
        imports: [{
          specifier: "./authRoutes",
          names: ["authRouter"],
          localNames: ["localAuthRouter"],
          line: 1,
        }],
        exports: [],
        apiEndpoints: [{
          method: "USE",
          path: "/api/auth",
          handler: "localAuthRouter",
          line: 3,
          kind: "router_mount",
        }],
        dbModels: [],
        externalServices: [],
      },
      {
        path: "backend/authRoutes.ts",
        language: "TypeScript",
        category: "api",
        imports: [],
        exports: ["authRouter"],
        apiEndpoints: [{
          method: "POST",
          path: "/login",
          handler: "login",
          line: 5,
          kind: "server_route",
        }],
        dbModels: [],
        externalServices: [],
      },
    ], []);

    expect(result.resolvedServerRoutes.some((route) =>
      route.filePath === "backend/authRoutes.ts" && route.fullPath === "/api/auth/login"
    )).toBe(true);
  });

  it("resolves Java wildcard imports to all direct package source files", () => {
    const files = [
      {
        path: "app/Main.java",
        language: "Java",
        category: "entry",
        imports: [{ specifier: "com.demo.*", names: [], line: 1 }],
        exports: [],
        apiEndpoints: [],
        dbModels: [],
        externalServices: [],
      },
      {
        path: "module/src/main/java/com/demo/User.java",
        language: "Java",
        category: "model",
        imports: [],
        exports: ["User"],
        apiEndpoints: [],
        dbModels: [],
        externalServices: [],
      },
      {
        path: "module/src/main/java/com/demo/Order.java",
        language: "Java",
        category: "model",
        imports: [],
        exports: ["Order"],
        apiEndpoints: [],
        dbModels: [],
        externalServices: [],
      },
      {
        path: "module/src/main/java/com/demo/internal/Helper.java",
        language: "Java",
        category: "other",
        imports: [],
        exports: ["Helper"],
        apiEndpoints: [],
        dbModels: [],
        externalServices: [],
      },
    ];

    const result = resolveAllDependencies(files, []);
    const targets = result.dependencies
      .filter((dependency) => dependency.sourcePath === "app/Main.java")
      .map((dependency) => dependency.targetPath)
      .sort();

    expect(targets).toEqual([
      "module/src/main/java/com/demo/Order.java",
      "module/src/main/java/com/demo/User.java",
    ]);
  });

  it("does not choose arbitrary Python or Java targets when module names are ambiguous", () => {
    const pythonFiles = [
      {
        path: "app/main.py",
        language: "Python",
        category: "entry",
        imports: [{ specifier: "utils", names: [], line: 1 }],
        exports: [],
        apiEndpoints: [],
        dbModels: [],
        externalServices: [],
      },
      {
        path: "packages/alpha/utils.py",
        language: "Python",
        category: "other",
        imports: [],
        exports: [],
        apiEndpoints: [],
        dbModels: [],
        externalServices: [],
      },
      {
        path: "packages/beta/utils.py",
        language: "Python",
        category: "other",
        imports: [],
        exports: [],
        apiEndpoints: [],
        dbModels: [],
        externalServices: [],
      },
    ];
    const pythonResult = resolveAllDependencies(pythonFiles, []);
    expect(pythonResult.dependencies.some((dependency) =>
      dependency.sourcePath === "app/main.py" && dependency.targetPath !== null
    )).toBe(false);

    const javaFiles = [
      {
        path: "src/Main.java",
        language: "Java",
        category: "entry",
        imports: [{ specifier: "com.demo.User", names: ["User"], line: 1 }],
        exports: [],
        apiEndpoints: [],
        dbModels: [],
        externalServices: [],
      },
      {
        path: "module-a/com/demo/User.java",
        language: "Java",
        category: "model",
        imports: [],
        exports: ["User"],
        apiEndpoints: [],
        dbModels: [],
        externalServices: [],
      },
      {
        path: "module-b/com/demo/User.java",
        language: "Java",
        category: "model",
        imports: [],
        exports: ["User"],
        apiEndpoints: [],
        dbModels: [],
        externalServices: [],
      },
    ];
    const javaResult = resolveAllDependencies(javaFiles, []);
    expect(javaResult.dependencies.some((dependency) =>
      dependency.sourcePath === "src/Main.java" && dependency.targetPath !== null
    )).toBe(false);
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


describe("Function-level code flow tracing", () => {
  it("traces imported functions that are actually called across files", () => {
    const files = [
      {
        path: "frontend/login.ts",
        name: "login.ts",
        category: "frontend" as const,
        language: "TypeScript",
        content: [
          'import { createSession as submit } from "../services/session";',
          "export function handleLogin() {",
          "  return submit();",
          "}",
        ].join("\n"),
        imports: [{
          specifier: "../services/session",
          names: ["createSession"],
          localNames: ["submit"],
          line: 1,
          resolvedPath: "services/session.ts",
        }],
        symbols: [{
          name: "handleLogin",
          kind: "function" as const,
          startLine: 2,
          endLine: 4,
          exported: true,
        }],
        apiEndpoints: [],
      },
      {
        path: "services/session.ts",
        name: "session.ts",
        category: "service" as const,
        language: "TypeScript",
        content: [
          'import { persistSession } from "./sessionStore";',
          "export function createSession() {",
          "  return persistSession();",
          "}",
        ].join("\n"),
        imports: [{
          specifier: "./sessionStore",
          names: ["persistSession"],
          localNames: ["persistSession"],
          line: 1,
          resolvedPath: "services/sessionStore.ts",
        }],
        symbols: [{
          name: "createSession",
          kind: "function" as const,
          startLine: 2,
          endLine: 4,
          exported: true,
        }],
        apiEndpoints: [],
      },
      {
        path: "services/sessionStore.ts",
        name: "sessionStore.ts",
        category: "service" as const,
        language: "TypeScript",
        content: [
          "export function persistSession() {",
          "  return true;",
          "}",
        ].join("\n"),
        imports: [],
        symbols: [{
          name: "persistSession",
          kind: "function" as const,
          startLine: 1,
          endLine: 3,
          exported: true,
        }],
        apiEndpoints: [],
      },
    ];

    const flows = detectCodeFlows(files, [], []);
    expect(flows).toHaveLength(1);
    expect(flows[0].steps.map((step) => step.symbolName)).toEqual([
      "handleLogin",
      "createSession",
      "persistSession",
    ]);
    expect(flows[0].confidence).toBe("verified");
  });

  it("does not invent a flow when an imported module is never called", () => {
    const files = [
      {
        path: "frontend/login.ts",
        name: "login.ts",
        category: "frontend" as const,
        language: "TypeScript",
        content: [
          'import { createSession } from "../services/session";',
          "export function handleLogin() {",
          '  return "ready";',
          "}",
        ].join("\n"),
        imports: [{
          specifier: "../services/session",
          names: ["createSession"],
          localNames: ["createSession"],
          line: 1,
          resolvedPath: "services/session.ts",
        }],
        symbols: [{
          name: "handleLogin",
          kind: "function" as const,
          startLine: 2,
          endLine: 4,
          exported: true,
        }],
        apiEndpoints: [],
      },
      {
        path: "services/session.ts",
        name: "session.ts",
        category: "service" as const,
        language: "TypeScript",
        content: "export function createSession() { return true; }",
        imports: [],
        symbols: [{
          name: "createSession",
          kind: "function" as const,
          startLine: 1,
          endLine: 1,
          exported: true,
        }],
        apiEndpoints: [],
      },
    ];

    expect(detectCodeFlows(files, [], [])).toEqual([]);
  });

  it("joins a matched frontend API request to its backend handler and service call", () => {
    const files = [
      {
        path: "frontend/client.ts",
        name: "client.ts",
        category: "frontend" as const,
        language: "TypeScript",
        content: [
          "export function submitLogin() {",
          '  return fetch("/api/login", { method: "POST" });',
          "}",
        ].join("\n"),
        imports: [],
        symbols: [{
          name: "submitLogin",
          kind: "function" as const,
          startLine: 1,
          endLine: 3,
          exported: true,
        }],
        apiEndpoints: [],
      },
      {
        path: "backend/authController.ts",
        name: "authController.ts",
        category: "controller" as const,
        language: "TypeScript",
        content: [
          'import { loginService } from "../services/auth";',
          "export function loginController() {",
          "  return loginService();",
          "}",
        ].join("\n"),
        imports: [{
          specifier: "../services/auth",
          names: ["loginService"],
          localNames: ["loginService"],
          line: 1,
          resolvedPath: "backend/services/auth.ts",
        }],
        symbols: [{
          name: "loginController",
          kind: "function" as const,
          startLine: 2,
          endLine: 4,
          exported: true,
        }],
        apiEndpoints: [],
      },
      {
        path: "backend/services/auth.ts",
        name: "auth.ts",
        category: "service" as const,
        language: "TypeScript",
        content: "export function loginService() { return true; }",
        imports: [],
        symbols: [{
          name: "loginService",
          kind: "function" as const,
          startLine: 1,
          endLine: 1,
          exported: true,
        }],
        apiEndpoints: [],
      },
    ];

    const dependency = {
      sourcePath: "frontend/client.ts",
      targetPath: "backend/authController.ts",
      targetExternal: null,
      kind: "api_call" as const,
      evidence: "POST /api/login → POST /api/login",
      line: 2,
      confidence: "verified" as const,
      symbolNames: ["loginController"],
    };
    const routes = [{
      method: "POST",
      fullPath: "/api/login",
      filePath: "backend/authController.ts",
      handler: "loginController",
      line: 2,
    }];

    const flows = detectCodeFlows(files, [dependency], routes);
    expect(flows).toHaveLength(1);
    expect(flows[0].steps.map((step) => step.symbolName)).toEqual([
      "submitLogin",
      "loginController",
      "loginService",
    ]);
  });

  it("labels frontend application entry points as client-side in API flows", () => {
    const files = [
      {
        path: "frontend/app.js",
        name: "app.js",
        category: "entry" as const,
        language: "JavaScript",
        content: [
          "export function sendChat() {",
          '  return fetch("/health");',
          "}",
        ].join("\n"),
        imports: [],
        symbols: [{
          name: "sendChat",
          kind: "function" as const,
          startLine: 1,
          endLine: 3,
          exported: true,
        }],
        apiEndpoints: [],
      },
      {
        path: "backend/routes/health.js",
        name: "health.js",
        category: "api" as const,
        language: "JavaScript",
        content: "export function healthHandler() { return { ok: true }; }",
        imports: [],
        symbols: [{
          name: "healthHandler",
          kind: "function" as const,
          startLine: 1,
          endLine: 1,
          exported: true,
        }],
        apiEndpoints: [],
      },
    ];

    const dependency = {
      sourcePath: "frontend/app.js",
      targetPath: "backend/routes/health.js",
      targetExternal: null,
      kind: "api_call" as const,
      evidence: "GET /health",
      line: 2,
      confidence: "verified" as const,
      symbolNames: ["healthHandler"],
    };
    const routes = [{
      method: "GET",
      fullPath: "/health",
      filePath: "backend/routes/health.js",
      handler: "healthHandler",
      line: 1,
    }];

    const flows = detectCodeFlows(files, [dependency], routes);
    expect(flows).toHaveLength(1);
    expect(flows[0].steps.map((step) => step.role)).toEqual([
      "UI / Client Entry",
      "API Route",
    ]);
  });
});


describe("Python and Java function call flow tracing", () => {
  it("traces a Python imported function call", () => {
    const files = [
      {
        path: "app/routes/login.py",
        name: "login.py",
        category: "frontend" as const,
        language: "Python",
        content: [
          "from app.services.session import create_session as submit",
          "def handle_login():",
          "    return submit()",
        ].join("\n"),
        imports: [{
          specifier: "app.services.session",
          names: ["create_session"],
          localNames: ["submit"],
          line: 1,
          resolvedPath: "app/services/session.py",
        }],
        symbols: [{
          name: "handle_login",
          kind: "function" as const,
          startLine: 2,
          endLine: 3,
          exported: true,
        }],
        apiEndpoints: [],
      },
      {
        path: "app/services/session.py",
        name: "session.py",
        category: "service" as const,
        language: "Python",
        content: "def create_session():\n    return True",
        imports: [],
        symbols: [{
          name: "create_session",
          kind: "function" as const,
          startLine: 1,
          endLine: 2,
          exported: true,
        }],
        apiEndpoints: [],
      },
    ];

    const flows = detectCodeFlows(files, [], []);
    expect(flows).toHaveLength(1);
    expect(flows[0].steps.map((step) => step.symbolName)).toEqual([
      "handle_login",
      "create_session",
    ]);
  });

  it("traces a Java class method invocation through an imported class", () => {
    const files = [
      {
        path: "src/LoginController.java",
        name: "LoginController.java",
        category: "frontend" as const,
        language: "Java",
        content: [
          "import com.demo.AuthService;",
          "public class LoginController {",
          "  public void login() {",
          "    AuthService.authenticate();",
          "  }",
          "}",
        ].join("\n"),
        imports: [{
          specifier: "com.demo.AuthService",
          names: ["AuthService"],
          line: 1,
          resolvedPath: "src/AuthService.java",
        }],
        symbols: [
          {
            name: "LoginController",
            kind: "class" as const,
            startLine: 2,
            endLine: 6,
            exported: true,
          },
          {
            name: "login",
            kind: "method" as const,
            startLine: 3,
            endLine: 5,
            exported: true,
            parentName: "LoginController",
          },
        ],
        apiEndpoints: [],
      },
      {
        path: "src/AuthService.java",
        name: "AuthService.java",
        category: "service" as const,
        language: "Java",
        content: [
          "package com.demo;",
          "public class AuthService {",
          "  public void authenticate() {}",
          "}",
        ].join("\n"),
        imports: [],
        symbols: [
          {
            name: "AuthService",
            kind: "class" as const,
            startLine: 2,
            endLine: 4,
            exported: true,
          },
          {
            name: "authenticate",
            kind: "method" as const,
            startLine: 3,
            endLine: 3,
            exported: true,
            parentName: "AuthService",
          },
        ],
        apiEndpoints: [],
      },
    ];

    const flows = detectCodeFlows(files, [], []);
    expect(flows).toHaveLength(1);
    expect(flows[0].steps.map((step) => step.symbolName)).toEqual([
      "login",
      "authenticate",
    ]);
  });
});
