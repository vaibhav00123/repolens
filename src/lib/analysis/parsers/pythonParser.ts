import type { ApiEndpointRef, ImportRef, ParsedSymbol } from "../../types";
import type { ParseResult } from "./tsParser";

const PYTHON_SERVICE_MAP: Record<string, string> = {
  sqlalchemy: "SQLAlchemy ORM",
  psycopg2: "PostgreSQL",
  asyncpg: "PostgreSQL",
  pymongo: "MongoDB",
  redis: "Redis",
  boto3: "AWS SDK (boto3)",
  stripe: "Stripe",
  openai: "OpenAI API",
  anthropic: "Anthropic API",
  fastapi: "FastAPI",
  flask: "Flask",
  django: "Django",
  celery: "Celery",
  jwt: "JWT Auth",
  passlib: "Password Hashing (passlib)",
  bcrypt: "bcrypt",
};

/**
 * Structural indentation-aware parser for Python source files.
 * Extracts imports, classes, functions/methods, decorators/routes, docstrings, and env vars.
 */
export function parsePythonFile(filePath: string, content: string): ParseResult {
  const lines = content.split(/\r?\n/);
  const imports: ImportRef[] = [];
  const exportsList = new Set<string>();
  const symbols: ParsedSymbol[] = [];
  const apiEndpoints: ApiEndpointRef[] = [];
  const envVars = new Set<string>();
  const dbModels = new Set<string>();
  const externalServices = new Set<string>();

  const pendingDecorators: Array<{ raw: string; line: number }> = [];
  let currentClass: { name: string; indent: number; index: number } | null = null;

  function findBlockEnd(startIdx: number, baseIndent: number): number {
    let endIdx = startIdx;
    for (let j = startIdx + 1; j < lines.length; j++) {
      const l = lines[j];
      if (!l.trim() || l.trim().startsWith("#")) continue;
      const indent = l.search(/\S/);
      if (indent <= baseIndent) break;
      endIdx = j;
    }
    return endIdx + 1;
  }

  function extractDocstring(startIdx: number): string | undefined {
    for (let j = startIdx + 1; j < Math.min(startIdx + 4, lines.length); j++) {
      const trimmed = lines[j].trim();
      if (!trimmed) continue;
      const match = trimmed.match(/^(?:"""|''')(.+?)(?:"""|''')?$/) ??
        trimmed.match(/^(?:"""|''')$/);
      if (match) {
        return match[1]?.trim().slice(0, 240);
      }
      break;
    }
    return undefined;
  }

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    const trimmed = lineText.trim();
    const lineNum = i + 1;
    const indent = lineText.search(/\S/);

    if (!trimmed || trimmed.startsWith("#")) continue;

    // Reset class context if dedented
    if (currentClass && indent <= currentClass.indent && !trimmed.startsWith("@")) {
      currentClass = null;
    }

    // Env vars: os.getenv("FOO") / os.environ["FOO"] / os.environ.get("FOO")
    const envMatches = trimmed.matchAll(
      /(?:os\.getenv|os\.environ\.get)\(\s*["']([A-Z][A-Z0-9_]*)["']|os\.environ\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\]/g
    );
    for (const m of envMatches) {
      const name = m[1] || m[2];
      if (name) envVars.add(name);
    }

    // Imports
    const importMatch = trimmed.match(/^import\s+([A-Za-z0-9_.,\s]+)$/);
    if (importMatch) {
      const modules = importMatch[1].split(",");
      for (const item of modules) {
        const parts = item.trim().split(/\s+as\s+/);
        const moduleName = parts[0];
        if (!moduleName) continue;
        const localName = parts[1] ?? moduleName.split(".")[0];
        imports.push({
          specifier: moduleName,
          names: [],
          localNames: [localName],
          line: lineNum,
        });
        const root = moduleName.split(".")[0].toLowerCase();
        if (PYTHON_SERVICE_MAP[root]) externalServices.add(PYTHON_SERVICE_MAP[root]);
      }
      pendingDecorators.length = 0;
      continue;
    }

    const fromMatch = trimmed.match(/^from\s+(\.*[A-Za-z0-9_.]*)\s+import\s+(.+)$/);
    if (fromMatch) {
      const specifier = fromMatch[1];
      const imported = fromMatch[2]
        .replace(/^[()\s]+|[()\s]+$/g, "")
        .split(",")
        .map((item) => {
          const parts = item.trim().split(/\s+as\s+/);
          return { importedName: parts[0], localName: parts[1] ?? parts[0] };
        })
        .filter((item) => Boolean(item.importedName));
      imports.push({
        specifier,
        names: imported.map((item) => item.importedName),
        localNames: imported.map((item) => item.localName),
        line: lineNum,
      });
      const root = specifier.replace(/^\.+/, "").split(".")[0].toLowerCase();
      if (PYTHON_SERVICE_MAP[root]) externalServices.add(PYTHON_SERVICE_MAP[root]);
      pendingDecorators.length = 0;
      continue;
    }

    // Decorators
    if (trimmed.startsWith("@")) {
      pendingDecorators.push({ raw: trimmed, line: lineNum });
      continue;
    }

    // Class declaration
    const classMatch = trimmed.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)(?:\(([^)]*)\))?\s*:/);
    if (classMatch) {
      const name = classMatch[1];
      const bases = classMatch[2] ?? "";
      const endLine = findBlockEnd(i, indent);
      const isModel = /\b(Base|Model|SQLModel|Document|DeclarativeBase)\b/.test(bases);
      if (isModel) dbModels.add(name);
      const sym: ParsedSymbol = {
        name,
        kind: isModel ? "model" : "class",
        signature: trimmed.replace(/:$/, ""),
        startLine: lineNum,
        endLine,
        exported: !name.startsWith("_"),
        docComment: extractDocstring(i),
      };
      symbols.push(sym);
      if (sym.exported) exportsList.add(name);
      currentClass = { name, indent, index: symbols.length - 1 };
      pendingDecorators.length = 0;
      continue;
    }

    // Function / method declaration
    const defMatch = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/);
    if (defMatch) {
      const name = defMatch[1];
      const params = defMatch[2];
      const endLine = findBlockEnd(i, indent);
      const isMethod = currentClass !== null && indent > currentClass.indent;

      symbols.push({
        name,
        kind: isMethod ? "method" : "function",
        signature: `def ${name}(${params.slice(0, 80)})`,
        startLine: lineNum,
        endLine,
        exported: !isMethod && !name.startsWith("_"),
        parentName: isMethod ? currentClass?.name : undefined,
        docComment: extractDocstring(i),
      });
      if (!isMethod && !name.startsWith("_")) exportsList.add(name);

      // Parse FastAPI/Flask route decorators
      for (const dec of pendingDecorators) {
        const routeMatch = dec.raw.match(
          /^@[A-Za-z0-9_.]+\.(get|post|put|patch|delete|options|head|route|api_route)\(\s*["']([^"']+)["']/i
        );
        if (routeMatch) {
          const decoratorName = routeMatch[1].toLowerCase();
          const explicitMethods = dec.raw.match(/methods\s*=\s*[\[(]([^\])}]*)[\])]/i);
          const declaredMethods = explicitMethods
            ? Array.from(explicitMethods[1].matchAll(/["'](GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)["']/gi))
                .map((match) => match[1].toUpperCase())
            : [];
          const methods = ["route", "api_route"].includes(decoratorName)
            ? (declaredMethods.length > 0 ? Array.from(new Set(declaredMethods)) : ["GET"])
            : [decoratorName.toUpperCase()];

          for (const method of methods) {
            apiEndpoints.push({
              method,
              path: routeMatch[2],
              handler: name,
              line: dec.line,
              kind: "server_route",
            });
          }
        }
      }
      pendingDecorators.length = 0;
      continue;
    }

    pendingDecorators.length = 0;
  }

  return {
    imports,
    exports: Array.from(exportsList),
    symbols,
    apiEndpoints,
    envVars: Array.from(envVars),
    dbModels: Array.from(dbModels),
    externalServices: Array.from(externalServices),
    analysisStatus: "parsed",
    parseNotes: filePath.endsWith(".py")
      ? "Structural indentation-aware Python analysis (dynamic dispatch may not be fully resolved)."
      : undefined,
  };
}
