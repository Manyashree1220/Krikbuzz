# Krikbuzz Live — Zero-Budget Public Deployment Guide

Stack: **Neon PostgreSQL (Free)** + **Render Web Service (Free, Docker)** + **Vercel (Hobby/Free, Nitro SSR)**.

> **Important:** No paid tiers or billing are required. Render Free Tier spins down after ~15 minutes of inactivity (first request wakes it in ~30–50s); all match data, ball sequences (`match_sequences`), predictions, chat, and AI daily budgets persist in Neon PostgreSQL, and WebSocket replay recovers seamlessly on reconnect.

---

## 1. Neon PostgreSQL Setup

1. Create a free project on Neon (`https://console.neon.tech`).
2. Copy the **DIRECT** connection string (**not** the `-pooler` / PgBouncer URL):
   - Format: `postgresql://<user>:<password>@<endpoint>.neon.tech/<db>?sslmode=require`
   - **Why Direct is required:** Both `prisma migrate deploy` and the simulator's session-level advisory lock (`pg_try_advisory_lock`) require a direct PostgreSQL session. Transaction-mode PgBouncer breaks session-level advisory locks.
3. Keep `DATABASE_URL` secret; paste it **only** into Render's Environment tab (never into Vercel or Git).

---

## 2. Render Backend Deployment

Uses [render.yaml](render.yaml) and the existing multi-stage [backend/Dockerfile](backend/Dockerfile).

- **Root Directory:** `backend`
- **Runtime:** `Docker` (`./Dockerfile`)
- **Plan:** `Free` (`numInstances: 1` — single WebSocket hub & demo simulator)
- **Health Check Path:** `/api/health` (returns `{"status":"ok"}`)
- **Startup sequence** ([backend/docker-entrypoint.sh](backend/docker-entrypoint.sh)):
  1. `node ./node_modules/prisma/build/index.js migrate deploy` (applies all 4 Prisma migrations safely)
  2. `node ./dist/prisma/seed.js` (idempotently ensures `demo` match & sequence row exist)
  3. `exec node ./dist/src/server.js` (binds `0.0.0.0:$PORT`, serves HTTP + WebSocket `/ws` on the same port)

### Required Render Environment Variables (names only)

| Name | Notes |
| --- | --- |
| `NODE_ENV` | `production` (rejects wildcard `*` CORS) |
| `PORT` | `10000` (Render default; server honors `process.env.PORT`) |
| `DATABASE_URL` | **Neon DIRECT connection URL** with `?sslmode=require` |
| `CORS_ORIGIN` | Exact Vercel origin, e.g. `https://<project>.vercel.app` (no trailing slash) |
| `JWT_SECRET` | Strong random secret (≥32 chars; use Render `generateValue`) |
| `JWT_EXPIRES_IN` | `1h` |
| `BCRYPT_ROUNDS` | `12` |
| `SIMULATOR_ENABLED` | `true` (`false` to conserve Neon free-tier compute) |
| `SIMULATOR_INTERVAL_MS` | `2500` (meets mandatory `<= 3000ms` delivery cadence) |
| `SIMULATOR_MATCH_ID` | `demo` |
| `AI_PROVIDER` | `gemini` (set `GEMINI_API_KEY` in Render; falls back honestly to unconfigured/deterministic if blank) |
| `GEMINI_API_KEY` | Optional; backend-only, never exposed to Vercel |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` |
| `AI_MAX_RPM` | `15` |
| `AI_INTERACTIVE_RESERVE_RPM` | `4` |
| `AI_DAILY_GLOBAL_BUDGET` | `450` |
| `AI_DAILY_COMMENTARY_BUDGET` | `350` |
| `AI_DAILY_INTERACTIVE_BUDGET` | `100` |
| `AI_DAILY_SAFETY_RESERVE` | `50` |
| `COMMENTARY_BATCH_SIZE` | `100` |
| `COMMENTARY_MAX_BATCH_WAIT_MS` | `270000` |
| `COMMENTARY_POLL_INTERVAL_MS` | `15000` |

> **Admin account (optional):** Leave `ADMIN_EMAIL` / `ADMIN_PASSWORD` blank unless you need `POST /api/matches/:id/simulate`.

---

## 3. Vercel Frontend Deployment

The frontend is a **TanStack Start + Nitro v3 SSR** application (NOT a pure static SPA). Verified locally with `NITRO_PRESET=vercel` → outputs `.vercel/output/static` + `.vercel/output/functions/__server.func` (`nodejs24.x`).

- **Repository:** `https://github.com/Manyashree1220/Krikbuzz`
- **Root Directory:** `krikbuzz-live-pavilion-main`
- **Framework Preset:** `Other` (or auto-detected; Nitro v3 emits Vercel Build Output API directly)
- **Install Command:** `npm ci`
- **Build Command:** `npm run build`
- **Output Directory:** *(leave blank / default — Nitro writes `.vercel/output` automatically)*
- **Node.js Version:** `22.x` or `24.x`

### Required Vercel Environment Variables (names only)

| Name | Example / Format |
| --- | --- |
| `NITRO_PRESET` | `vercel` |
| `VITE_DATA_MODE` | `live` (mock mode is blocked in production builds) |
| `VITE_API_BASE_URL` | `https://<your-render-service>.onrender.com` (no trailing slash) |
| `VITE_WS_BASE_URL` | `wss://<your-render-service>.onrender.com` (no trailing slash; optional — derived as `wss://` from `VITE_API_BASE_URL` if omitted) |

> **Security:** Never add `GEMINI_API_KEY`, `JWT_SECRET`, or `DATABASE_URL` to Vercel. Every `VITE_*` variable is embedded in the browser bundle.

---

## 4. CORS & WebSocket Checklist (After Both Services Are Live)

1. Copy the exact deployed Vercel URL (`https://<project>.vercel.app`).
2. Update `CORS_ORIGIN` on Render to that exact URL (comma-separated if adding a custom domain) and save (triggers quick redeploy).
3. Verify `GET https://<render>/api/health` → `{"status":"ok"}`.
4. Verify `GET https://<render>/api/ai/status` → secret-free JSON status.
5. Open `https://<project>.vercel.app/match/demo` → confirm scoreboard loads, connection shows `Live` (`wss://.../ws?matchId=demo&since=<seq>`), and new deliveries stream in real time.

---

## 5. Rollback Instructions

- **Render:** Open Render Dashboard → Service → **Events** → pick the previous healthy deploy → **Rollback to this deploy**. Note: Prisma migrations are forward-only; never run destructive rollbacks against Neon data without taking a Neon **branch/snapshot** first.
- **Vercel:** Open Vercel Dashboard → Project → **Deployments** → pick the previous healthy deployment → `...` → **Promote to Production**.
- **Neon:** Use Neon's **Branches / Point-in-Time Restore** (available on free tier within the retention window) before applying schema changes.
