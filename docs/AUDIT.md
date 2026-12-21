# RepoLens 2.0 — Initial Technical Audit (2026-12-21)

Audited the pushed v1 code in this repository (server.js, src/{app,analyzer,github,zip,ai}.js,
public/{index.html,app.js,styles.css}, tests, README) before editing. Baseline: `npm test` 11/11 pass.

## Working
- Public GitHub import (tree + raw fetch), ZIP import with traversal rejection, demo fixture.
- Overview, circular architecture graph, flat explorer, keyword flows, search, deterministic Ask
  with citations + refusal, setup guide, impact blast radius, docs report, generated Markdown.
- .env values excluded; code never executed; SSRF guard on GitHub URL host; XSS escaping in UI.

## Broken / incomplete / weak
1. **Parsing is regex line-by-line** (`extractSymbols`/`extractImports`): misses arrow functions
   assigned via non-const, methods, nested/multiline constructs, dynamic import, re-exports,
   interfaces/enums; no end lines, params, parent, export status, or call graph.
2. **Resolver bug**: non-relative specifiers are tried as Python `.py` paths for every language,
   so a Java import like `com.example.User` can resolve to a `.py` file. Also no tsconfig
   paths/baseUrl, barrel re-export following, package exports, or Java package resolution.
3. **Flows are keyword+component-order guesses**, labelled inferred but not evidence-chained.
4. **Graph is circular layout** — overlaps on medium repos; zoom only rescales width/height;
   no pan, edge selection, clustering, module expand/collapse, or function/API views.
5. **Statistics unclear**: `totalFiles` = kept files; excluded mixes policy, oversized and
   limit-skipped; GitHub importer silently slices tree to MAX_FILES+200 and skips failed
   downloads, so discovered/fetched/analysed counts cannot reconcile. This explains how a
   deployed overview could show numbers inconsistent with importer caps.
6. **In-memory Map storage** — projects lost on restart; no deletion, no persistence test.
7. **Full analysis (incl. every file's content) returned on import** — large payloads.
8. **ZIP**: per-entry decompressed cap only; no total decompressed cap (ZIP bomb), duplicate,
   symlink, depth, or unsupported-type reporting.
9. **GitHub import**: sequential downloads, no timeout/retry/cancellation/commit hash,
   truncated tree only flagged, oversized files counted as fetched with empty content.
10. **Ask retrieval is keyword line scoring** — no chunking, BM25, graph context, citation
    line-range validation, or prompt-injection separation beyond a plain prompt.
11. **No auth/ownership** — project IDs are unguessable UUIDs but there is no user isolation.
    Must be labelled single-user, not public-production-ready.
12. **Explorer is a flat list**, plain-text code, no line navigation/highlight/search-in-file.
13. **Setup guide** conflates detected vs inferred (single `verified` boolean), no
    package-manager/lockfile/migration/CI detection.
14. **Tests**: 11 tests, mostly `>0`/includes assertions; no parser/resolver/security/persistence
    coverage, no known-symbol fixture, no browser test.

## Priorities (user's phase order)
1. AST/structural parser adapters + resolver + evidence-carrying dependencies.
2. API detection, call graph, reconciling statistics/coverage, safer importers.
3. Layered graph + evidence flows. 4. Explorer/search/impact/setup/docs.
5. BM25 chunked retrieval + validated citations. 6. SQLite persistence + lean APIs + security headers/rate limits.
7. Benchmark fixture with exact expected symbols, expanded tests, benchmarks, honest report.
