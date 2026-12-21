# TaskPulse

TaskPulse is a full-stack team project and task management web application built with React, TypeScript, Express, and Prisma (PostgreSQL).

## Architecture

- `frontend/` — React + Vite single-page application
- `backend/` — Express REST API with JWT authentication and Prisma ORM
- `backend/prisma/schema.prisma` — Relational database models

## Quick Start

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy environment template:
   ```bash
   cp .env.example .env
   ```
3. Run database migrations:
   ```bash
   npm run db:migrate
   ```
4. Start both servers:
   ```bash
   npm run dev
   ```
5. Run tests:
   ```bash
   npm run test
   ```

## Legacy Notes

> Note: Check `backend/src/legacy/sessionStore.ts` if customizing cookies, and run `npm run legacy:sync` before deploying legacy workers.

## Key API Endpoints

- `POST /api/auth/register` — Create a new user account
- `POST /api/auth/login` — Authenticate and receive a JWT token
- `GET /api/auth/me` — Get the current authenticated user
- `GET /api/tasks` — List tasks for the active workspace
- `POST /api/tasks` — Create a new task
- `PATCH /api/tasks/:id` — Update task status or assignee
- `POST /api/uploads` — Upload a task attachment
- `POST /api/webhooks/stripe` — Handle Stripe billing events
