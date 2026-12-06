# FINCREST

FINCREST is a full-stack personal finance management platform for accounts, transactions, budgets, savings goals, recurring payments, reports, debts, notifications, and profile settings, including profile photo uploads.

## Stack

- React, TypeScript, Vite, Tailwind CSS, React Router, TanStack Query, Recharts, Framer Motion
- Node.js, Express, TypeScript, Prisma ORM, PostgreSQL
- Vitest, Supertest
- Docker Compose, Vercel/Render/Railway deployment targets

## Prerequisites

- Node.js 22+
- npm 10+
- PostgreSQL 16+ or Docker Desktop

## Local setup

```powershell
npm install
Copy-Item server/.env.example server/.env
docker compose up -d db
npm run db:migrate -w server
npm run db:seed -w server
npm run dev
```

Set `DATABASE_URL` and `DATABASE_URL_UNPOOLED` in `server/.env`. Use the pooled Neon URL for application traffic and the direct/unpooled URL for Prisma migrations. For Neon CLI development, pull Postgres variables into the ignored root `.env.local` with `neon env pull --service postgres --file .env.local`; the backend loads that file before starting.
For production password reset email delivery, also set `RESEND_API_KEY` and a verified `EMAIL_FROM` sender. In development the reset screen displays a one-time link in-app.

The local client runs at `http://localhost:5173`; the API runs at `http://localhost:4000`.

## Database

```powershell
npm run prisma:generate -w server
npm run prisma:migrate -w server
npm run prisma:seed -w server
```

Never use seed/demo accounts in production. The seed script is explicitly identified as development-only.

## Tests and builds

```powershell
npm test
npm run build
npm run test -w server
npm run build -w client
npm run build -w server
```

## Docker

```powershell
docker compose up --build
```

The database is persisted in the `finora-db` Docker volume.

## Production deployment

### Database

Create a PostgreSQL database in Neon or Supabase. Set `DATABASE_URL` using the provider's SSL-enabled connection string. For local Neon development, `neon env pull --service postgres --file .env.local` writes the linked branch variables without applying a Neon deployment policy. Keep `.env.local` private and do not commit it.

### Netlify frontend and Render API

The root `netlify.toml` builds and publishes the client and routes `/api/*` through a Netlify Function proxy. Deploy the repository root to Netlify, then set the function runtime variable `API_ORIGIN` to the HTTPS origin of the API service (for example, `https://fincrest-api.onrender.com`, without `/api`).

Deploy the backend from the repository root using `render.yaml`. Set `DATABASE_URL` to the pooled Neon URL, `DATABASE_URL_UNPOOLED` to the direct Neon URL, and `CLIENT_URL` to the exact HTTPS Netlify site origin with no trailing slash. Set `RESEND_API_KEY` and `EMAIL_FROM` to a verified Resend sender. The Render blueprint runs Prisma migrations before deployment and checks `/api/health`, which verifies database connectivity in production.

Do not commit provider credentials. Add them through the Netlify and Render environment-variable settings; never paste connection strings or API keys into chat.

### Security

Sessions use random opaque tokens stored only as SHA-256 hashes. Passwords use bcrypt cost 12. Cookies are HttpOnly and Secure in production. Helmet, CORS, Zod validation, authorization checks, and authentication rate limits are enabled. Financial operations use Prisma database transactions and idempotency keys where sensitive transaction retries are used.

Password reset tokens are random, hashed before storage, expire after 30 minutes, and can only be used once. Production email delivery uses the Resend API; configure its API key and a verified sender address. Development returns the link only inside the local app flow.

## Recurring jobs

Recurring transactions require an external scheduler or worker. Production deployments should run a scheduled job that queries active records whose `nextRun <= now()`, creates transactions atomically, advances `nextRun`, and uses a stable recurrence occurrence key to prevent duplicates. Browser timers do not generate financial transactions.

## Currency accuracy

Monetary values use PostgreSQL `Decimal(20,2)`. Users can store accounts in NGN, USD, GBP, or EUR, but the application does not combine currencies or fabricate exchange rates.
