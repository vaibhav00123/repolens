import type { ApiEndpointRef, ImportRef, ParsedSymbol } from "../../types";
import type { ParseResult } from "./tsParser";


interface JavaClassContext {
  name: string;
  endLine: number;
  basePath: string;
}

function findDeclarationEndLine(lines: string[], startLineIndex: number): number {
  let state: "code" | "lineComment" | "blockComment" | "string" | "char" | "textBlock" = "code";
  let escaped = false;
  let depth = 0;
  let foundBody = false;

  for (let lineIndex = startLineIndex; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex];
    for (let i = 0; i < line.length; i++) {
      const current = line[i];
      const next = line[i + 1];
      const third = line[i + 2];

      if (state === "lineComment") break;
      if (state === "blockComment") {
        if (current === "*" && next === "/") {
          state = "code";
          i++;
        }
        continue;
      }
      if (state === "string" || state === "char") {
        if (escaped) {
          escaped = false;
          continue;
        }
        if (current === "\\") {
          escaped = true;
          continue;
        }
        if ((state === "string" && current === '"') || (state === "char" && current === "'")) {
          state = "code";
        }
        continue;
      }
      if (state === "textBlock") {
        if (current === '"' && next === '"' && third === '"') {
          state = "code";
          i += 2;
        }
        continue;
      }

      if (current === "/" && next === "/") {
        state = "lineComment";
        break;
      }
      if (current === "/" && next === "*") {
        state = "blockComment";
        i++;
        continue;
      }
      if (current === '"' && next === '"' && third === '"') {
        state = "textBlock";
        i += 2;
        continue;
      }
      if (current === '"') {
        state = "string";
        continue;
      }
      if (current === "'") {
        state = "char";
        continue;
      }
      if (current === "{") {
        foundBody = true;
        depth++;
      } else if (current === "}" && foundBody) {
        depth--;
        if (depth === 0) return lineIndex + 1;
      } else if (current === ";" && !foundBody) {
        return lineIndex + 1;
      }
    }

    if (state === "lineComment") state = "code";
  }

  return lines.length;
}

/**
 * Structural parser for Java source files (classes, interfaces, records, methods, Spring routes).
 */
export function parseJavaFile(_filePath: string, content: string): ParseResult {
  const lines = content.split(/\r?\n/);
  const imports: ImportRef[] = [];
  const exportsList = new Set<string>();
  const symbols: ParsedSymbol[] = [];
  const apiEndpoints: ApiEndpointRef[] = [];
  const envVars = new Set<string>();
  const dbModels = new Set<string>();
  const externalServices = new Set<string>();

  const classStack: JavaClassContext[] = [];
  let pendingAnnotations: Array<{ raw: string; line: number }> = [];

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const lineNum = i + 1;
    while (classStack.length > 0 && classStack[classStack.length - 1].endLine < lineNum) {
      classStack.pop();
    }
    const currentClass = classStack[classStack.length - 1]?.name ?? null;
    const classBasePath = classStack[classStack.length - 1]?.basePath ?? "";
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("*")) continue;

    // Imports
    const importMatch = trimmed.match(/^import\s+(static\s+)?([A-Za-z0-9_.*]+)\s*;/);
    if (importMatch) {
      const isStaticImport = Boolean(importMatch[1]);
      const importedPath = importMatch[2];
      const spec = isStaticImport
        ? importedPath.endsWith(".*")
          ? importedPath.slice(0, -2)
          : importedPath.split(".").slice(0, -1).join(".")
        : importedPath;
      const simpleName = isStaticImport
        ? importedPath.split(".").pop() ?? importedPath
        : spec.split(".").pop() ?? spec;
      imports.push({ specifier: spec, names: simpleName === "*" ? [] : [simpleName], line: lineNum });
      if (spec.startsWith("org.springframework")) externalServices.add("Spring Framework");
      if (spec.startsWith("javax.persistence") || spec.startsWith("jakarta.persistence")) {
        externalServices.add("JPA / Hibernate");
      }
      if (spec.startsWith("com.stripe")) externalServices.add("Stripe");
      continue;
    }

    // Environment variables
    const envMatches = trimmed.matchAll(/System\.getenv\(\s*"([A-Z][A-Z0-9_]*)"\s*\)/g);
    for (const m of envMatches) envVars.add(m[1]);

    // Annotations
    if (trimmed.startsWith("@")) {
      pendingAnnotations.push({ raw: trimmed, line: lineNum });
      continue;
    }

    // Class / interface / enum / record declaration
    const classMatch = trimmed.match(
      /^(?:public|protected|private)?\s*(?:abstract|final|static)?\s*(class|interface|enum|record)\s+([A-Za-z_][A-Za-z0-9_]*)/
    );
    if (classMatch) {
      const keyword = classMatch[1];
      const name = classMatch[2];
      const isEntity = pendingAnnotations.some((a) => /^@Entity\b/.test(a.raw));
      if (isEntity) dbModels.add(name);

      const reqMap = pendingAnnotations.find((a) => /^@RequestMapping\b/.test(a.raw));
      const pMatch = reqMap?.raw.match(/"([^"]+)"/);
      const nextClassBasePath = pMatch ? pMatch[1].replace(/\/+$/, "") : "";

      const kind: ParsedSymbol["kind"] = isEntity
        ? "model"
        : keyword === "interface"
          ? "interface"
          : keyword === "enum"
            ? "enum"
            : "class";

      const isPublic = /^public\s/.test(trimmed);
      if (isPublic) exportsList.add(name);

      symbols.push({
        name,
        kind,
        signature: trimmed.replace(/\s*\{.*$/, ""),
        startLine: lineNum,
        endLine: findDeclarationEndLine(lines, i),
        exported: isPublic,
      });

      classStack.push({
        name,
        endLine: findDeclarationEndLine(lines, i),
        basePath: nextClassBasePath,
      });
      pendingAnnotations = [];
      continue;
    }

    // Methods
    const methodMatch = trimmed.match(
      /^(?:public|protected|private)\s+(?:static\s+)?(?:final\s+)?(?:[A-Za-z0-9_<>,\[\]\s?]+?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(?:throws\s+[^{]+)?\{?/
    );
    if (
      methodMatch &&
      !["if", "for", "while", "switch", "catch", "return", "new"].includes(methodMatch[1])
    ) {
      const name = methodMatch[1];
      const params = methodMatch[2];
      symbols.push({
        name,
        kind: currentClass ? "method" : "function",
        signature: `${name}(${params.slice(0, 80)})`,
        startLine: lineNum,
        endLine: findDeclarationEndLine(lines, i),
        exported: /^public\s/.test(trimmed),
        parentName: currentClass ?? undefined,
      });

      // Spring mapping annotations
      for (const ann of pendingAnnotations) {
        const mapMatch = ann.raw.match(
          /^@(Get|Post|Put|Patch|Delete|Request)Mapping(?:\(\s*(?:value\s*=\s*|path\s*=\s*)?"([^"]*)"|\(\s*\))?/
        );
        if (mapMatch) {
          const method = mapMatch[1] === "Request" ? "ALL" : mapMatch[1].toUpperCase();
          const subPath = mapMatch[2] ?? "";
          apiEndpoints.push({
            method,
            path: `${classBasePath}${subPath}` || "/",
            handler: name,
            line: ann.line,
            kind: "server_route",
          });
        }
      }
      pendingAnnotations = [];
      continue;
    }

    if (!trimmed.endsWith("{")) {
      pendingAnnotations = [];
    }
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
    parseNotes:
      "Structural Java analysis (classes, methods, imports, and Spring annotations).",
  };
}
