# RepoLens

> **Understand Any Codebase. Without Getting Lost.**
>
> Turn unfamiliar repositories into interactive architecture maps, understandable documentation, and searchable engineering knowledge.

RepoLens is a full-stack codebase understanding platform built with **Next.js (App Router)**, **TypeScript**, **Tailwind CSS**, **Prisma + PostgreSQL (Neon)**, **React Flow**, **Mermaid**, and **Highlight.js**. It performs deterministic static code analysis first—never executing imported repository code—and layers optional, provider-independent AI synthesis strictly grounded in verified repository evidence.

---

## Key Features

- **Landing Page & Dual Import Flow**
  - Import any public **GitHub repository URL** (with strict HTTPS/SSRF validation, rate-limit handling, private-repo messaging, and redirect host allowlisting).
  - Upload a local **`.zip` repository archive** (with drag-and-drop, size/entry limits, CRC32 check, zip-bomb defense, and path-traversal blocking including `unsafeOriginalName` detection).
  - **Built-in Demo Project (`TaskPulse`)** analyzed directly from disk by the real RepoLens engine (no fake hardcoded dashboard data).
- **Project Overview**
  - Repository metadata, language distribution by indexed lines, detected frameworks and external integrations, plain-English summary grounded in repo evidence, clickable entry points, dependencies table, config/test/doc inventories, and an expandable excluded-files transparency log.
- **Interactive Architecture Map (`@xyflow/react`)**
  - Deterministic layered graph built strictly from resolved imports, Express/Next.js/FastAPI/Spring routes, client API calls (`fetch`/`axios`), Prisma DB models, and external services—never fabricating edges from folder co-location.
  - Supports zoom/pan, fit-to-screen, search, category filters, external service toggle, upstream/downstream BFS highlighting, minimap, legend, and click-to-inspect side panel linking straight to File Explorer and Impact Analysis.
- **File Explorer & Syntax Viewer**
  - Expandable/collapsible folder tree with search, extension filter, and important-file indicators.
  - Line-numbered `highlight.js` code viewer with click / Shift+Click line-range selection, copy path, copy snippet, jump-to-line deep linking, symbols/imports/dependents inspector, and **"Explain This File"** / line-range explanation.
- **Code Flows**
  - Automatically traces verified/inferred multi-file flows (Login, Registration, Frontend→Backend API, File Upload, Payment Webhook, Database Interaction) when detected in the repo.
  - Interactive clickable step list (opens exact file & line) + theme-aware **Mermaid** flowchart diagram.
- **Smart Code Search (`⌘K` / `Ctrl+K`)**
  - Instant deterministic search across files, paths, symbols, API endpoints, imports, and code lines with scope, language, folder, extension, and symbol-type filters. No AI call required.
- **Ask RepoLens (Repository-Aware Q&A)**
  - Project-isolated lexical retrieval over indexed code chunks with conversation history, suggested questions, copy answers, and verified clickable source citations.
  - Refuses to fabricate answers when evidence is missing (`"I couldn't verify this from the available repository content."`).
  - Clearly distinguishes **Deterministic Static Retrieval** mode (when no AI key is configured) from LLM-synthesized responses.
- **Project Setup Guide**
  - Extracts runtimes, package managers, npm/pip/Maven scripts, Docker services, database migration steps, and **environment variable names only** (never exposing real secret values). Marks uncertain steps for manual verification.
- **Impact Analysis**
  - Reverse-dependency BFS showing direct imports, direct dependents, indirect dependents (inferred), associated tests, related API endpoints, interactive dependency graph, and an exportable **Change Inspection Checklist** (Markdown).
- **Documentation & Knowledge**
  - Indexes and searches repository Markdown docs safely (`react-markdown` without raw HTML injection).
  - Flags **potentially outdated references** by comparing documented backtick file paths and `npm run <script>` commands against the actual repository index.
  - Generates downloadable Markdown technical overview snapshots labeled with source revision.

---

## Project Directory Structure

```text
├── fixtures/
│   └── taskpulse/                 # Real full-stack demo repository (React + Express + Prisma)
├── prisma/
│   ├── schema.prisma              # PostgreSQL schema (Project, AnalysisRun, RepositoryFile, Symbol, Dependency, CodeChunk, CodeFlow, Conversation, Message, GeneratedDoc)
│   └── seed.ts                    # Runs the real RepoLens analyzer against fixtures/taskpulse
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── ai/status/         # Server AI provider configuration status (never leaks keys)
│   │   │   └── projects/          # CRUD, demo, github/zip import, status, reanalyze, architecture, files, explain, flows, search, impact, docs, conversations, ask
│   │   ├── projects/[id]/         # Dynamic project dashboard route
│   │   ├── globals.css            # Theme tokens (dark/light), highlight.js & React Flow styles
│   │   ├── layout.tsx             # Root layout with ThemeProvider
│   │   └── page.tsx               # Landing page (server component)
│   ├── components/
│   │   ├── dashboard/             # DashboardShell + 9 section views
│   │   ├── BrandLogo.tsx
│   │   ├── ErrorBanner.tsx
│   │   ├── ImportSection.tsx
│   │   ├── LandingClient.tsx
│   │   ├── LandingGraphPreview.tsx
│   │   ├── MarkdownRenderer.tsx
│   │   ├── MermaidDiagram.tsx
│   │   └── ThemeProvider.tsx
│   └── lib/
│       ├── ai/provider.ts         # Provider-independent AI client (OpenAI, Anthropic, Gemini, OpenAI-compatible)
│       ├── analysis/
│       │   ├── parsers/           # tsParser (real TS AST), pythonParser, javaParser, genericParser
│       │   ├── architectureBuilder.ts
│       │   ├── demoLoader.ts
│       │   ├── dependencyResolver.ts
│       │   ├── exclusions.ts
│       │   ├── flowTracer.ts
│       │   ├── frameworkDetector.ts
│       │   ├── pipeline.ts        # 8-stage deterministic orchestrator
│       │   └── setupAndDocs.ts
│       ├── ingestion/
│       │   ├── githubFetcher.ts   # SSRF-guarded GitHub REST + zipball downloader
│       │   └── zipExtractor.ts    # Hardened ZIP extractor (traversal + zip-bomb defense)
│       ├── apiHelpers.ts
│       ├── db.ts
│       ├── impact.ts
│       ├── retrieval.ts
│       ├── security.ts
│       ├── types.ts
│       └── utils.ts
├── tests/
│   ├── analysis.test.ts           # Unit tests: exclusions, TS/Python/Java parsers, API matching, outdated docs
│   ├── integration.test.ts        # End-to-end tests: database pipeline, isolation, redaction, impact, citations
│   └── security.test.ts           # Unit tests: URL/SSRF validation, zip-slip blocking, secret redaction
├── .env.example                   # Environment variable template (names only)
├── next.config.ts
├── package.json
└── vitest.config.ts
```

---

## Local Installation & Startup

### Prerequisites

- **Node.js** `>= 20`
- **npm** `>= 10`

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

```bash
cp .env.example .env
```

RepoLens uses PostgreSQL (the Prisma provider cannot be switched by env var, so local development uses Postgres too — the easiest route is a free [Neon](https://neon.tech) project, ideally a separate dev branch so local experiments never touch production data). The default `.env` requires:

```env
DATABASE_URL="postgresql://user:password@ep-xxxx-pooler.region.aws.neon.tech/repolens?sslmode=require"
DIRECT_URL="postgresql://user:password@ep-xxxx.region.aws.neon.tech/repolens?sslmode=require"
```

`DATABASE_URL` is the pooled connection (host contains `-pooler`); `DIRECT_URL` is the same database without `-pooler`, used by Prisma for schema changes. See `.env.example` for the full template and `docs/DEPLOYMENT.md` for the Vercel + Neon production walkthrough.

### 3. Initialize Database & Seed Demo Project

```bash
npm run db:generate
npm run db:push
npm run db:seed
```

*(Shortcut: `npm run setup` runs all three commands.)*

### 4. Start Development Server

```bash
npm run dev
```

Open `http://localhost:3000`.

### 5. Production Build & Start

```bash
npm run build
npm run start
```

---

## Database Schema & Migrations

RepoLens uses **Prisma ORM** with **PostgreSQL** (`prisma/schema.prisma`), hosted on Neon in production. The schema uses only portable scalar types (`String`, `Int`, `Boolean`, `DateTime`), so no model changes were needed for the move from SQLite.

- Apply schema locally: `npm run db:push`
- Create/apply tracked migrations: `npm run db:migrate`
- Regenerate Prisma client after schema changes: `npm run db:generate`

For a fresh database (local dev branch or production), create the tables once with `npx prisma db push` using `DIRECT_URL`. There are no tracked migration files yet; when schema changes need to roll out to an existing production database, switch to `prisma migrate dev` / `prisma migrate deploy`. Full production steps: `docs/DEPLOYMENT.md`.

---

## AI Provider Configuration (Optional)

RepoLens works without any AI API key: repository ingestion, static AST parsing, Overview, Architecture Map, File Explorer, Code Flows, Smart Search, Impact Analysis, Setup Guide, and Documentation checks all run deterministically.

To enable natural-language synthesis in **Ask RepoLens** and **Explain This File**, configure one provider in `.env` (server-side only—never exposed to browser clients):

- **OpenAI:** `OPENAI_API_KEY` (optional `OPENAI_MODEL`, `OPENAI_BASE_URL`)
- **Anthropic:** `ANTHROPIC_API_KEY` (optional `ANTHROPIC_MODEL`)
- **Google Gemini:** `GEMINI_API_KEY` (optional `GEMINI_MODEL`)
- **OpenAI-Compatible (Ollama, Groq, OpenRouter, Together, vLLM):** set `AI_PROVIDER="compatible"`, `AI_BASE_URL`, `AI_API_KEY`, and `AI_MODEL`
- **Higher GitHub Rate Limit (optional):** `GITHUB_TOKEN` (increases public REST quota from 60 to 5,000 req/hr)

---

## Supported Languages & Limitations

| Language / Format | Depth | Notes |
| --- | --- | --- |
| TypeScript / JavaScript / JSX / TSX | **Deep AST** | Uses TypeScript Compiler API (`ts.createSourceFile`). Extracts imports, dynamic imports, CommonJS `require`, exports, functions, classes, methods, components, hooks, interfaces, types, enums, JSDoc, Express/Next.js routes, `fetch`/`axios` calls, Prisma models, and env vars. |
| Python | **Structural** | Indentation-aware parser for imports, classes, functions/methods, docstrings, FastAPI/Flask route decorators, SQLAlchemy/Django model hints, and `os.getenv`/`os.environ`. |
| Java | **Structural** | Extracts imports, classes/interfaces/enums/records, methods, Spring annotations (`@RestController`, `@RequestMapping`, `@GetMapping`/`@PostMapping`, `@Entity`), and `System.getenv`. |
| Prisma / SQL / `.env*` / YAML / JSON | **Structured** | Schema models, DB providers, SQL tables, env variable names (values redacted for real `.env`), package manifests, and Docker Compose services. |
| Go / Rust | **Basic** | Regex extraction for top-level functions and structs/traits/enums. |
| Other text languages | **Metadata & Search** | Full text search and file viewing remain available; deeper AST parsing is flagged as unavailable. |

### Known Limitations

- **Private GitHub repositories:** GitHub OAuth is used for sign-in and project ownership, not as a repository-content token. Private sources remain ZIP-upload-only unless a separate repository-access permission flow is added.
- **Static analysis boundary:** Dynamic dispatch, runtime reflection, string-computed imports, and external consumers cannot be resolved statically. Uncertain links are marked `inferred`.
- **Per-user workspaces:** GitHub sign-in is required. New projects are owned by the signed-in user; project pages and project APIs enforce that ownership. Existing unowned development projects can be adopted only through the explicit initial-owner setting.
- **Ingestion caps (configurable via env):** GitHub import archive max 100 MB (`REPOLENS_MAX_GITHUB_ARCHIVE_MB`), ZIP upload max 25 MB (`REPOLENS_MAX_ZIP_MB`; on Vercel the platform caps request bodies at 4.5 MB, so use GitHub import for larger repos), 1000 indexed source files, 300 KB per file, 80 MB retained uncompressed source total. Binary/media/lockfiles are skipped before decompression and do not count toward the total.

---

## Security Controls

- **Zero code execution:** Imported code and package scripts are never executed.
- **SSRF protection:** Strict `https://github.com/<owner>/<repo>` validation; redirect host allowlist (`api.github.com`, `github.com`, `codeload.github.com`, `raw.githubusercontent.com`); embedded credentials rejected.
- **ZIP extraction safety:** CRC32 verification, entry-count and uncompressed byte limits, path-traversal blocking using raw `unsafeOriginalName` entries.
- **Secret redaction:** Real `.env*` files retain variable names only (`[REDACTED]`); key/cert files omit raw contents; common API key/token patterns are masked before storage.
- **GitHub authentication:** Sign-in is required. Every project has an owning user, and project pages/APIs verify ownership before returning data.
- **Project isolation:** All database queries, retrieval chunks, conversations, and citations are scoped to both the authenticated owner and `projectId`.
- **Safe rendering:** Markdown uses `react-markdown` with `remark-gfm` and no raw HTML rendering; Mermaid uses `securityLevel: "strict"`.

---

## Testing

```bash
npm run typecheck   # TypeScript strict check
npm run lint        # ESLint
npm test            # Vitest suites (runs prisma generate first via pretest)
npm run build       # Production Next.js build
```

Integration tests write real rows, so they run only when `TEST_DATABASE_URL`
points at a throwaway database (for example a Neon dev branch with the schema
pushed via `npx prisma db push`). Without it they are skipped — they never
write to `DATABASE_URL`, which on a deployed setup is production.

---

## Authentication and AI setup

### GitHub sign-in
1. Create a GitHub OAuth App in GitHub Developer Settings.
2. Set the local callback URL to `http://localhost:3000/api/auth/callback/github`. Use your deployed app's HTTPS URL for production.
3. Copy its Client ID and Client Secret into `.env` as `AUTH_GITHUB_ID` and `AUTH_GITHUB_SECRET`.
4. Generate an Auth.js secret with `npx auth secret` (or `openssl rand -base64 32`) and set it as `AUTH_SECRET`.
5. Run `npx prisma db push && npx prisma generate`, then restart the server.

Existing local projects created before GitHub sign-in have no owner. To preserve them on a trusted single-user development database, set `AUTH_INITIAL_OWNER_GITHUB_LOGIN` to that exact GitHub login before the first sign-in. The first matching login adopts only unowned, non-demo projects. Leave this variable unset on a fresh multi-user deployment.

### Gemini API
1. Create/copy a Gemini API key from [Google AI Studio](https://aistudio.google.com/app/apikey).
2. Put it in the server-side `.env` as `GEMINI_API_KEY`; set `AI_PROVIDER=gemini` and optionally `GEMINI_MODEL=gemini-3.5-flash-lite`.
3. Never use a `NEXT_PUBLIC_` prefix for the key, commit `.env`, or paste the key into chat or GitHub.
4. Restart `npm run dev`. The dashboard should show `gemini` instead of `Static Mode` when the key is present. This status confirms configuration is present; a real Ask request confirms the provider accepts the key.

### Environment template
Copy `.env.example` to `.env` and fill in private values. Keep `.env` local and untracked.


## Deployment

Production runs on **Vercel + Neon PostgreSQL**. The step-by-step walkthrough — Neon project, Vercel import, every environment variable, the production GitHub OAuth callback, and the one-time `prisma db push` — is in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

Note: integration tests write real rows and run only against `TEST_DATABASE_URL` (a Neon **dev branch**, never production); without it they are skipped.
