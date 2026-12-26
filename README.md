# Krikbuzz Live — Integrated Full-Stack Application

Krikbuzz Live is a real-time cricket match centre combining an audited **Express + Prisma + PostgreSQL + WebSocket + Google Gemini** backend (`backend/`) with an audited **React + TanStack Start + Vite + Zustand** frontend (`krikbuzz-live-pavilion-main/`).

---

## Architecture

```text
krikbuzz/
├── package.json                       # Root orchestration scripts
├── README.md                          # This guide
├── backend/                           # Express 5 + Prisma + PostgreSQL + ws + Gemini API
│   ├── docker-compose.yml             # PostgreSQL 16 + backend service
│   ├── docs/
│   │   ├── API_CONTRACT.md            # Authoritative REST & WebSocket contract
│   │   └── FRONTEND_INTEGRATION.md    # Backend integration notes
│   ├── prisma/                        # Schema, migrations & seed (demo match)
│   ├── src/                           # Modular backend services
│   └── tests/                         # Jest unit, integration, concurrency & AI tests
└── krikbuzz-live-pavilion-main/       # TanStack Start + React 19 + Vite + Zustand UI
    ├── .env.example                   # Frontend environment template
    ├── .env.local                     # Local live-mode config (localhost:4000)
    └── src/
        ├── contracts/                 # Domain types & Zod wire validation
        ├── services/
        │   ├── config.ts              # Centralized env validation (blocks mock in prod)
        │   ├── api/client.ts          # Single HTTP client (Bearer auth, 401 handler, Retry-After)
        │   ├── adapters/              # live-adapter, wire-mappers, dev-only mock-adapter
        │   └── realtime/              # RealtimeManager (backoff, gap recovery, dedupe)
        ├── stores/                    # Zustand stores (auth, match, chat, predictions, ask, connection)
        ├── features/                  # Scoreboard, commentary, predictions, leaderboard, chat, ask
        └── test/                      # Vitest unit & contract integration tests
```

---

## Quick Start (Local Integrated Stack)

### 1. Start PostgreSQL and Backend (`http://localhost:4000`)

Ensure `backend/.env` is configured (see `backend/.env.example`), then run:

```bash
npm run backend:up
```

Verify health:

```bash
curl http://localhost:4000/api/health
# {"status":"ok"}
```

### 2. Start Frontend (`http://localhost:3000`)

Ensure `krikbuzz-live-pavilion-main/.env.local` contains:

```env
VITE_API_BASE_URL=http://localhost:4000
VITE_WS_BASE_URL=ws://localhost:4000
VITE_DATA_MODE=live
```

Start the dev server:

```bash
npm run frontend:dev
```

Open `http://localhost:3000/match/demo`.

---

## Environment Variables

### Backend (`backend/.env`)

| Variable | Example / Default | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `development` / `production` | Rejects wildcard `*` CORS in production |
| `PORT` | `4000` | HTTP & WebSocket port |
| `CORS_ORIGIN` | `http://localhost:3000,http://localhost:5173` | Explicit comma-separated allowlist |
| `DATABASE_URL` | `postgresql://...` | PostgreSQL connection URL |
| `TEST_DATABASE_URL` | `postgresql://.../krikbuzz_test` | Isolated Jest test DB |
| `JWT_SECRET` | random ≥32 chars | JWT signing secret (backend-only) |
| `SIMULATOR_ENABLED` | `true` | Always-live demo match simulator |
| `AI_PROVIDER` | `gemini` | AI provider (`gemini` or `none`) |
| `GEMINI_API_KEY` | secret | **Backend-only** Google Gemini key |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model |

### Frontend (`krikbuzz-live-pavilion-main/.env.local` or host env)

| Variable | Local | Production |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `http://localhost:4000` | `https://api.yourdomain.com` |
| `VITE_WS_BASE_URL` | `ws://localhost:4000` | `wss://api.yourdomain.com` |
| `VITE_DATA_MODE` | `live` | `live` (mock is blocked at build/runtime) |

Never put `GEMINI_API_KEY`, `JWT_SECRET`, or database credentials in `VITE_*` variables.

---

## Connected Endpoints & WebSocket Protocol

| Feature | Endpoint | Notes |
| --- | --- | --- |
| Health | `GET /api/health` | Public |
| Auth Signup | `POST /api/auth/signup` | Creates `fan` account only |
| Auth Login | `POST /api/auth/login` | Returns `{ token, user }` |
| Auth Restore | `GET /api/auth/me` | Validates stored Bearer token |
| Matches | `GET /api/matches`, `GET /api/matches/:id` | Flat `MatchDTO` mapped to domain snapshot |
| Ball History | `GET /api/matches/:id/balls?since=<seq>` | Ascending `seq`, includes `cycle` |
| Predictions (Read) | `GET /api/matches/:id/predictions` | Fan-only; returns `{ target, mine }` |
| Predictions (Write) | `POST /api/matches/:id/predictions` | Fan-only; frontend converts 1-based display over → 0-based API over |
| Leaderboard | `GET /api/matches/:id/leaderboard[?cycle=N]` | Deterministic server ranking |
| Chat History | `GET /api/matches/:id/chat?limit=50` | Chronological persisted messages |
| Chat Post | `POST /api/matches/:id/chat` | Fan-only; 422 moderation, 429 rate-limit + `Retry-After` |
| Ask the Match | `POST /api/matches/:id/ask` | Grounded Q&A via backend + Gemini |
| Realtime WS | `WS /ws?matchId=<id>&since=<seq>` | Events: `ball`, `commentary`, `chat`, `error` |

---

## Testing & Builds

```bash
# Run all backend Jest tests (requires PostgreSQL + TEST_DATABASE_URL)
npm run backend:test

# Run all frontend Vitest unit & contract integration tests
npm run frontend:test

# Run TypeScript checks & production builds
npm run backend:typecheck
npm run backend:build
npm run frontend:build
```

---

## Key Integration Conventions

- **Zero-based vs One-based Overs:** The backend API stores and expects **0-based** over numbers (`over: 0` = 1st over). The frontend displays **1-based** over numbers (`Over 1`). Conversion happens strictly at the wire boundary (`wire-mappers.ts` and `live-adapter.ts`).
- **Scoring Math:** Overs and run rate are always computed from integer `legalBalls` (never floating-point over strings).
- **WebSocket Safety:** Sequence cursor (`lastContiguousSeq`) advances only for contiguous `ball` events; out-of-order commentary is buffered in bounded `pendingCommentary` without creating ghost rows. Fatal WS close codes (`4000`, `4001`, `4004`) stop reconnect loops.
- **No Production Mock Fallback:** `VITE_DATA_MODE=mock` is blocked in production builds; mock modules are stripped from `.output/public/assets`.
- **Auth Storage:** JWT is kept in memory and mirrored to `sessionStorage` for same-tab reload persistence, validated on startup via `GET /api/auth/me`, and cleared immediately on logout or HTTP `401`.
