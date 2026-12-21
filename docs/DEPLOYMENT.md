# RepoLens — Deployment

RepoLens is a single zero-dependency Node.js app (frontend + API in one
process), so deployment is deliberately simple.

## Option A: Render (recommended, one service)

1. Push this repo to GitHub.
2. On Render: **New → Web Service**, connect the repo.
3. Settings:
   - Runtime: Node
   - Build command: *(leave empty — no dependencies to install)*
   - Start command: `npm start`
4. Environment variables (Render dashboard → Environment):
   - `GEMINI_API_KEY` — optional, enables Gemini answers
   - `GITHUB_TOKEN` — optional, raises GitHub API rate limits
   - `PORT` is provided by Render automatically; the app reads it.
5. Deploy. Open the Render URL and click **Explore Demo Project** to verify,
   then import a public GitHub repo.

## Option B: Vercel (frontend) + Render (backend)

If you want the landing page on Vercel's CDN:

1. Deploy the full app on Render as above (the API must live somewhere
   that runs a long-lived Node process and accepts ZIP uploads).
2. Deploy a static copy of `public/` on Vercel and point its API calls at
   the Render URL. This requires adding CORS headers in `src/app.js` and
   an API base URL in `public/app.js` — not enabled by default, because
   the single-service setup is simpler to explain and maintain.

## Production next steps (not in MVP)

- Persist projects/analysis in Postgres instead of memory.
- GitHub OAuth for private repositories (never accept pasted tokens).
- Queue large analyses as background jobs with progress streaming.
- Cache analyses by repo + commit SHA; incremental re-analysis.
- Rate-limit import endpoints per IP.
