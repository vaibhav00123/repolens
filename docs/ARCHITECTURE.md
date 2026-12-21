# RepoLens 2.0 — Architecture

## Pipeline
Import (GitHub/ZIP/demo) → ingestion accounting → parse (adapters) →
resolve imports → dependency + call graph → endpoint detection →
flows → BM25 chunk index → SQLite persistence → lean APIs → dashboard.

## Parser adapters (`src/analyzer/`)
- `parserRegistry.js` — common interface `parseFile(path, source, ctx)`,
  never throws; per-file parse status/warnings/coverage.
- `parsers/javascript.js` — TypeScript Compiler API AST for JS/TS/JSX/TSX:
  functions (decl/expr/arrow/async/nested), classes/methods/constructors/
  heritage, interfaces/types/enums, all import kinds incl. dynamic/require/
  re-export, calls, Express-style routes, fetch references. Exact lines.
- `parsers/python.js` — indentation-aware structural parser (labelled as
  such, not full CPython AST): def/class/methods/decorators/imports/routes.
- `parsers/java.js` — brace-aware structural parser (labelled): package,
  imports, types, methods, Spring annotations. Java imports resolve to
  `.java` paths only (regression-tested against the old `.py` bug).
- `resolvers/resolve.js` — relative/extension/index/barrel/tsconfig
  paths+baseUrl/package exports, Python packages, Java packages;
  internal/external/builtin/unresolved; evidence + method + status per edge.
- `extractors/project.js` — component types, frameworks, setup guide
  (detected/inferred/tested separated; tested is always empty because
  imported scripts are never executed).
- `index.js` — ingestion statistics that reconcile, dependency/call graph,
  endpoint inventory (Express/Fastify/Hono/Nest/Next/Flask/FastAPI/Django/
  Spring), evidence flows, search, impact, BM25 chunk retrieval with
  citation validation, docs report, generated Markdown.

## Storage (`src/store.js`)
SQLite via Node's built-in `node:sqlite` (no native build). Tables:
projects, repository_files, symbols, dependencies, conversations,
messages, analysis_runs, schema_migrations. Analysis JSON is stored on the
project row for fast reopen; entity tables are populated for querying.
Swap this module for Postgres later without touching callers.
Data directory: `REPOLENS_DATA_DIR` or `./data` (gitignored).

## APIs (lean)
`GET /health`, `GET /api/projects`, `POST /api/demo`,
`POST /api/import/github`, `POST /api/import/zip`,
`GET /api/projects/:id/overview` (no file contents),
`GET .../files?page&perPage`, `GET .../file?path=` (on demand),
`GET .../architecture?view=modules|files|functions|api&limit=`,
`GET .../search?q&language&extension&directory&symbolType`,
`POST .../ask` (conversation history persisted),
`GET .../impact?path=`, `GET .../explain?path=&symbol=`,
`GET .../docs?q=`, `GET .../generated.md`, `DELETE /api/projects/:id`.

## Security posture
Single-user local mode — **no auth/ownership/multi-tenancy yet**; do not
expose publicly as multi-tenant. Present: SSRF host allowlist + redirect
checks, ZIP bomb/traversal/symlink/duplicate controls, .env values never
read, secrets masked before AI context, repo content treated as untrusted
data (prompt-injection fencing), XSS escaping, CSP/security headers,
rate limiting, request limits, code never executed.
