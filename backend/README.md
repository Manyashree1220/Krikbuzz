# KrikBuzz Live — Backend Foundation, Live Match Engine & Stage 2 Features

Production-grade Node.js 24 LTS + TypeScript + Express 5 + PostgreSQL 16 + Prisma 6 + Native WebSocket (`ws`) backend for real-time cricket scoring, authentication & RBAC, over predictions & leaderboard, moderated realtime fan chat, modular AI provider architecture, durable async commentary jobs, grounded Ask the Match Q&A, and controlled admin simulation.

## Key Features

### Stage 1 Foundation
- **Dockerized Runtime:** Node.js 24 LTS multi-stage Docker build + PostgreSQL 16 (Alpine) with persistent volume, health checks, bridge networking, and graceful shutdown.
- **Relational Persistence & Atomic Sequences:** Prisma ORM with versioned SQL migrations, foreign keys, unique constraints, indexes, and transactional monotonic sequence generation (`match_sequences`).
- **Authentication & RBAC:** bcrypt password hashing, JWT Bearer auth with configurable expiry, normalized emails, forced `FAN` role on public signup, and optional env-based `ADMIN` bootstrap.
- **Cricket Scoring Engine:** Pure integer-math over tracking (`8.3` for 51 legal balls), legal vs. illegal delivery handling (`WIDE`, `NO_BALL`, `BYE`, `LEG_BYE`), extras, wickets, and run rate.
- **Always-Live Demo Simulator:** Auto-starts for match ID `"demo"`, persists before broadcasting, and enforces single-owner execution using a PostgreSQL session-level advisory lock (`pg_try_advisory_lock`).
- **Race-Safe WebSocket Engine:** `/ws?matchId=<id>&since=<seq>` with buffered replay-to-live transition, ascending drain, gap backfill, deduplication, heartbeats, backpressure, and payload limits.

### Stage 2 & Gemini AI Features
- **Over Lifecycle & Prediction Engine:** Atomic `UPCOMING → IN_PROGRESS → COMPLETED` over state machine serialized via `SELECT ... FOR UPDATE` on `matches`. Enforces `FAN`-only access, one prediction per `(user, match, innings, over)`, pre-start lock, automatic scoring on over completion (including extras), and idempotent double-scoring guards (`over.scored_at` + `prediction.scored_at`).
- **Leaderboard:** Deterministic tie-broken ranking (`totalPoints DESC`, `correctPredictions DESC`, `totalPredictions ASC`, `userId ASC`).
- **Realtime Fan Chat:** Authenticated `FAN`-only chat, persistent history, race-safe **5 messages / 10 seconds** per-user per-match rate limit via `pg_advisory_xact_lock`, mandatory moderation before persistence/broadcast (HTTP `422` on abuse), fail-closed moderation for ambiguous/obfuscated content on provider failure, and WebSocket `chat` broadcast strictly after DB commit.
- **Google Gemini AI Integration (`@google/genai`):** Primary `GeminiProvider` implementing the shared `AiProvider` interface with timeout, bounded exponential backoff, HTTP `429`/quota/auth normalization, response validation, and secret-safe logging. OpenAI-compatible provider remains available via `AI_PROVIDER=openai`.
- **Durable Async AI Commentary Worker:** Every ball transactionally creates a `PENDING` `CommentaryJob` (unique per `ballId` and `(matchId, seq)`). A background worker claims jobs with `FOR UPDATE SKIP LOCKED`, enforces bounded concurrency (`COMMENTARY_MAX_CONCURRENCY`), applies rate-limit/quota backoff (`PENDING → PROCESSING → COMPLETED | FAILED`), persists single-line commentary, and broadcasts separate `{ type: "commentary", matchId, seq, commentary }` events — never blocking ball broadcasts.
- **Ask the Match:** Grounded `question → intent → DB query → verified facts → validated answer` pipeline supporting top scorer, total runs, wickets, run rate, last over, current batter, current bowler, boundaries, and sixes. Explicitly refuses unsupported/career/adversarial questions and rejects hallucinated numbers.
- **Admin Simulation Endpoint:** `POST /api/matches/:id/simulate` (`ADMIN` only, strict Zod body) triggers 1–6 controlled ticks using the canonical scoring/persistence pipeline without spawning another background loop.

## Prerequisites

- **Docker Desktop** with Docker Engine & Docker Compose v2+
- **Node.js 24 LTS** and **npm** (for host-side test execution and tooling)

> PostgreSQL runs inside Docker only. Do not install PostgreSQL on the Windows host.

## Quick Start (Docker Compose)

```powershell
cd backend
Copy-Item .env.example .env   # optional: configure secrets / AI credentials
docker compose up --build -d
docker compose ps
docker compose logs -f backend
```

Startup sequence inside `docker-entrypoint.sh`:
1. Waits for PostgreSQL health check.
2. Applies versioned migrations via `prisma migrate deploy`.
3. Runs idempotent seed (`demo` match + optional env-configured `ADMIN`).
4. Starts HTTP + WebSocket server, durable commentary worker, and always-live `demo` simulator.

Stop services (volume persists):
```bash
docker compose down
```

## Environment Variables

See [.env.example](./.env.example). Key variables:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `4000` | HTTP and WebSocket port |
| `DATABASE_URL` | — | Prisma PostgreSQL URL |
| `TEST_DATABASE_URL` | — | Isolated `krikbuzz_test` URL for Jest |
| `JWT_SECRET` | — | JWT signing secret (use 32+ random chars in prod) |
| `JWT_EXPIRES_IN` | `1h` | JWT expiry duration |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` | empty | Optional admin bootstrap during seed |
| `SIMULATOR_ENABLED` | `true` | Auto-start demo match simulator |
| `SIMULATOR_INTERVAL_MS` | `2500` | Milliseconds between simulated deliveries |
| `CHAT_RATE_LIMIT_MAX_MESSAGES` | `5` | Max chat messages per user per window |
| `CHAT_RATE_LIMIT_WINDOW_SECONDS` | `10` | Chat rate-limit sliding window (seconds) |
| `CHAT_MAX_MESSAGE_LENGTH` | `500` | Max chat message length |
| `AI_PROVIDER` | `gemini` | `gemini`, `openai`, or `none` |
| `GEMINI_API_KEY` | empty | Google Gemini API key (in `backend/.env` only; never commit) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Selected Gemini model |
| `AI_TIMEOUT_MS` | `10000` | Per-request timeout (ms) |
| `AI_MAX_RETRIES` | `2` | Bounded retry attempts for transient errors |
| `AI_BASE_URL` | `https://api.openai.com/v1` | Optional OpenAI-compatible base URL |
| `AI_API_KEY` | empty | Optional OpenAI-compatible key |
| `AI_MODEL` | `gpt-4o-mini` | Optional OpenAI-compatible model |
| `COMMENTARY_WORKER_ENABLED` | `true` | Enable background commentary worker |
| `COMMENTARY_POLL_INTERVAL_MS` | `15000` | Worker poll interval (ms) |
| `COMMENTARY_BATCH_SIZE` | `100` | Max jobs claimed per batch (fits 34.5k balls/day under 350 RPD) |
| `COMMENTARY_MAX_BATCH_WAIT_MS` | `270000` | Max wait before flushing partial batch (ms) |
| `COMMENTARY_MAX_CONCURRENCY` | `1` | Max simultaneous Gemini commentary requests |
| `COMMENTARY_MAX_ATTEMPTS` | `3` | Retry cap before marking job `FAILED` |

> **AI Provider Status Note:** When `GEMINI_API_KEY` is blank or `AI_PROVIDER=none`, live LLM calls are NOT executed. Moderation uses deterministic rules + fail-closed protection (`provider: "rule-fallback"` / `"fail-closed-fallback"`), commentary uses fact-grounded fallback lines (`provider: "deterministic-fallback"`), and Ask the Match uses verified DB queries (`provider: "deterministic-db"`).

## Database Migrations

```bash
# Apply existing migrations (production / Docker)
npm run prisma:deploy

# Create a new migration during development
npm run prisma:migrate

# Run idempotent seed manually
npm run seed
```

Current migrations:
1. `20261226111436_init` — `users`, `matches`, `match_sequences`, `balls`
2. `20261226113231_stage2_features` — `overs`, `predictions`, `chat_messages`, `commentary_jobs`
3. `20261226120000_cycle_consistency` — adds `cycle` isolation across `matches`, `balls`, `overs`, and `predictions` (preserving all historical records with `cycle = 1`)

## Running Automated Tests

Ensure Docker PostgreSQL is running (`docker compose up -d postgres`).

```bash
npm run typecheck     # TypeScript strict check
npm run build         # Production build (dist/)
npm test              # All unit, integration, AI, chat, prediction, admin & 50-client WS tests
npm run test:unit     # Unit tests only
npm run test:ws       # WebSocket replay + 50-client concurrency tests
```

## API Reference

### Health
- **`GET /api/health`** → `200 { "status": "ok" }`

### Authentication
- **`POST /api/auth/signup`** — `{ email, password, name }` → `201 { token, user: { id, name, email, role: "fan" } }` (public signup always forces `"fan"`)
- **`POST /api/auth/login`** — `{ email, password }` → `200 { token, user }`
- **`GET /api/auth/me`** (Bearer JWT) → `200 { user }`

### Matches & Balls
- **`GET /api/matches`** → `200 { matches: [...] }`
- **`GET /api/matches/:id`** → `200 { match }`
- **`POST /api/matches`** (Bearer `ADMIN`) → `201 { match }`
- **`GET /api/matches/:id/balls?since=<seq>`** → `200 { balls: [...] }` (ascending by `seq`)

### Predictions & Leaderboard
- **`POST /api/matches/:id/predictions`** (Bearer `FAN`)
  - Request: `{ "innings": 1, "over": 5, "bucket": "6-10" }` (valid buckets: `"0-5"`, `"6-10"`, `"11+"`; `over` is **0-based** matching `ball.overNumber`)
  - Scoring: `10` exact match, `3` immediately adjacent, `0` otherwise (includes extras in over total)
  - Response: `201 { prediction }` | `400` invalid | `401` unauth | `403` admin | `409` duplicate or over started/completed
- **`GET /api/matches/:id/leaderboard`**
  - Response:
    ```json
    {
      "matchId": "demo",
      "leaderboard": [
        {
          "rank": 1,
          "userId": "...",
          "name": "Alice",
          "totalPoints": 10,
          "correctPredictions": 1,
          "totalPredictions": 1
        }
      ]
    }
    ```

### Realtime Fan Chat
- **`GET /api/matches/:id/chat?limit=<n>`** (Public, default `50`, max `200`) → `200 { messages: [...] }` (ascending chronologically)
- **`POST /api/matches/:id/chat`** (Bearer `FAN`)
  - Request: `{ "text": "What a brilliant six!" }`
  - Response: `201 { message: { id, userId, name, text, createdAt } }`
  - Errors: `400` empty/too long | `401` unauth | `403` admin | `422` rejected by moderation (never persisted/broadcast) | `429` > 5 messages in 10s

### Ask the Match
- **`POST /api/matches/:id/ask`**
  - Request: `{ "question": "Who is the top scorer?" }`
  - Response: `{ "answer": "...", "intent": "TOP_SCORER", "grounded": true, "provider": "deterministic-db", "facts": { ... } }`
  - Unsupported / adversarial questions return `{ "grounded": false, "provider": "grounded-refusal", "answer": "I cannot answer that..." }`

### Controlled Admin Simulation
- **`POST /api/matches/:id/simulate`** (Bearer `ADMIN`)
  - Request: `{ "count": 1 }` (`1..6`, default `1`; strict schema rejects scoreboard overrides like `totalRuns`)
  - Response: `200 { matchId, simulatedCount, balls: [...] }`
  - Errors: `400` invalid/extra fields | `401` unauth | `403` fan | `404` match not found

## WebSocket API

Connect: `ws://localhost:4000/ws?matchId=demo&since=0`

1. **`ball` event** (ordered, replayed from `since`):
   ```json
   {
     "type": "ball",
     "seq": 123,
     "matchId": "demo",
     "innings": 1,
     "over": 4,
     "ballInOver": 2,
     "batter": "R. Sharma",
     "bowler": "M. Siraj",
     "runs": 4,
     "extras": 0,
     "totalRuns": 4,
     "wicket": false,
     "legal": true,
     "commentary": null
   }
   ```
2. **`commentary` event** (async background worker, never blocks `ball`):
   ```json
   {
     "type": "commentary",
     "matchId": "demo",
     "seq": 123,
     "commentary": "A powerful shot races to the boundary!"
   }
   ```
3. **`chat` event** (broadcast strictly after moderation + rate-limit + DB commit):
   ```json
   {
     "type": "chat",
     "message": {
       "id": "...",
       "userId": "...",
       "name": "Fan Name",
       "text": "What a brilliant six!",
       "createdAt": "2026-12-26T11:30:00.000Z"
     }
   }
   ```

Close codes: `4000` missing `matchId`, `4001` invalid `since`, `4004` match not found, `1013` backpressure / replay buffer cap, `1001` graceful shutdown.
