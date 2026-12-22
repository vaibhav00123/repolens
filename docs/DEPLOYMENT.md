# Deploying RepoLens — Vercel + Neon

RepoLens runs in production on **Vercel** (the Next.js app) with **Neon PostgreSQL**
(the database). Both have free tiers that are enough to start.

The Prisma datasource provider is fixed to `postgresql` in `prisma/schema.prisma`
(Prisma cannot switch providers from an env var), so local development uses
Postgres too — use a separate Neon **dev branch** locally so experiments and
tests never touch production data.

## 1. Create the Neon database

1. Sign up at [neon.tech](https://neon.tech) (GitHub login works).
2. Create a project, e.g. `repolens`. Pick a region close to your users.
3. On the project dashboard, copy **two** connection strings:
   - **Pooled** — host contains `-pooler` → this is `DATABASE_URL`.
   - **Direct** — same string without `-pooler` → this is `DIRECT_URL`.
     (In the Neon console, toggle "Pooled connection" off to see the direct one.)
4. Optional but recommended: create a second branch in the same project
   (Branches → New branch, e.g. `dev`) and use its connection strings in your
   local `.env`. Integration tests write to `DATABASE_URL`, so tests must never
   point at the production branch.

## 2. Create the tables (one time)

From your own machine, with the **production** strings in a temporary env
(do not commit them anywhere):

```bash
DATABASE_URL="<pooled string>" DIRECT_URL="<direct string>" npx prisma db push
```

`db push` uses `DIRECT_URL` and creates all tables. There are no tracked
migration files yet; when the schema later changes against a live database,
switch to `prisma migrate dev` locally and `prisma migrate deploy` in
production instead of `db push`.

## 3. Import the repo into Vercel

1. Sign up at [vercel.com](https://vercel.com) with GitHub.
2. **Add New → Project**, import `vaibhav00123/repolens`.
3. Framework preset: Next.js (auto-detected). Root directory: `./`.
   Build command: leave default — `package.json` already runs
   `prisma generate && next build`, so the Prisma client is generated on Vercel.
4. Before the first deploy, add the environment variables below
   (Project → Settings → Environment Variables, scope: Production).

## 4. Environment variables on Vercel

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon **pooled** connection string (`-pooler` host) |
| `DIRECT_URL` | Neon **direct** connection string (no `-pooler`) |
| `AUTH_SECRET` | Random secret — generate with `openssl rand -base64 32` |
| `AUTH_TRUST_HOST` | `true` |
| `AUTH_GITHUB_ID` | Client ID of the production GitHub OAuth App (step 5) |
| `AUTH_GITHUB_SECRET` | Client Secret of that OAuth App |
| `AUTH_INITIAL_OWNER_GITHUB_LOGIN` | Leave **unset** on a fresh multi-user deployment (it only adopts pre-login projects on a trusted single-user dev database) |
| `AI_PROVIDER` | `gemini` |
| `GEMINI_API_KEY` | Your Gemini key from Google AI Studio (server-side only) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |

Notes:

- Never prefix secrets with `NEXT_PUBLIC_` and never commit real values —
  they live only in Vercel's settings and your local `.env`.
- The Gemini key on the public site is yours: visitors' Ask/Explain requests
  spend your key's quota. The free tier has limits; watch usage in Google AI
  Studio if the site gets popular.

## 5. GitHub OAuth App for production

GitHub OAuth Apps allow exactly **one** callback URL, so production needs its
own OAuth App (separate from the localhost one):

1. GitHub → Settings → Developer settings → OAuth Apps → **New OAuth App**.
2. Application name: `RepoLens` (or similar).
3. Homepage URL: your Vercel URL, e.g. `https://repolens.vercel.app`.
4. Authorization callback URL:
   `https://repolens.vercel.app/api/auth/callback/github`
   (replace with your real production domain).
5. Register, generate a client secret, and put the Client ID / Secret into
   Vercel as `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET`.

If you later add a custom domain, update the callback URL to the new domain
and redeploy.

## 6. Deploy and verify

1. Deploy from Vercel (or push to `main` — Vercel redeploys automatically).
2. Open the production URL and check:
   - Landing page loads.
   - **Sign in with GitHub** completes and returns to the dashboard.
   - Import a small public repo (or open the demo) and confirm analysis finishes.
   - Ask RepoLens shows `gemini`, not Static Mode, and answers with citations.
   - Sign out and confirm project pages require login.
3. If login fails with a callback error, the OAuth App callback URL almost
   certainly doesn't match the deployed domain exactly — fix step 5 and redeploy.
   If pages 500, check Vercel → Project → Logs; a missing env var or tables not
   created (step 2) are the usual causes.

## Local development after this change

```bash
cp .env.example .env   # fill in your Neon *dev branch* strings + auth/AI keys
npm install
npx prisma db push     # creates tables on the dev branch
npm run dev
```

Your old local SQLite file (`dev.db`) is no longer used; projects stored only
there do not migrate automatically. Re-import anything you still need.
