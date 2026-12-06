# FINCREST production deployment

Recommended setup: Netlify for the React client, Render for the Express API, and Neon for PostgreSQL.

## 1. Deploy the API to Render

Import the repository root into Render and use the included `render.yaml` Blueprint. Configure these prompted variables:

- `DATABASE_URL`: Neon pooled URL for runtime queries.
- `DATABASE_URL_UNPOOLED`: Neon direct URL for Prisma migrations.
- `CLIENT_URL`: the exact HTTPS Netlify site origin, without a trailing slash.
- `RESEND_API_KEY` and `EMAIL_FROM`: a Resend API key and verified sender.

The blueprint builds the server, runs `prisma migrate deploy` before deploys, and uses `/api/health` as its health check. Keep one always-on API instance unless recurring transaction processing is moved to a dedicated scheduler/worker.

## 2. Deploy the frontend to Netlify

Import the repository root. `netlify.toml` sets the client build command, `client/dist` publish directory, SPA fallback, and `/api/*` function route.

Set the Netlify Functions runtime environment variable `API_ORIGIN` to the Render API's HTTPS origin only (for example, `https://fincrest-api.onrender.com`, without `/api` or a trailing path). The proxy keeps API requests same-origin for the browser and forwards session cookies.

## 3. Keep credentials private

Set all production values in the Render and Netlify dashboards. Do not commit `.env` files, expose Neon connection strings, or paste credentials into chat. The app requires production `DATABASE_URL`, `CLIENT_URL`, `RESEND_API_KEY`, and `EMAIL_FROM`; it fails fast if these are missing. Prisma migrations additionally require `DATABASE_URL_UNPOOLED`.

For local Neon development, run `neon env pull --service postgres --file .env.local` from the workspace root. The backend loads the ignored root `.env.local`. `neon deploy` applies the `neon.ts` branch policy; use `neon env pull` when you only need local connection variables.
