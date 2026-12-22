import ts from "typescript";
import type { ApiEndpointRef, ImportRef, ParsedSymbol } from "../../types";

export interface ParseResult {
  imports: ImportRef[];
  exports: string[];
  symbols: ParsedSymbol[];
  apiEndpoints: ApiEndpointRef[];
  envVars: string[];
  dbModels: string[];
  externalServices: string[];
  analysisStatus: "parsed" | "basic" | "error";
  parseNotes?: string;
}

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete", "options", "head"]);

function getLine(sf: ts.SourceFile, pos: number): number {
  return sf.getLineAndCharacterOfPosition(pos).line + 1;
}

function getLeadingDoc(sf: ts.SourceFile, node: ts.Node): string | undefined {
  const ranges = ts.getLeadingCommentRanges(sf.text, node.getFullStart());
  if (!ranges || ranges.length === 0) return undefined;
  const last = ranges[ranges.length - 1];
  const raw = sf.text.slice(last.pos, last.end);
  if (!raw.startsWith("/**")) return undefined;
  return raw
    .replace(/^\/\*\*/, "")
    .replace(/\*\/$/, "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*\*\s?/, "").trim())
    .filter((line) => line && !line.startsWith("@"))
    .join(" ")
    .slice(0, 260);
}

function isExported(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  return !!mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
}

function resolveTemplateUrl(
  node: ts.Expression,
  stringConsts: Map<string, string>
): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    let result = node.head.text;
    for (const span of node.templateSpans) {
      if (ts.isIdentifier(span.expression)) {
        const val = stringConsts.get(span.expression.text);
        result += val ?? `:${span.expression.text}`;
      } else {
        result += ":param";
      }
      result += span.literal.text;
    }
    return result;
  }
  return null;
}

function normalizeApiPath(raw: string): string | null {
  if (!raw) return null;
  let cleaned = raw.trim();
  // Strip origin if absolute http(s) URL pointing to localhost or same-app API
  cleaned = cleaned.replace(/^https?:\/\/[^/]+/i, "");
  if (!cleaned.startsWith("/api") && !cleaned.startsWith("api/")) {
    return null;
  }
  if (!cleaned.startsWith("/")) cleaned = `/${cleaned}`;
  // Remove query string
  cleaned = cleaned.split("?")[0];
  // Normalize trailing slash (except root)
  if (cleaned.length > 1) cleaned = cleaned.replace(/\/+$/, "");
  return cleaned;
}

function isNextAppRouteFile(filePath: string): boolean {
  return /(^|\/)app\/.*\/route\.(ts|tsx|js|jsx|mjs)$/.test(filePath);
}

function inferNextRoutePath(filePath: string): string {
  const match = filePath.match(/(?:^|\/)app(\/.*)\/route\.(ts|tsx|js|jsx|mjs)$/);
  if (!match) return "/api";
  const segments = match[1]
    .split("/")
    .filter((s) => s && !s.startsWith("(") && !s.endsWith(")"))
    .map((s) => s.replace(/^\[(\.\.\.)?(.+)\]$/, ":$2"));
  return `/${segments.join("/")}` || "/";
}

function isNextPagesApiFile(filePath: string): boolean {
  return /(^|\/)pages\/api\/.*\.(ts|js|mjs)$/.test(filePath);
}

function inferNextPagesApiPath(filePath: string): string {
  const match = filePath.match(/(?:^|\/)pages(\/api\/.*)\.(ts|js|mjs)$/);
  if (!match) return "/api";
  return match[1]
    .replace(/\/index$/, "")
    .replace(/\[(\.\.\.)?(.+)\]/g, ":$2");
}

function detectExternalServiceFromPkg(spec: string): string | null {
  const pkg = spec.startsWith("@")
    ? spec.split("/").slice(0, 2).join("/")
    : spec.split("/")[0];
  const map: Record<string, string> = {
    stripe: "Stripe",
    "@prisma/client": "Prisma ORM",
    mongoose: "MongoDB (Mongoose)",
    mongodb: "MongoDB",
    pg: "PostgreSQL",
    mysql2: "MySQL",
    redis: "Redis",
    ioredis: "Redis",
    nodemailer: "SMTP / Email",
    resend: "Resend Email",
    "@sendgrid/mail": "SendGrid",
    "@aws-sdk/client-s3": "AWS S3",
    "aws-sdk": "AWS",
    openai: "OpenAI API",
    "@anthropic-ai/sdk": "Anthropic API",
    "@google/generative-ai": "Google Gemini API",
    firebase: "Firebase",
    "firebase-admin": "Firebase Admin",
    "@supabase/supabase-js": "Supabase",
    twilio: "Twilio",
    jsonwebtoken: "JWT Auth",
    bcryptjs: "bcrypt",
    bcrypt: "bcrypt",
    multer: "File Uploads (Multer)",
  };
  return map[pkg] ?? null;
}

/**
 * Parses JavaScript/TypeScript/JSX/TSX source files using the TypeScript compiler AST.
 */
export function parseTypeScriptFile(filePath: string, content: string): ParseResult {
  const imports: ImportRef[] = [];
  const exportsList = new Set<string>();
  const symbols: ParsedSymbol[] = [];
  const apiEndpoints: ApiEndpointRef[] = [];
  const envVars = new Set<string>();
  const dbModels = new Set<string>();
  const externalServices = new Set<string>();
  const stringConsts = new Map<string, string>();

  const scriptKind = filePath.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : filePath.endsWith(".jsx")
      ? ts.ScriptKind.JSX
      : /\.(js|mjs|cjs)$/.test(filePath)
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS;

  let sf: ts.SourceFile;
  try {
    sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind);
  } catch (err) {
    return {
      imports: [],
      exports: [],
      symbols: [],
      apiEndpoints: [],
      envVars: [],
      dbModels: [],
      externalServices: [],
      analysisStatus: "error",
      parseNotes: err instanceof Error ? err.message : "AST parsing failed",
    };
  }

  const parseDiagnostics = (sf as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
  const parseNotes = parseDiagnostics.length > 0
    ? parseDiagnostics.slice(0, 5).map((diagnostic) => {
        const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
        if (diagnostic.file && diagnostic.start !== undefined) {
          const location = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
          return `line ${location.line + 1}: ${message}`;
        }
        return message;
      }).join("; ")
    : undefined;

  // First pass: collect top-level string constants like `const API_BASE = "/api"`
  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.initializer &&
          (ts.isStringLiteral(decl.initializer) ||
            ts.isNoSubstitutionTemplateLiteral(decl.initializer))
        ) {
          stringConsts.set(decl.name.text, decl.initializer.text);
        }
      }
    }
  }

  const nextAppRoute = isNextAppRouteFile(filePath);
  const nextRoutePath = nextAppRoute ? inferNextRoutePath(filePath) : null;

  function visit(node: ts.Node, parentClass?: string) {
    // ES Imports
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const specifier = node.moduleSpecifier.text;
      const names: string[] = [];
      const localNames: string[] = [];
      const clause = node.importClause;
      if (clause) {
        if (clause.name) {
          names.push(clause.name.text);
          localNames.push(clause.name.text);
        }
        if (clause.namedBindings) {
          if (ts.isNamespaceImport(clause.namedBindings)) {
            names.push("* as " + clause.namedBindings.name.text);
            localNames.push(clause.namedBindings.name.text);
          } else if (ts.isNamedImports(clause.namedBindings)) {
            for (const element of clause.namedBindings.elements) {
              names.push(element.propertyName ? element.propertyName.text : element.name.text);
              localNames.push(element.name.text);
            }
          }
        }
      }
      imports.push({
        specifier,
        names,
        localNames,
        line: getLine(sf, node.getStart()),
      });
      const extSvc = detectExternalServiceFromPkg(specifier);
      if (extSvc) externalServices.add(extSvc);
    }

    // Export from re-exports
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const names: string[] = [];
      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) {
          names.push(el.name.text);
          exportsList.add(el.name.text);
        }
      }
      imports.push({
        specifier: node.moduleSpecifier.text,
        names,
        line: getLine(sf, node.getStart()),
      });
    }

    // Named export assignments
    if (ts.isExportAssignment(node)) {
      exportsList.add("default");
    }

    // Functions
    if (ts.isFunctionDeclaration(node) && node.name) {
      const name = node.name.text;
      const exported = isExported(node);
      if (exported) exportsList.add(name);

      const isHook = /^use[A-Z]/.test(name);
      const isComponent = /^[A-Z]/.test(name) && /\.(tsx|jsx)$/.test(filePath);
      const kind: ParsedSymbol["kind"] = isHook
        ? "hook"
        : isComponent
          ? "component"
          : "function";
      const params = node.parameters.map((p) => p.name.getText(sf)).join(", ");
      const startLine = getLine(sf, node.getStart());
      const endLine = getLine(sf, node.getEnd());

      symbols.push({
        name,
        kind,
        signature: `function ${name}(${params})`,
        startLine,
        endLine,
        exported,
        docComment: getLeadingDoc(sf, node),
      });

      if (
        nextAppRoute &&
        exported &&
        nextRoutePath &&
        HTTP_METHODS.has(name.toLowerCase())
      ) {
        apiEndpoints.push({
          method: name.toUpperCase(),
          path: nextRoutePath,
          handler: name,
          line: startLine,
          kind: "server_route",
        });
      }
    }

    // Classes
    if (ts.isClassDeclaration(node) && node.name) {
      const className = node.name.text;
      const exported = isExported(node);
      if (exported) exportsList.add(className);
      symbols.push({
        name: className,
        kind: "class",
        signature: `class ${className}`,
        startLine: getLine(sf, node.getStart()),
        endLine: getLine(sf, node.getEnd()),
        exported,
        docComment: getLeadingDoc(sf, node),
      });

      for (const member of node.members) {
        if (ts.isMethodDeclaration(member) && member.name) {
          const methodName = member.name.getText(sf);
          const params = member.parameters.map((p) => p.name.getText(sf)).join(", ");
          symbols.push({
            name: methodName,
            kind: "method",
            signature: `${className}.${methodName}(${params})`,
            startLine: getLine(sf, member.getStart()),
            endLine: getLine(sf, member.getEnd()),
            exported: false,
            parentName: className,
            docComment: getLeadingDoc(sf, member),
          });
        }
      }
    }

    // Interfaces, Type Aliases, Enums
    if (ts.isInterfaceDeclaration(node)) {
      const name = node.name.text;
      const exported = isExported(node);
      if (exported) exportsList.add(name);
      symbols.push({
        name,
        kind: "interface",
        signature: `interface ${name}`,
        startLine: getLine(sf, node.getStart()),
        endLine: getLine(sf, node.getEnd()),
        exported,
        docComment: getLeadingDoc(sf, node),
      });
    }
    if (ts.isTypeAliasDeclaration(node)) {
      const name = node.name.text;
      const exported = isExported(node);
      if (exported) exportsList.add(name);
      symbols.push({
        name,
        kind: "type",
        signature: `type ${name}`,
        startLine: getLine(sf, node.getStart()),
        endLine: getLine(sf, node.getEnd()),
        exported,
      });
    }
    if (ts.isEnumDeclaration(node)) {
      const name = node.name.text;
      const exported = isExported(node);
      if (exported) exportsList.add(name);
      symbols.push({
        name,
        kind: "enum",
        signature: `enum ${name}`,
        startLine: getLine(sf, node.getStart()),
        endLine: getLine(sf, node.getEnd()),
        exported,
      });
    }

    // Top-level variable declarations (arrow funcs, exported consts, Router() instances)
    if (ts.isVariableStatement(node) && ts.isSourceFile(node.parent)) {
      const exported = isExported(node);
      for (const decl of node.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name)) continue;
        const name = decl.name.text;
        if (exported) exportsList.add(name);

        const init = decl.initializer;
        if (init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
          const isHook = /^use[A-Z]/.test(name);
          const isComponent = /^[A-Z]/.test(name) && /\.(tsx|jsx)$/.test(filePath);
          const params = init.parameters.map((p) => p.name.getText(sf)).join(", ");
          symbols.push({
            name,
            kind: isHook ? "hook" : isComponent ? "component" : "function",
            signature: `const ${name} = (${params}) => ...`,
            startLine: getLine(sf, decl.getStart()),
            endLine: getLine(sf, decl.getEnd()),
            exported,
            docComment: getLeadingDoc(sf, node),
          });
        } else if (exported) {
          symbols.push({
            name,
            kind: "const",
            signature: `export const ${name}`,
            startLine: getLine(sf, decl.getStart()),
            endLine: getLine(sf, decl.getEnd()),
            exported: true,
            docComment: getLeadingDoc(sf, node),
          });
        }
      }
    }

    // Call expressions: require(), dynamic import(), Express routes, fetch/axios, prisma.<model>
    if (ts.isCallExpression(node)) {
      const line = getLine(sf, node.getStart());

      // Dynamic import('...')
      if (
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length >= 1 &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        imports.push({
          specifier: node.arguments[0].text,
          names: [],
          line,
          isDynamic: true,
        });
      }

      // CommonJS require('...')
      if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === "require" &&
        node.arguments.length === 1 &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        const spec = node.arguments[0].text;
        imports.push({ specifier: spec, names: [], line });
        const extSvc = detectExternalServiceFromPkg(spec);
        if (extSvc) externalServices.add(extSvc);
      }

      // fetch('/api/...')
      if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === "fetch" &&
        node.arguments.length >= 1
      ) {
        const resolved = resolveTemplateUrl(node.arguments[0], stringConsts);
        const norm = resolved ? normalizeApiPath(resolved) : null;
        if (norm) {
          let method = "GET";
          if (node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
            for (const prop of node.arguments[1].properties) {
              if (
                ts.isPropertyAssignment(prop) &&
                ts.isIdentifier(prop.name) &&
                prop.name.text === "method" &&
                ts.isStringLiteral(prop.initializer)
              ) {
                method = prop.initializer.text.toUpperCase();
              }
            }
          }
          apiEndpoints.push({
            method,
            path: norm,
            line,
            kind: "client_call",
          });
        }
      }

      // Property access calls: router.post('/login', handler), app.use('/api/auth', authRouter), axios.get(...), prisma.user.findUnique(...)
      if (ts.isPropertyAccessExpression(node.expression)) {
        const propName = node.expression.name.text;
        const lowerProp = propName.toLowerCase();
        const objText = node.expression.expression.getText(sf);

        // axios.<method>('/api/...')
        if (objText === "axios" && HTTP_METHODS.has(lowerProp) && node.arguments[0]) {
          const resolved = resolveTemplateUrl(node.arguments[0], stringConsts);
          const norm = resolved ? normalizeApiPath(resolved) : null;
          if (norm) {
            apiEndpoints.push({
              method: lowerProp.toUpperCase(),
              path: norm,
              line,
              kind: "client_call",
            });
          }
        }

        // Express/Fastify route mount: app.use('/api/auth', authRouter)
        if (
          lowerProp === "use" &&
          /(app|server|api|router)$/i.test(objText) &&
          node.arguments.length >= 2 &&
          ts.isStringLiteral(node.arguments[0])
        ) {
          const mountPath = node.arguments[0].text;
          const handler = node.arguments[1].getText(sf);
          apiEndpoints.push({
            method: "USE",
            path: mountPath,
            handler,
            line,
            kind: "router_mount",
          });
        }

        // Express/Fastify HTTP method route: router.post('/login', loginController)
        if (
          HTTP_METHODS.has(lowerProp) &&
          /(app|router|server|routes?)$/i.test(objText) &&
          node.arguments.length >= 1 &&
          ts.isStringLiteral(node.arguments[0])
        ) {
          const routePath = node.arguments[0].text;
          const handlerArg =
            node.arguments.length >= 2
              ? node.arguments[node.arguments.length - 1]
              : undefined;
          const handlerName =
            handlerArg && ts.isIdentifier(handlerArg)
              ? handlerArg.text
              : handlerArg && ts.isPropertyAccessExpression(handlerArg)
                ? handlerArg.getText(sf)
                : undefined;

          apiEndpoints.push({
            method: lowerProp.toUpperCase(),
            path: routePath,
            handler: handlerName,
            line,
            kind: "server_route",
            prefixVar: objText,
          });
        }

        // Prisma DB model usage: prisma.user.findUnique(...)
        if (
          ts.isPropertyAccessExpression(node.expression.expression) &&
          /(^|\.)(prisma|db|tx)$/i.test(
            node.expression.expression.expression.getText(sf)
          )
        ) {
          const modelName = node.expression.expression.name.text;
          if (!modelName.startsWith("$") && /^[a-z][A-Za-z0-9_]*$/.test(modelName)) {
            dbModels.add(modelName);
          }
        }
      }
    }

    // Environment variables: process.env.FOO or import.meta.env.VITE_FOO
    if (ts.isPropertyAccessExpression(node)) {
      const exprText = node.expression.getText(sf);
      if (exprText === "process.env" || exprText === "import.meta.env") {
        const varName = node.name.text;
        if (/^[A-Z][A-Z0-9_]*$/.test(varName)) {
          envVars.add(varName);
        }
      }
    }

    ts.forEachChild(node, (child) => visit(child, parentClass));
  }

  visit(sf);

  // Pages Router API route detection
  if (isNextPagesApiFile(filePath)) {
    apiEndpoints.push({
      method: "ALL",
      path: inferNextPagesApiPath(filePath),
      handler: "default",
      line: 1,
      kind: "server_route",
    });
  }

  return {
    imports,
    exports: Array.from(exportsList),
    symbols,
    apiEndpoints,
    envVars: Array.from(envVars),
    dbModels: Array.from(dbModels),
    externalServices: Array.from(externalServices),
    analysisStatus: parseDiagnostics.length > 0 ? "basic" : "parsed",
    parseNotes,
  };
}
