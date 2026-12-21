# RepoLens 2.0 — Test Report (2026-12-21)

## Commands actually run
- `npm install --save-exact typescript@5.9.3` — added, `ts.version` = 5.9.3.
- `npm test` — **22/22 pass, 0 fail, 0 skipped** (11 original + 11 new in
  tests/repolens2.test.js: exact AST symbols/lines, dynamic/barrel/alias
  resolution, Java→.java regression, Python routes, reconciling stats +
  parse-failure handling, call graph + citation line verification, evidence
  flows, search filters + impact reasons, ZIP duplicates/symlinks/bomb cap,
  persistence restart + deletion + lean APIs, demo regression).
- `node scripts/benchmark.js` — measured:
  demo 13 files/48ms; benchmark fixture 17 files/25 symbols/10 verified
  edges/29ms; synthetic-200 105ms/199 verified edges; synthetic-400 209ms;
  synthetic-600 → 400 analysed, status partial, reconciles; malformed mix
  → completed-with-warnings. Search ≤2ms in all runs.
- Live server (`/health`, landing, SSRF rejection) — pass.
- GitHub importer with mock fetch — truncated-tree fallback, commit hash,
  oversized reporting verified.

## Evidence spot-checks
- Parser: `authenticateUser` function lines 3–7, `refreshSession` arrow
  line 8, nested `inner` line 9, `AuthService` class line 12 in fixture.
- Graph edge: `src/routes/authRoutes.ts:2` import `@lib/authService`
  resolves via tsconfig alias to `src/services/authService.ts` (verified).
- Citation: Ask "Where is authenticateUser defined?" → first citation
  `src/services/authService.ts:3–7`, and line 3 of the fixture indeed
  declares `authenticateUser` (asserted in tests).
- Persistence: demo imported, server closed, new server on same data dir
  reopened project, Ask history saved, DELETE then 404 (integration test).

## Not tested / limitations (exact reasons)
- Live GitHub import of real repos: GitHub API returned rate-limit (403)
  from this environment's shared IP without a token. Importer logic is
  mock-tested; retry with `GITHUB_TOKEN` set or after limit resets.
- Browser click-through (Playwright): no browser automation available to
  this agent. UI verified by syntax check, served HTML checks, and API
  integration tests. Graph pan/zoom/click handlers are implemented but
  not browser-verified.
- Gemini live answers: no API key in environment. Deterministic BM25 mode
  is fully tested; Gemini path falls back honestly on any failure.
- Python/Java parsing is structural, not full AST (labelled in UI/coverage).
- No auth/multi-tenancy: single-user local mode only.
- Incremental re-analysis by commit: not implemented; full re-import is
  the supported path (revisions are never mixed within a project).
- Production build: no bundler; `node --check` on server/frontend passed
  and the server was executed live. That is the build verification here.
