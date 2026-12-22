import type { ParsedSymbol } from "../../types";
import type { ParseResult } from "./tsParser";

/**
 * Parses Prisma schemas, SQL DDL, .env templates, and provides basic structural
 * symbol extraction for additional languages (Go, Rust, Ruby, PHP, etc.).
 */
export function parseGenericFile(
  filePath: string,
  language: string,
  content: string
): ParseResult {
  const symbols: ParsedSymbol[] = [];
  const envVars = new Set<string>();
  const dbModels = new Set<string>();
  const externalServices = new Set<string>();
  const lines = content.split(/\r?\n/);

  if (language === "Prisma") {
    let modelStart = -1;
    let modelName = "";
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      const m = trimmed.match(/^model\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/);
      if (m) {
        modelStart = i + 1;
        modelName = m[1];
        dbModels.add(modelName);
      } else if (trimmed === "}" && modelStart !== -1) {
        symbols.push({
          name: modelName,
          kind: "model",
          signature: `model ${modelName}`,
          startLine: modelStart,
          endLine: i + 1,
          exported: true,
        });
        modelStart = -1;
        modelName = "";
      }

      const providerMatch = trimmed.match(/^provider\s*=\s*"([^"]+)"/);
      if (providerMatch) {
        const prov = providerMatch[1].toLowerCase();
        if (prov === "postgresql") externalServices.add("PostgreSQL");
        else if (prov === "mysql") externalServices.add("MySQL");
        else if (prov === "sqlite") externalServices.add("SQLite");
        else if (prov === "mongodb") externalServices.add("MongoDB");
      }
    }
    return {
      imports: [],
      exports: Array.from(dbModels),
      symbols,
      apiEndpoints: [],
      envVars: Array.from(content.matchAll(/env\("([A-Z][A-Z0-9_]*)"\)/g)).map((m) => m[1]),
      dbModels: Array.from(dbModels),
      externalServices: Array.from(externalServices),
      analysisStatus: "parsed",
    };
  }

  if (language === "Environment") {
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const m = trimmed.match(/^(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=/);
      if (m) envVars.add(m[1]);
    }
    return {
      imports: [],
      exports: [],
      symbols: [],
      apiEndpoints: [],
      envVars: Array.from(envVars),
      dbModels: [],
      externalServices: [],
      analysisStatus: "parsed",
    };
  }

  if (language === "SQL") {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?([A-Za-z_][A-Za-z0-9_.]*)["`]?/i);
      if (m) {
        dbModels.add(m[1]);
        symbols.push({
          name: m[1],
          kind: "model",
          signature: `TABLE ${m[1]}`,
          startLine: i + 1,
          endLine: i + 1,
          exported: true,
        });
      }
    }
    return {
      imports: [],
      exports: Array.from(dbModels),
      symbols,
      apiEndpoints: [],
      envVars: [],
      dbModels: Array.from(dbModels),
      externalServices: [],
      analysisStatus: "basic",
      parseNotes: "Basic SQL table extraction.",
    };
  }

  if (language === "Go") {
    for (let i = 0; i < lines.length; i++) {
      const fn = lines[i].match(/^func\s+(?:\([^)]*\)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (fn) {
        symbols.push({
          name: fn[1],
          kind: "function",
          signature: lines[i].trim().replace(/\s*\{$/, ""),
          startLine: i + 1,
          endLine: i + 1,
          exported: /^[A-Z]/.test(fn[1]),
        });
      }
      const st = lines[i].match(/^type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(struct|interface)/);
      if (st) {
        symbols.push({
          name: st[1],
          kind: st[2] === "interface" ? "interface" : "class",
          signature: `type ${st[1]} ${st[2]}`,
          startLine: i + 1,
          endLine: i + 1,
          exported: /^[A-Z]/.test(st[1]),
        });
      }
    }
    return {
      imports: [],
      exports: symbols.filter((s) => s.exported).map((s) => s.name),
      symbols,
      apiEndpoints: [],
      envVars: [],
      dbModels: [],
      externalServices: [],
      analysisStatus: "basic",
      parseNotes: "Basic regex structural extraction (full Go AST not bundled in MVP).",
    };
  }

  if (language === "Rust") {
    for (let i = 0; i < lines.length; i++) {
      const fn = lines[i].match(/^\s*(pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (fn) {
        symbols.push({
          name: fn[2],
          kind: "function",
          signature: lines[i].trim().replace(/\s*\{$/, ""),
          startLine: i + 1,
          endLine: i + 1,
          exported: !!fn[1],
        });
      }
      const st = lines[i].match(/^\s*(pub\s+)?(struct|enum|trait)\s+([A-Za-z_][A-Za-z0-9_]*)/);
      if (st) {
        symbols.push({
          name: st[3],
          kind: st[2] === "enum" ? "enum" : st[2] === "trait" ? "interface" : "class",
          signature: `${st[2]} ${st[3]}`,
          startLine: i + 1,
          endLine: i + 1,
          exported: !!st[1],
        });
      }
    }
    return {
      imports: [],
      exports: symbols.filter((s) => s.exported).map((s) => s.name),
      symbols,
      apiEndpoints: [],
      envVars: [],
      dbModels: [],
      externalServices: [],
      analysisStatus: "basic",
      parseNotes: "Basic regex structural extraction (full Rust AST not bundled in MVP).",
    };
  }

  if (language === "YAML" && /docker-compose/i.test(filePath)) {
    if (/postgres/i.test(content)) externalServices.add("PostgreSQL");
    if (/redis/i.test(content)) externalServices.add("Redis");
    if (/mongo/i.test(content)) externalServices.add("MongoDB");
    if (/mysql/i.test(content)) externalServices.add("MySQL");
    if (/elasticsearch/i.test(content)) externalServices.add("Elasticsearch");
    if (/rabbitmq/i.test(content)) externalServices.add("RabbitMQ");
  }

  return {
    imports: [],
    exports: [],
    symbols: [],
    apiEndpoints: [],
    envVars: [],
    dbModels: [],
    externalServices: Array.from(externalServices),
    analysisStatus: "basic",
    parseNotes:
      ["JSON", "YAML", "TOML", "Markdown", "Config", "Text", "CSS", "HTML", "Dockerfile"].includes(
        language
      )
        ? undefined
        : `Deeper AST analysis is not yet supported for ${language}; metadata and text search remain available.`,
  };
}
