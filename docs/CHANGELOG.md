# RepoLens 2.0 — Change Log (2026-12-21)

| Area | Old behaviour | New behaviour | Files | Tested by |
|---|---|---|---|---|
| Parsing | Regex line-by-line symbols/imports | TS Compiler API AST (JS/TS); structural Python/Java adapters with coverage labels; exact start/end lines, params, parent, exports, calls | src/analyzer/parsers/*, parserRegistry.js | tests/repolens2.test.js exact-symbol test |
| Resolution | Bare specifiers tried as Python `.py` for all languages (Java bug) | Language-aware resolver: tsconfig aliases/baseUrl, barrel, package exports, Python packages, Java packages→.java only; evidence/method/status per edge | src/analyzer/resolvers/resolve.js | alias/barrel/dynamic + Java regression tests |
| Statistics | totalFiles + mixed excluded list; importer silently sliced/skipped | Ingestion report: discovered/eligible/fetched/analysed/policy/binary/vendor/skipped/failed, reconciles=true, full/partial/warnings status + coverage panel | src/analyzer/index.js, public/app.js | fixture stats test + benchmarks |
| Graph | Circular layout, overlap | Layered-by-type layout + force-ish switch, pan/wheel-zoom/fit/reset, node+edge click evidence, module/file/function/API views, visible node limit | public/app.js | API architecture test; browser click-test not available in this env (see TEST_REPORT) |
| Flows | Keyword match + type ordering | Evidence chains from endpoints/imports/calls with file/symbol/line/confidence; static-path note | src/analyzer/index.js | auth flow test |
| Ask | Keyword line scoring | BM25 over symbol chunks + dependency neighbours, citation line-range validation, prompt-injection fencing, secret masking, persisted history | src/analyzer/index.js, src/ai.js | citation exact-line + refusal tests |
| Storage | In-memory Map, lost on restart | SQLite (node:sqlite) + migrations, entity tables, deletion cleanup, saved-projects UI | src/store.js, src/app.js | restart persistence integration test |
| APIs | Full analysis incl. all contents on import | Overview without contents; file on demand; paginated files; architecture views/limit; search filters | src/app.js | lean-API assertion in persistence test |
| GitHub import | Sequential, silent slice/skip, no commit | Metadata+commit, truncated-tree fallback, concurrency 6, timeout/retry/cancel, redirect/host guard, exact not-processed reporting | src/github.js, src/config.js | mock-fetch truncated-tree check; live API rate-limited from this IP (honest note) |
| ZIP | Per-entry cap only | Total decompressed cap, duplicates, symlinks, depth, unsupported, reasons per rejected entry | src/zip.js | ZIP security tests |
| Explorer/Search | Flat list, plain text | Nested tree, filters, syntax highlighting, line navigation/highlight, search-in-file, symbol explain; search categories+filters | public/app.js | static UI check; browser test unavailable |
| Impact/Setup/Docs | Checklist strings; verified boolean | Checklist items with reasons, transitive depth, unresolved; detected/inferred/tested split; docs search; generated MD with commit+date | src/analyzer/* | impact/setup assertions |
| Security | Basic guards | CSP/headers, rate limit, request limits, single-user labelling, secret masking | src/app.js, src/ai.js | SSRF rejection live check |
