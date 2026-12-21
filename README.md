# 🔭 RepoLens

**Understand Any Codebase. Without Getting Lost.**

RepoLens is an AI-powered codebase understanding platform. Paste a public
GitHub repository URL, upload a ZIP, or open the built-in demo project, and
RepoLens statically analyses the real code into an interactive architecture
map, searchable engineering knowledge, and evidence-backed answers.

Built for developers joining an unfamiliar codebase: a new job, a college
project, a client's repo, or a first open-source contribution.

## Demo flow (2 minutes)

1. Open the app and click **Explore Demo Project** (a small clinic-booking app).
2. **Overview** — languages, frameworks, entry points, important files.
3. **Architecture** — graph built from real imports. Solid green edges are
   verified imports; dashed amber edges are inferred (labelled). Click a node.
4. **File Explorer** — open `backend/services/authService.js`, click
   **Explain This File**.
5. **Ask RepoLens** — ask "Where is authentication implemented?" and open the
   `file:line` citations. Ask about something that does not exist and it
   honestly says it could not verify it.
6. **Impact Analysis** — pick `backend/models/userModel.js` and generate the
   change checklist.
7. Then paste your own public GitHub repo URL and repeat.

## RepoLens 2.0 highlights

- **AST parsing** for JS/TS (TypeScript Compiler API); structural parsers
  for Python/Java with honest coverage labels. Exact symbol lines.
- **Evidence-carrying dependencies**: verified / inferred / unresolved /
  external, each with source line and resolution method. No keyword edges.
- **Reconciling statistics** + analysis coverage panel; partial analysis
  is labelled partial with reasons.
- **Layered architecture graph** (modules/files/functions/API views,
  pan/zoom/search/filter, node+edge evidence), evidence-based code flows.
- **BM25 Ask** over symbol chunks with validated `file:line` citations.
- **SQLite persistence** — projects survive restarts; delete from landing.
- **Single-user local mode**: no login/multi-tenancy yet. Do not expose
  publicly as multi-tenant. See docs/AUDIT.md, docs/ARCHITECTURE.md,
  docs/CHANGELOG.md, docs/TEST_REPORT.md.

## Run it

```bash
npm install
npm start          # http://localhost:3000
npm test           # 22 tests
npm run benchmark  # measured analysis/search timings
```

Requires Node >= 22 (built-in node:sqlite). Optional env: `GEMINI_API_KEY`
(AI answers; without it deterministic evidence mode), `GITHUB_TOKEN`
(raises GitHub rate limits), `REPOLENS_DATA_DIR`, limit overrides in
`src/config.js`. Never commit a real `.env`.

## Features

- **Import**: public GitHub URL, ZIP upload (15MB, path-traversal protected),
  or the included demo fixture analysed by the real engine.
- **Overview**: language distribution, frameworks, dependencies, entry
  points, important starting files, excluded-file report.
- **Architecture graph**: zoom, search, type filter, click-for-detail;
  verified vs inferred edges are always labelled.
- **File Explorer**: search/filter, line numbers, imports, symbols,
  Explain This File.
- **Code Flows**: detected auth/API/database/upload/payment flows, with
  inferred step ordering labelled as inferred.
- **Smart Search**: file, symbol, endpoint and full-text search with line
  numbers. No AI call needed.
- **Ask RepoLens**: retrieval over the indexed repo with clickable
  `file:line` citations; insufficient evidence is admitted, never invented.
  Optional Gemini answers when `GEMINI_API_KEY` is set — grounded in the
  same retrieved evidence.
- **Setup Guide**: generated from `package.json` / `requirements.txt` /
  `pom.xml`, `.env.example` variable *names* only, Docker detection.
  Unverifiable steps are marked "manual verification".
- **Impact Analysis**: direct imports/importers, transitive blast radius,
  related tests/endpoints, generated change checklist.
- **Documentation**: Markdown index, outdated-doc checks (documented paths
  and `npm run` scripts compared with the actual repo), downloadable
  generated Markdown.

## How it works

```
Browser (public/)                Node server (src/app.js + TypeScript parser)
  import form / dashboard  --->    POST /api/demo
                                   POST /api/import/github   (GitHub API + raw files)
                                   POST /api/import/zip      (src/zip.js, zlib)
                                          |
                                   src/analyzer.js  (static analysis engine)
                                     - language / framework / entry detection
                                     - symbol + import extraction (JS/TS/Py/Java)
                                     - dependency graph (verified vs inferred)
                                     - endpoints, flows, setup guide, impact
                                     - retrieval + citations for Ask
                                          |
                                   src/ai.js (optional Gemini, env key only)
```

**Static analysis first, AI second.** Everything deterministic — the graph,
search, setup guide, impact — comes from parsing the actual repository.
AI only rephrases retrieved evidence; it never invents the graph.

**Safety:** imported code is never executed, install scripts never run,
`.env` values are never read, ZIP path traversal is rejected, and only
`https://github.com/owner/repo` URLs are accepted (SSRF guard).

## Project structure

```
repolens/
├── server.js                  # entry point
├── src/
│   ├── app.js                 # HTTP server + API routes (Node built-ins)
│   ├── analyzer.js            # static analysis engine (the core)
│   ├── github.js              # public GitHub repo fetching + URL guard
│   ├── zip.js                 # ZIP reader with traversal protection
│   └── ai.js                  # optional Gemini layer
├── public/                    # frontend (index.html, styles.css, app.js)
├── demo/sample-repo/          # clinic-booking fixture, analysed for real
├── tests/                     # node:test unit tests
├── docs/
│   ├── DEPLOYMENT.md
│   └── INTERVIEW.md
├── .env.example
└── package.json               # no runtime dependencies
```

## Setup

Requires Node.js 18+.

```bash
git clone <your-repo-url>
cd repolens
npm start          # http://localhost:3000
npm test           # unit tests
```

No `npm install` needed — there are zero runtime dependencies.

## Environment variables

See `.env.example`. All are optional:

| Variable | Purpose |
|---|---|
| `PORT` | Server port (default 3000) |
| `GEMINI_API_KEY` | Enables Gemini answers grounded in retrieved evidence |
| `GEMINI_MODEL` | Gemini model name (default `gemini-2.0-flash`) |
| `GITHUB_TOKEN` | Raises GitHub API rate limits for public imports |

Never commit a real `.env` file or paste keys into code/chat.

## API

| Method | Route | Purpose |
|---|---|---|
| GET | `/health` | Health + whether AI is configured |
| POST | `/api/demo` | Analyse the included demo project |
| POST | `/api/import/github` | `{ "url": "https://github.com/owner/repo" }` |
| POST | `/api/import/zip` | Raw ZIP body, `x-filename` header |
| GET | `/api/projects/:id/search?q=` | Smart search |
| POST | `/api/projects/:id/ask` | `{ "question": "..." }` with citations |
| GET | `/api/projects/:id/impact?path=` | Impact analysis + checklist |
| GET | `/api/projects/:id/explain?path=` | Explain a file |
| GET | `/api/projects/:id/docs` | Documentation + outdated checks |
| GET | `/api/projects/:id/generated.md` | Download generated Markdown |

Projects are kept in memory for the MVP; restarting the server clears them.

## Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Short version: deploy this
single Node app on Render (or any Node host); optionally put a static
landing page on Vercel pointing at it. Set env vars in the host dashboard.

## Interview talk-track

See [docs/INTERVIEW.md](docs/INTERVIEW.md).

## Honest limitations

- **Public repositories only.** Private repos need GitHub OAuth (future);
  RepoLens never asks users to paste personal access tokens.
- **Limits:** 400 files analysed, 200KB per file, ZIP up to 15MB.
  Excluded/truncated files are reported in the Overview.
- **Parsing depth:** deeper symbol/import extraction for JavaScript,
  TypeScript, Python and Java; other languages get structural analysis.
  Regex-based extraction can miss dynamic imports and unusual syntax —
  uncertain relationships are labelled inferred.
- **Code Flows** step order is inferred from component types and keyword
  evidence, not a runtime trace.
- **Ask without an AI key** is a deterministic evidence summary, not a
  conversational model. With a Gemini key it is still restricted to
  retrieved evidence with citations.
- **In-memory storage:** projects do not persist across server restarts.
  Production would move analysis results to Postgres.

## Tests

```bash
npm test
```

11 unit tests (`node:test`) cover GitHub URL/SSRF validation, exclusion
rules, `.env` protection, demo analysis through the real engine, search,
impact blast radius, Ask citations + couldn't-verify fallback, flow
detection, and ZIP parsing including path-traversal rejection.

## License

MIT
