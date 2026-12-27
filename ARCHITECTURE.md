# Krikbuzz Live — System Architecture

> This root document consolidates the **implemented** full-stack architecture of Krikbuzz Live (verified against the repository source code and `backend/prisma/schema.prisma`) and clearly separates **proposed** future scaling improvements.
>
> Component-level historical documents remain at [backend/ARCHITECTURE.md](backend/ARCHITECTURE.md) and [krikbuzz-live-pavilion-main/ARCHITECTURE.md](krikbuzz-live-pavilion-main/ARCHITECTURE.md), though this root file is the authoritative reference.

---

## 1. System Architecture Diagram (Implemented)

```mermaid
flowchart TB
    Client["Browser / Mobile Client"]

    subgraph Vercel["Vercel Hobby (Nitro v3 SSR)"]
        FE["React 19 + TanStack Start\nZustand + TanStack Query + Zod"]
    end

    subgraph Render["Render Free Tier (Docker, Single Instance)"]
        API["Express 5 REST API\n(Auth, Matches, Predictions,\nChat, Ask, Admin Simulate)"]
        WSHub["Native WebSocket Hub\n(/ws?matchId=...&since=...)"]
        Sim["Autonomous Demo Simulator\n(pg_try_advisory_lock)"]
        Pred["Prediction Locking &\nAtomic Auto-Scoring"]
        Mod["Chat Moderation &\n5/10s Advisory Rate Limiter"]
        Ask["Grounded Ask the Match\n(Intent -> DB Facts -> Guard)"]
        Worker["Durable Commentary Worker\n(FOR UPDATE SKIP LOCKED)"]
        Budget["AI Rate Limiter &\nPersistent Daily Budget"]
    end

    DB[("Neon PostgreSQL\n(Direct Connection)")]
    Gemini["Google Gemini API\n(@google/genai)\n(Currently AI_PROVIDER=none in prod)"]

    Client -->|HTTPS| FE
    Client -->|REST + Bearer JWT| API
    Client -->|WSS| WSHub

    API --> Pred
    API --> Mod
    API --> Ask
    API --> DB
    API -->|After DB commit: chat| WSHub

    Sim -->|Transactional commit| DB
    Sim -->|After DB commit: ball| WSHub

    Pred --> DB
    Mod --> DB
    Ask --> DB
    WSHub -->|Replay & gap backfill| DB

    Worker <-->|Claim jobs / persist lines| DB
    Worker -->|After DB commit: commentary| WSHub

    Worker -.->|Optional when configured| Budget
    Mod -.->|Optional when configured| Budget
    Ask -.->|Optional LAST_OVER phrasing| Budget
    Budget -.->|When AI_PROVIDER=gemini| Gemini
```

> **Production Note:** As verified on `2026-12-27`, Render runs with `AI_PROVIDER=none` (`configured: false` at `GET /api/ai/status`). All dashed Gemini paths fall back to deterministic rule/DB/template providers transparently.

---

## 2. Data Model (Verified Against `backend/prisma/schema.prisma`)

Database: **PostgreSQL** managed via **Prisma ORM 6** with 4 forward-only SQL migrations (`20261226111436_init`, `20261226113231_stage2_features`, `20261226120000_cycle_consistency`, `20261226183000_ai_daily_usage`).

### Entities & Relationships

```mermaid
erDiagram
    users ||--o{ predictions : submits
    users ||--o{ chat_messages : posts
    matches ||--|| match_sequences : tracks
    matches ||--o{ balls : contains
    matches ||--o{ overs : tracks
    matches ||--o{ predictions : receives
    matches ||--o{ chat_messages : hosts
    matches ||--o{ commentary_jobs : queues
    balls ||--o| commentary_jobs : generates
```

### Table Definitions, Constraints, and Indexes

| Prisma Model | DB Table | Primary Key | Key Columns | Unique Constraints & Indexes |
| --- | --- | --- | --- | --- |
| `User` | `users` | `id` (UUID) | `name`, `email`, `password_hash`, `role` (`FAN \| ADMIN`), `created_at`, `updated_at` | `UNIQUE(email)`, `INDEX(role)` |
| `Match` | `matches` | `id` (String, e.g. `"demo"`) | `name`, `status` (`SCHEDULED \| LIVE \| COMPLETED`), `current_cycle`, `current_innings`, `home_team`, `away_team`, `total_runs`, `total_wickets`, `legal_balls` | `INDEX(status)` |
| `MatchSequence` | `match_sequences` | `match_id` (FK -> `matches.id`) | `last_seq` (monotonic int, never resets across cycles), `updated_at` | PK on `match_id`; `ON DELETE CASCADE` |
| `Ball` | `balls` | `id` (UUID) | `match_id`, `seq`, `cycle`, `innings`, `over_number`, `ball_in_over`, `batter`, `bowler`, `runs`, `extras`, `total_runs`, `extra_type`, `wicket`, `legal`, `commentary`, `created_at` | `UNIQUE(match_id, seq)`, `INDEX(match_id, cycle, innings, seq)`, `INDEX(match_id, cycle, innings, over_number)`, `INDEX(match_id, created_at)` |
| `Over` | `overs` | `id` (UUID) | `match_id`, `cycle`, `innings`, `over_number`, `status` (`UPCOMING \| IN_PROGRESS \| COMPLETED`), `total_runs`, `legal_balls`, `started_at`, `completed_at`, `scored_at` | `UNIQUE(match_id, cycle, innings, over_number)`, `INDEX(match_id, cycle, innings, status)` |
| `Prediction` | `predictions` | `id` (UUID) | `match_id`, `user_id`, `cycle`, `innings`, `over_number` (0-based), `bucket` (`0-5 \| 6-10 \| 11+`), `points_awarded`, `actual_runs`, `actual_bucket`, `is_correct`, `scored_at` | `UNIQUE(user_id, match_id, cycle, innings, over_number)`, `INDEX(match_id, cycle, innings, over_number)`, `INDEX(match_id, user_id)` |
| `ChatMessage` | `chat_messages` | `id` (UUID) | `match_id`, `user_id`, `text`, `moderation_provider`, `created_at` | `INDEX(match_id, created_at)`, `INDEX(match_id, user_id, created_at)` |
| `CommentaryJob` | `commentary_jobs` | `id` (UUID) | `match_id`, `ball_id`, `seq`, `status` (`PENDING \| PROCESSING \| COMPLETED \| FAILED`), `attempts`, `max_attempts`, `last_error`, `provider`, `commentary`, `next_attempt_at`, `locked_at`, `completed_at` | `UNIQUE(ball_id)`, `UNIQUE(match_id, seq)`, `INDEX(status, next_attempt_at)` |
| `AiDailyUsage` | `ai_daily_usage` | `usage_date` (`YYYY-MM-DD`) | `total_requests`, `commentary_requests`, `interactive_requests`, `moderation_requests`, `ask_requests`, `circuit_state`, `circuit_reason`, `circuit_open_until`, `updated_at` | PK on `usage_date` |

**Enums:** `Role` (`FAN`, `ADMIN`), `MatchStatus` (`SCHEDULED`, `LIVE`, `COMPLETED`), `ExtraType` (`NONE`, `WIDE`, `NO_BALL`, `BYE`, `LEG_BYE`), `OverStatus` (`UPCOMING`, `IN_PROGRESS`, `COMPLETED`), `PredictionBucket` (`0-5`, `6-10`, `11+`), `CommentaryJobStatus` (`PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`).

---

## 3. Core Engineering Flows

### 3.1 Authentication & Role Enforcement
- Public `POST /api/auth/signup` hashes passwords with `bcryptjs` (`BCRYPT_ROUNDS`, default `12`) and **always** assigns `Role.FAN` (any client-supplied `role` is ignored).
- `POST /api/auth/login` verifies credentials and returns a signed HS256 JWT (`JWT_SECRET`, default expiry `1h`) plus `{ id, name, email, role }` with lowercase public role strings (`"fan" | "admin"`).
- `authenticate` verifies Bearer JWTs; `requireRole(Role.FAN | Role.ADMIN)` enforces RBAC (`401` unauthenticated, `403` wrong role).
- Frontend keeps the token in memory mirrored to `sessionStorage`, re-validates on page load via `GET /api/auth/me`, and clears it immediately on logout or HTTP `401`.
- Optional admin bootstrap occurs strictly via `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `backend/prisma/seed.ts`.

### 3.2 Ball Ingestion, Transactional Persistence, & Sequence Allocation
Inside `BallsRepository.commitBallAndUpdateMatch` (single PostgreSQL transaction, canonical lock order):
1. `SELECT id, current_cycle FROM matches WHERE id = $1 FOR UPDATE`.
2. Atomically upsert/increment `match_sequences.last_seq` (`+1`). `last_seq` is strictly monotonic and never resets across innings or demo cycles.
3. Upsert `overs` for `(matchId, activeCycle, innings, overNumber)` and transition `UPCOMING -> IN_PROGRESS -> COMPLETED` (on 6th legal ball or innings completion).
4. Insert `balls` row with `seq`, `cycle`, `innings`, `overNumber` (0-based), `ballInOver`, `runs`, `extras`, `totalRuns`, `extraType`, `wicket`, `legal`, and initial deterministic commentary.
5. Insert durable `PENDING` `commentary_jobs` row linked to `ball.id` and `(matchId, seq)`.
6. If the over completed, invoke `scoreCompletedOverPredictions` inside the same transaction.
7. Update `matches` scoreboard totals (and cycle/innings rollover on innings 2 completion).

### 3.3 Scoreboard Calculation
- Computed purely with integer arithmetic on `legalBalls`: `overs = "${Math.floor(legalBalls / 6)}.${legalBalls % 6}"`, `runRate = legalBalls === 0 ? 0 : round((totalRuns * 6) / legalBalls, 2)`.
- `WIDE` and `NO_BALL` deliveries add extras/runs without incrementing `legalBalls`; `BYE`, `LEG_BYE`, and regular deliveries increment `legalBalls`.

### 3.4 WebSocket Fan-Out & Race-Safe Reconnect Replay
Endpoint: `WS /ws?matchId=<id>&since=<seq>` (handled by `ws.server.ts` + `ws.hub.ts`).
1. Validate `matchId` (close `4000`), `since` (`4001`), and match existence (`4004`).
2. Register the socket in room `matchId` in **`REPLAY` mode** *before* querying PostgreSQL, so deliveries committed concurrently are appended to `client.replayBuffer` instead of lost.
3. Read `highWaterMark = match_sequences.last_seq`. Replay persisted rows with `since < seq <= highWaterMark` in ascending order, advancing `client.lastSentSeq`.
4. Drain `client.replayBuffer` sorted by `seq`, skipping `seq <= lastSentSeq` (deduplication). If a gap exists (`event.seq > lastSentSeq + 1`), query PostgreSQL for the missing range before forwarding `event`.
5. Transition socket to **`LIVE` mode**. Subsequent committed `ball` events broadcast immediately to live sockets; `commentary` and `chat` events multiplex on the same socket without mutating `lastSentSeq`.
6. Ping/pong heartbeat terminates stale sockets; slow consumers exceeding `WS_MAX_BUFFERED_AMOUNT_BYTES` (`1 MiB`) or `WS_MAX_REPLAY_BUFFER` (`1000`) are closed with code `1013` so they reconnect cleanly with their latest `seq`.

### 3.5 Demo Simulator & Single-Owner Lock
- `MatchSimulatorService` targets `SIMULATOR_MATCH_ID` (`demo`) and acquires a PostgreSQL **session-level advisory lock** (`pg_try_advisory_lock(hashtext(...))`) on a dedicated `pg.Client` connection (`simulator.lock.ts`).
- Requires a **direct** PostgreSQL connection (not transaction-pooled PgBouncer) so the lock remains bound to the session.
- `POST /api/matches/:id/simulate` (`ADMIN` only, strict Zod schema accepting `{ count?: 1..6 }`) routes through the same canonical scoring pipeline.

### 3.6 Prediction Locking, Scoring, & Leaderboard
- `POST /api/matches/:id/predictions` (`FAN` only) locks `matches FOR UPDATE`, enforces `innings >= currentInnings` and over not yet started (`UPCOMING`), and inserts `(userId, matchId, cycle, innings, overNumber)` (unique constraint -> `409` on duplicate).
- Bucket scoring (`predictions.scoring.ts`): `10` points exact bucket (`0-5`, `6-10`, `11+`), `3` points immediately adjacent, `0` otherwise. Actual runs include extras.
- Double-scoring prevention: checks both `over.scored_at IS NULL` and `prediction.scored_at IS NULL` inside the ball-commit transaction.
- Leaderboard (`leaderboard.service.ts`) computes rankings directly from persisted rows with deterministic tie-breaking: `totalPoints DESC`, `correctPredictions DESC`, `totalPredictions ASC`, `userId ASC`.

### 3.7 Fan Chat Rate Limiting & Moderation
1. Authenticated `FAN` only; sender identity comes strictly from the JWT.
2. **Moderation before persistence/broadcast:**
   - Deterministic abuse rules (`FALLBACK_RULES`) always run first as a safety floor (`422 MODERATION_REJECTED`).
   - Short clearly benign cricket cheers (`rule-safe-fastpath`) bypass LLM calls to conserve daily quota.
   - When `AI_PROVIDER=gemini` is configured, contextual JSON classification runs via `GeminiProvider`. On timeout/quota/unavailable, ambiguous or obfuscated patterns **fail closed** (`422 fail-closed-fallback`), while non-ambiguous messages use rule fallback.
3. **Race-safe sliding-window rate limit:** Transaction acquires `pg_advisory_xact_lock(hashtext('chat_rl_' || matchId || '_' || userId))` and counts rows in `chat_messages` within the last `10s`; the 6th message returns HTTP `429 RATE_LIMIT_EXCEEDED` with `Retry-After` header.
4. `chat` WebSocket event is broadcast only after PostgreSQL commits.

### 3.8 Asynchronous AI Commentary Worker
- Runs outside the critical ball-commit path so LLM latency never blocks live delivery broadcasts.
- Claims `PENDING` (or stale `PROCESSING` > `60s`) rows in `commentary_jobs` using `FOR UPDATE SKIP LOCKED`.
- Supports batching (`COMMENTARY_BATCH_SIZE=100`, `COMMENTARY_MAX_BATCH_WAIT_MS=270000`) to fit within free-tier daily request caps.
- Validates returned JSON array completeness per `seq`, rejecting duplicates and retrying missing entries with backoff.
- When `AI_PROVIDER=none` (current production state), writes grounded deterministic template commentary marked `provider = "deterministic-fallback"` in `commentary_jobs` and broadcasts `{ type: "commentary", matchId, seq, commentary }`.

### 3.9 Grounded Ask the Match
Pipeline: `Question -> Intent Classification -> PostgreSQL Query -> Verified Facts -> Optional Phrasing & Number Check`.
- Unsupported, career/external, predictive, and prompt-injection queries return `{ grounded: false, intent: "UNSUPPORTED", provider: "grounded-refusal" }` without calling an LLM.
- Supported intents (`TOP_SCORER`, `TOTAL_RUNS`, `TOTAL_WICKETS`, `RUN_RATE`, `LAST_OVER`, `CURRENT_BATTER`, `CURRENT_BOWLER`, `BOUNDARIES`, `SIXES`) query `balls` strictly scoped to `currentCycle` + `currentInnings`.
- Optional Gemini phrasing applies only to `LAST_OVER` when configured; `containsUnexpectedNumbers()` rejects any answer containing digits absent from `facts` and falls back to the deterministic answer.

### 3.10 AI Quota Management & Fallback
- `AiRateLimiter`: in-memory sliding-window RPM cap (`AI_MAX_RPM=15`, `AI_INTERACTIVE_RESERVE_RPM=4`) giving priority to moderation > Ask > background commentary.
- `AiBudgetService`: persistent PostgreSQL counters (`ai_daily_usage`) enforcing atomic row-locked limits (`450` global, `350` commentary, `100` interactive, `50` safety reserve) plus a persistent circuit breaker (`CLOSED` / `OPEN`) for `DAILY_QUOTA_EXHAUSTED`, `RATE_LIMITED`, `AUTH_ERROR`, `MODEL_ERROR`, and `PROVIDER_OUTAGE`.

---

## 4. Engineering Trade-offs (Implemented vs. Deferred)

| Decision | Why Selected | Trade-off / Limitation |
| --- | --- | --- |
| **PostgreSQL + Prisma 6** | Strong ACID transactions, row locks (`FOR UPDATE`), advisory locks, unique constraints, and `SKIP LOCKED` eliminate separate Redis/queue infrastructure for a zero-budget build. | Single database handles OLTP scoring, chat rate checks, replay reads, and commentary job polling. |
| **Native WebSockets (`ws`)** | Direct match with required `/ws?matchId=<id>&since=<seq>` protocol, low overhead, explicit close codes, and zero Socket.IO protocol bloat. | Must implement room management, heartbeats, backpressure, and replay manually. |
| **Autonomous DB-backed simulator** | Keeps `demo` match continuously alive without external paid cricket feeds. | Advisory lock requires a direct (non-pooled) DB session; `render.yaml` is now configured to `2500ms` (`<= 3000ms` requirement). |
| **Single Render instance (`numInstances: 1`)** | Fits zero-budget free tier and avoids cross-node pub/sub complexity. | Single point of failure; free tier spins down after ~15 min inactivity (30–50s cold start). |
| **In-memory `WebSocketHub`** | Zero external dependencies and sub-millisecond local fan-out for dozens/hundreds of clients. | Cannot fan out across multiple backend replicas without Redis Pub/Sub or equivalent broker. |
| **Commit-to-broadcast window** | Broadcasting immediately after DB commit avoids sending phantom balls on rollback. | If the process crashes between DB commit and `wsHub.broadcast()`, connected clients miss that live push until reconnect/gap recovery (acceptable for now because clients reconcile via `GET /balls?since=<seq>`). A **transactional outbox** is a future improvement. |
| **Batched Gemini worker (`100` balls/batch)** | Fits free-tier 15 RPM / 500 RPD ceilings at ₹0 budget. | Adds minutes of commentary latency when live Gemini is enabled; current production runs `AI_PROVIDER=none` (deterministic fallback). |
| **No `provider` field on `BallDTO` / WS `commentary`** | Keeps wire contract minimal. | Frontend cannot distinguish live Gemini commentary from deterministic fallback per ball (only global status via `GET /api/ai/status`). |

---

## 5. Scaling to 100,000 Simultaneous Fans (Proposed Future Architecture)

> **Status:** None of the components in this section are implemented today. They represent the evolution path beyond the current single-instance zero-budget deployment.

### What Breaks First at 100,000 Fans
1. **Single-process memory & file descriptors / CPU** on Render Free Tier (`512 MB` RAM, shared vCPU): 100k TLS WebSocket connections plus JSON serialization inside one Node.js event loop will exhaust memory and saturate CPU long before PostgreSQL hits write limits.
2. **Event-loop broadcast stalls:** Serializing `JSON.stringify(event)` 100k times per ball blocks heartbeats, HTTP requests, and DB callbacks.
3. **Reconnect thundering herd:** After a deploy or drop, 100k simultaneous `GET /api/matches/:id/balls?since=...` + WS replay queries will saturate PostgreSQL connections (Neon free tier has tight connection limits).
4. **Commit-to-broadcast gap:** Without a durable outbox/relay, an instance restart can leave clients temporarily out of sync.

### Proposed Evolution

```mermaid
flowchart LR
    Fans["100,000 Fans"] --> LB["Anycast / L7 Load Balancer\n(TLS termination + Sticky WS)"]
    LB --> GW1["WS Gateway 1"]
    LB --> GW2["WS Gateway 2"]
    LB --> GWN["WS Gateway N\n(Pre-serialized payloads)"]
    LB --> API["Stateless REST API Pool"]

    API --> PgB["PgBouncer / Connection Pooler"]
    PgB --> Primary[("PostgreSQL Primary\n(Writes + Transactional Outbox)")]
    PgB --> Replicas[("Read Replicas\n(History / Leaderboard)")]

    Primary --> Relay["Outbox Relay Worker\n(Debezium / Polling Publisher)"]
    Relay --> Redis["Redis Cluster / Pub-Sub\n+ Hot Replay Ring Buffer"]
    Redis --> GW1
    Redis --> GW2
    Redis --> GWN
```

- **Horizontal WebSocket Gateways:** Run stateless WS fan-out tiers (or edge/Go/Rust/Node cluster processes), each holding ~5k–10k connections with pre-serialized JSON buffers shared across subscribers in a match room (`ws.send(buf)` once per payload build).
- **Redis Pub/Sub / Streams:** Decouple match write services from WS gateways so every gateway receives every committed `ball`, `commentary`, and `chat` event.
- **Transactional Outbox:** Write outbound events into an `outbox_events` table inside the same scoring transaction; a relay publishes to Redis Streams with at-least-once delivery and idempotent `seq` deduplication on gateways/clients.
- **Database Connection Management:** Route stateless REST reads/writes through PgBouncer transaction pooling (keeping the simulator's advisory lock or leader election on a dedicated direct session or Redis/etcd lease), and serve `GET /balls`, `GET /leaderboard`, and `GET /chat` from read replicas.
- **Replay Optimization:** Cache the last 500–2,000 deliveries per active match in Redis Streams/Sorted Sets and CDN-cache immutable historical over pages; jitter client reconnect backoff to prevent thundering herds.
- **Load Balancing & Backpressure:** Terminate TLS at an L7 load balancer with tuned idle timeouts and keep-alives; enforce per-socket `bufferedAmount` drop thresholds, per-IP connection rate limits, and graceful rolling drains (staggered `1001` close frames).
- **Monitoring & Observability:** Emit OpenTelemetry metrics/traces (`ws_connections_active`, `ball_commit_to_fanout_ms` p50/p95/p99, `replay_buffer_overflows`, `db_pool_wait_ms`, `outbox_lag_ms`, AI budget/circuit state) with alerting on latency > 1s and error-budget burn.
