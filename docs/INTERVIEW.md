# RepoLens — Interview Talk-Track

## The problem (30 seconds)

"Developers spend most of their time understanding existing code, not
writing new code. Join a company or a college project and you get 200
files with no map: where does it start, which file does auth, what breaks
if I change this model? RepoLens turns an unfamiliar repo into an
interactive architecture map, searchable knowledge, and answers with
evidence."

## Architecture in one breath

"Static analysis first, AI second. A Node server with zero dependencies
imports a public GitHub repo or ZIP, parses files for languages, symbols,
imports and endpoints, builds a dependency graph, and serves a dashboard.
AI is optional and only rephrases retrieved evidence with file:line
citations — it never invents the graph."

## Hard problems I solved

1. **Verified vs inferred relationships.** Import edges are verified.
   A frontend `fetch('/api/login')` matched to a server route is inferred,
   and the UI labels it dashed/amber. Never connect files just because
   they share a folder.
2. **Hallucination control in Ask.** Retrieval first: keyword scoring with
   light stemming over indexed lines. No evidence → the exact answer
   "I couldn't verify this from the available repository content."
   Every claim carries a citation you can click.
3. **Security with untrusted repos.** Code is never executed, install
   scripts never run, `.env` values are never read (only variable names
   from `.env.example`), ZIP entries with `../` are rejected, and GitHub
   URLs are validated to `https://github.com/owner/repo` only (SSRF guard).
4. **ZIP without dependencies.** I wrote a small ZIP reader on Node's
   `zlib` (central directory parsing, stored + deflate), with size/entry
   caps and wrapper-folder stripping for GitHub downloads.
5. **Honest limits.** 400 files / 200KB per file / 15MB ZIP, public repos
   only, excluded files reported instead of silently dropped.

## Trade-offs to mention before they ask

- Regex-based extraction instead of a full AST (Tree-sitter): simpler and
  dependency-free, but dynamic imports and exotic syntax can be missed.
  Next step: Tree-sitter for JS/TS/Python/Java.
- In-memory project storage: fine for MVP/demo, Postgres for production.
- Code Flow ordering is inferred from component types, not a runtime trace.

## If they ask "what would you build next?"

GitHub OAuth for private repos, Postgres persistence with commit-SHA
caching, Tree-sitter parsing, embeddings-based retrieval for Ask, and
background analysis jobs for large monorepos.
