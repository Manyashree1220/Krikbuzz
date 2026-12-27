# Krikbuzz Live

**Every ball. Every moment.**

Krikbuzz Live is a real-time cricket match centre that delivers live ball-by-ball scoring, resilient WebSocket updates with replay recovery, over-by-over run predictions and leaderboards, moderated fan chat, and grounded match Q&A.

It combines an **Express 5 + Prisma 6 + PostgreSQL + Native WebSocket (`ws`) + Google Gemini** backend (`backend/`) with a **React 19 + TanStack Start (Nitro v3 SSR) + Vite + Zustand + Zod** frontend (`krikbuzz-live-pavilion-main/`).

---

## Live Production URLs

| Service | URL | Hosting |
| --- | --- | --- |
| **Frontend** | https://krikbuzzz-six.vercel.app | Vercel (Hobby / Free, Nitro SSR) |
| **Live Demo Match** | https://krikbuzzz-six.vercel.app/match/demo | Vercel |
| **Matches Directory** | https://krikbuzzz-six.vercel.app/matches | Vercel |
| **Backend API** | https://krikbuzz-backend-kiea.onrender.com | Render (Free Tier, Docker, Singapore) |
| **Health Endpoint** | https://krikbuzz-backend-kiea.onrender.com/api/health | Render (`{"status":"ok"}`) |
| **AI Status Endpoint** | https://krikbuzz-backend-kiea.onrender.com/api/ai/status | Render (secret-free JSON) |
| **WebSocket Endpoint** | `wss://krikbuzz-backend-kiea.onrender.com/ws?matchId=demo&since=0` | Render |
| **Database** | Neon PostgreSQL (Free Tier, direct connection) | Neon |

> **Cold Start Notice:** Render's free tier spins down after ~15 minutes of inactivity. The first HTTP/WS request after idle can take ~30–50 seconds to wake. Match state, sequences, predictions, chat, and AI usage persist in Neon PostgreSQL.

---

## Feature Completion Status

| Feature | Status | Notes |
| --- | --- | --- |
| Public guest viewing (`/`, `/matches`, `/match/demo`) | **Implemented & verified in production** | No login wall; direct routes & hard refresh verified in isolated browser |
| Auth (`signup`, `login`, `/me`, JWT Bearer, RBAC) | **Implemented & verified in production** | Public signup forces `fan` role; invalid login `401`; duplicate `409`; fan blocked from admin simulate (`403`) |
| Live match scoring & ball history | **Implemented & verified in production** | Monotonic `seq`, integer `legalBalls` math, innings & cycle rollover (`demo` match) |
| Real-time WebSocket streaming & replay | **Implemented & verified in production** | 50-client prod test: 0 missing, 0 dupes, 0 out-of-order, fan-out max 25 ms, 5/5 mid-stream reconnect replay |
| Demo simulator cadence (`<= 3s` requirement) | **Fixed in repo; pending Render redeploy** | `render.yaml` & local defaults use `2500ms`; live Render dashboard env must be confirmed/synced to `2500ms` |
| Over predictions & auto-scored leaderboard | **Implemented & verified in production** | Valid `201`, late/duplicate `409`, atomic auto-scoring verified on leaderboard, deterministic tie-breakers |
| Fan chat (history, WS broadcast, 5/10s rate limit) | **Implemented & verified in production** | `5 × 201` then `429` with `Retry-After: 10`; abusive text rejected `422` (`rule-fallback`) |
| Ask the Match (grounded DB Q&A + refusal) | **Implemented & verified in production** | Accurate `deterministic-db` answers & `grounded-refusal` for unsupported/injection queries |
| Google Gemini live LLM features | **Verified locally; pending Render key** | `@google/genai` (`gemini-3.5-flash-lite`) commentary, moderation & Ask phrasing verified locally; `render.yaml` sets `AI_PROVIDER=gemini` (owner must set `GEMINI_API_KEY` on Render) |
| Local backend DB integration test suite (13 suites) | **Implemented & verified historically** | Not re-run during 2026-12-27 audit because local Docker daemon was stopped; 5 unit suites (40 tests) re-verified |
| Per-ball AI vs. deterministic commentary label in API/WS | **Not implemented** | `provider` is stored in `commentary_jobs`, but not exposed on `BallDTO` or WS `commentary` events |

---

## Tech Stack

- **Backend (`backend/`):** Node.js 24 LTS, TypeScript 5.8, Express 5, Prisma 6, PostgreSQL (Neon / Docker Postgres 16), `ws`, `bcryptjs`, `jsonwebtoken`, `zod`, `helmet`, `cors`, `express-rate-limit`, `pino`, `@google/genai`, Jest 30.
- **Frontend (`krikbuzz-live-pavilion-main/`):** React 19, TypeScript 5.8 (strict), TanStack Start / Router, Nitro v3 SSR, TanStack Query, Zustand 5, Zod 4, Tailwind CSS v4, Radix UI, Vite 8, Vitest 4.
- **Infrastructure (₹0 Budget):** Vercel Hobby (frontend), Render Free Tier Docker (backend), Neon Free Tier PostgreSQL (database).

---

## Repository Layout

```text
krikbuzz/
├── package.json                       # Root orchestration scripts
├── README.md                          # Submission guide (this file)
├── ARCHITECTURE.md                    # Root architecture diagram, data model & scaling
├── AI_USAGE.md                        # Development & runtime AI usage log
├── DEPLOYMENT.md                      # Zero-budget Neon + Render + Vercel guide
├── render.yaml                        # Render Blueprint (free tier Docker service)
├── backend/                           # Express 5 + Prisma + ws + Gemini API
│   ├── .env.example                   # Backend environment template
│   ├── Dockerfile                     # Multi-stage Node 24 production image
│   ├── docker-compose.yml             # Local PostgreSQL 16 + backend stack
│   ├── docs/API_CONTRACT.md           # Detailed REST & WebSocket contract
│   ├── prisma/                        # Schema, 4 SQL migrations & idempotent seed
│   ├── src/                           # Modular backend services
│   └── tests/                         # Jest unit, integration, AI & WS tests
└── krikbuzz-live-pavilion-main/       # TanStack Start + React 19 + Vite + Zustand UI
    ├── .env.example                   # Frontend environment template
    └── src/                           # Routes, features, adapters, stores, Vitest tests
```

---

## Prerequisites

- **Node.js 22+ / 24 LTS** and **npm**
- **Docker Desktop** with Docker Compose v2+ (for local PostgreSQL and container startup)

---

## Fresh-Clone Setup & Startup

### 1. Clone the repository

```bash
git clone https://github.com/Manyashree1220/Krikbuzz.git
cd Krikbuzz
```

### 2. Configure environment files from templates

```bash
# Backend
cp backend/.env.example backend/.env

# Frontend
cp krikbuzz-live-pavilion-main/.env.example krikbuzz-live-pavilion-main/.env.local
```

(On Windows PowerShell, use `Copy-Item` instead of `cp`.)

Minimum local frontend `.env.local`:

```env
VITE_API_BASE_URL=http://localhost:4000
VITE_WS_BASE_URL=ws://localhost:4000
VITE_DATA_MODE=live
```

### 3. Install dependencies (using lockfiles)

```bash
npm --prefix backend ci
npm --prefix krikbuzz-live-pavilion-main ci
```

### 4. Database setup, migrations & seed

- **With Docker Compose (recommended locally):** Starting the backend container automatically waits for PostgreSQL, runs `prisma migrate deploy`, runs the idempotent `seed.js` (ensuring `demo` match exists), and starts the server (`backend/docker-entrypoint.sh`).
- **Manually against a running PostgreSQL instance:**

```bash
cd backend
npx prisma generate
npm run prisma:deploy
npm run seed
```

### 5. Start with Docker (PostgreSQL + Backend)

```bash
npm run backend:up
curl http://localhost:4000/api/health
# {"status":"ok"}
```

Stop containers (data volume persists):

```bash
npm run backend:down
```

### 6. Start Backend without Docker (optional, requires running PostgreSQL)

```bash
npm --prefix backend run dev
```

### 7. Start Frontend

```bash
npm run frontend:dev
```

Open `http://localhost:3000/match/demo`.

---

## Environment Variable Reference

Templates: [backend/.env.example](backend/.env.example) and [krikbuzz-live-pavilion-main/.env.example](krikbuzz-live-pavilion-main/.env.example).

### Backend (`backend/.env` / Render Dashboard)

| Variable | Local Example / Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` / `production` | Rejects wildcard `*` CORS in production |
| `PORT` | `4000` (Render: `10000`) | HTTP & WebSocket port |
| `CORS_ORIGIN` | `http://localhost:3000,http://localhost:5173` | Explicit comma-separated origin allowlist |
| `DATABASE_URL` | `postgresql://...` | **Direct** PostgreSQL URL (no `-pooler` on Neon) |
| `TEST_DATABASE_URL` | `postgresql://.../krikbuzz_test` | Isolated Jest test DB |
| `JWT_SECRET` | random >= 32 chars | JWT signing secret (backend-only) |
| `JWT_EXPIRES_IN` | `1h` | Token TTL |
| `BCRYPT_ROUNDS` | `12` | Password hash cost |
| `SIMULATOR_ENABLED` | `true` | Enables always-live `demo` simulator |
| `SIMULATOR_INTERVAL_MS` | `2500` (local & `render.yaml`) | Delivery cadence in ms (`<= 3000ms` requirement) |
| `SIMULATOR_MATCH_ID` | `demo` | Target match ID |
| `CHAT_RATE_LIMIT_MAX_MESSAGES` | `5` | Max messages per user per match per window |
| `CHAT_RATE_LIMIT_WINDOW_SECONDS` | `10` | Chat rate-limit window (seconds) |
| `AI_PROVIDER` | `gemini` | `gemini`, `openai`, or `none` (falls back honestly if key unset) |
| `GEMINI_API_KEY` | empty | **Backend-only** Gemini API key |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model ID |
| `AI_MAX_RPM` / `AI_INTERACTIVE_RESERVE_RPM` | `15` / `4` | Shared RPM limiter & reserved interactive headroom |
| `AI_DAILY_GLOBAL_BUDGET` / `AI_DAILY_COMMENTARY_BUDGET` / `AI_DAILY_INTERACTIVE_BUDGET` / `AI_DAILY_SAFETY_RESERVE` | `450` / `350` / `100` / `50` | Persistent daily budgets in `ai_daily_usage` |
| `COMMENTARY_BATCH_SIZE` / `COMMENTARY_MAX_BATCH_WAIT_MS` | `100` / `270000` | Async batched commentary worker settings |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | empty | Optional admin bootstrap during seed (never commit) |

### Frontend (`krikbuzz-live-pavilion-main/.env.local` / Vercel Dashboard)

| Variable | Local | Production (Vercel) |
| --- | --- | --- |
| `NITRO_PRESET` | *(unset)* | `vercel` |
| `VITE_API_BASE_URL` | `http://localhost:4000` | `https://krikbuzz-backend-kiea.onrender.com` |
| `VITE_WS_BASE_URL` | `ws://localhost:4000` | `wss://krikbuzz-backend-kiea.onrender.com` |
| `VITE_DATA_MODE` | `live` | `live` (mock mode blocked in prod builds) |

Never place `GEMINI_API_KEY`, `JWT_SECRET`, or `DATABASE_URL` in `VITE_*` variables.

---

## Evaluator Test Login Instructions

A dedicated, non-admin **public evaluation fan account** is provisioned on production (no privileged access, no sensitive data, and never uses personal or admin credentials):

| Field | Value |
| --- | --- |
| **Role** | `fan` (blocked from `POST /api/matches/:id/simulate` with HTTP `403`) |
| **Name** | `Evaluator Demo` |
| **Email** | `evaluator@krikbuzz.demo` |
| **Password** | `EvalFan!2026` |

You can sign in directly at https://krikbuzzz-six.vercel.app/login or via API:

```bash
curl -X POST https://krikbuzz-backend-kiea.onrender.com/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"evaluator@krikbuzz.demo","password":"EvalFan!2026"}'
```

### Self-Signup (Alternative)

To evaluate with your own isolated fan account:

1. Open https://krikbuzzz-six.vercel.app/signup and create a fan account with any email, name, and password (`>= 8` characters). Public signup always assigns the `fan` role.
2. Or call `POST https://krikbuzz-backend-kiea.onrender.com/api/auth/signup` with `{ "name": "...", "email": "...", "password": "..." }`.
3. Use the returned Bearer `token` for `POST /api/matches/demo/predictions` and `POST /api/matches/demo/chat`.
4. Admin credentials are never published; `POST /api/matches/demo/simulate` rejects unauthenticated requests (`401`) and fan accounts (`403`).

---

## API & WebSocket Endpoints

Full contract: [backend/docs/API_CONTRACT.md](backend/docs/API_CONTRACT.md).

| Method | Endpoint | Auth | Notes |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Returns exact `{"status":"ok"}` |
| `GET` | `/api/ai/status` | Public | Secret-free AI provider, budget & queue status |
| `POST` | `/api/auth/signup` | Public | `{email,password,name}` -> `201 {token,user}` (forces `fan`) |
| `POST` | `/api/auth/login` | Public | `{email,password}` -> `200 {token,user}` |
| `GET` | `/api/auth/me` | Bearer | Validates JWT -> `200 {user}` |
| `GET` | `/api/matches` | Public | Lists matches including `demo` |
| `GET` | `/api/matches/:id` | Public | Single match snapshot |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Returns `{"balls":[...]}` sorted ascending by `seq` |
| `GET` | `/api/matches/:id/predictions` | Fan JWT | Returns `{target, mine}` (0-based API over) |
| `POST` | `/api/matches/:id/predictions` | Fan JWT | `{innings,over,bucket}` (`0-5`, `6-10`, `11+`); `409` dup/late |
| `GET` | `/api/matches/:id/leaderboard` | Public | Deterministic ranking (`?cycle=N` optional) |
| `GET` | `/api/matches/:id/chat?limit=50` | Public | Chronological chat history |
| `POST` | `/api/matches/:id/chat` | Fan JWT | `{text}`; `422` moderation, `429` (>5 msgs/10s) + `Retry-After` |
| `POST` | `/api/matches/:id/ask` | Public | `{question}` -> `{answer, intent, grounded, provider, facts?}` |
| `POST` | `/api/matches/:id/simulate` | Admin JWT | Controlled 1–6 tick simulation (`401`/`403` for non-admin) |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Public | Multiplexed events: `ball` (`seq`), `commentary`, `chat`, `error` |

---

## Testing & Builds

```bash
# Backend checks
npm --prefix backend run prisma:generate
npm run backend:typecheck
npm run backend:build
npm --prefix backend run test:unit   # Unit tests (no DB required)
npm run backend:test                 # Full Jest suite (requires Docker Postgres + TEST_DATABASE_URL)

# Frontend checks
(cd krikbuzz-live-pavilion-main && npx tsc --noEmit)
npm run frontend:test                # Vitest suite (7 suites, 39 tests)
NITRO_PRESET=vercel npm run frontend:build
```

---

## Known Limitations

1. **Render dashboard env sync:** `render.yaml` now sets `SIMULATOR_INTERVAL_MS=2500` and `AI_PROVIDER=gemini`. If the live Render service uses manual dashboard overrides instead of Blueprint sync, the owner must update `SIMULATOR_INTERVAL_MS=2500`, `AI_PROVIDER=gemini`, and set secret `GEMINI_API_KEY` in the Render Environment tab.
2. **Gemini free-tier batching latency:** Under ₹0 free-tier ceilings (`15 RPM` / `500 RPD`), 2.5s cadence produces ~`34,560` balls/day, so `COMMENTARY_BATCH_SIZE=100` (`~250s` batch fill, `maxBatchWaitMs=270s`) keeps daily commentary calls around `346/day` inside the `350/day` budget. When `GEMINI_API_KEY` is blank or quota is exhausted, deterministic fallbacks are used honestly.
3. **Render free-tier cold starts:** ~30–50s wake latency after ~15 minutes of inactivity.
4. **Single-instance in-memory WebSocket hub:** Horizontal scaling requires Redis Pub/Sub and a transactional outbox (documented in [ARCHITECTURE.md](ARCHITECTURE.md)).
5. **Per-ball AI provenance:** `BallDTO` and WS `commentary` events do not include a `provider` field; only `commentary_jobs` and `GET /api/ai/status` expose provider metadata.
6. **WS error close-frame behavior on Render proxy:** Backend now flushes `{type:"error",...}` via `ws.send` callback before closing with `4000`/`4001`/`4004` plus a `1.5s` terminate guard, and the frontend closes/stops reconnecting immediately on fatal error codes. Confirm post-deploy proxy close propagation.

---

## Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) and [render.yaml](render.yaml) for the Neon PostgreSQL (direct URL), Render Docker Web Service, and Vercel Nitro SSR deployment steps and rollback instructions.

---

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — System architecture diagram, Prisma data model, engineering flows, trade-offs, and 100k-fan scaling plan.
- [AI_USAGE.md](AI_USAGE.md) — Development and runtime AI usage log.
- [DEPLOYMENT.md](DEPLOYMENT.md) — Zero-budget cloud deployment and rollback guide.
- [backend/docs/API_CONTRACT.md](backend/docs/API_CONTRACT.md) — Authoritative REST and WebSocket wire contract.
