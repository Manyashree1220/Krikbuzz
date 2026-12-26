# KrikBuzz Live — Architecture (Stage 1 + Stage 2)

## 1. System Architecture

```mermaid
flowchart LR
    Client["Web / Mobile Client"] -->|REST| Express["Express 5 API"]
    Client -->|WebSocket /ws| WSS["Native ws Server"]

    Express --> Auth["Auth & RBAC"]
    Express --> Matches["Matches / Balls"]
    Express --> Pred["Predictions & Leaderboard"]
    Express --> Chat["Chat + Moderation + Rate Limiter"]
    Express --> Ask["Ask the Match (Grounded RAG)"]
    Express --> SimCtrl["Admin Simulate Endpoint"]

    Sim["Autonomous Demo Simulator\n(pg_try_advisory_lock)"] -->|Tx Commit| DB[("PostgreSQL 16")]
    SimCtrl -->|Same Scoring/Tx Pipeline| DB
    Sim -->|1. ball event| Hub["WebSocket Hub"]
    Chat -->|2. chat event after commit| Hub
    Worker["Durable Commentary Worker\n(FOR UPDATE SKIP LOCKED)"] <-->|Claim & Persist| DB
    Worker -->|3. commentary event| Hub
    Worker -.->|Optional LLM Call| AI["OpenAI-Compatible Provider"]
    Chat -.->|Optional Moderation Call| AI
    Ask -.->|Verified Facts Only| AI

    Pred --> DB
    Chat --> DB
    Ask --> DB
    Matches --> DB
    Auth --> DB
    Hub -->|Ball Replay / Gap Backfill| DB
```

## 2. Database Schema & Constraints

Stage 1 tables (`users`, `matches`, `match_sequences`, `balls`) are extended non-destructively in migration `20261226113231_stage2_features`:

- **`matches`**: includes `current_cycle` (default `1`), incremented on innings-2 completion so simulation cycles never collide while `match_sequences.last_seq` increases monotonically forever.
- **`balls`**: tagged with `cycle` (default `1`), indexed on `(match_id, cycle, innings, seq)` and `(match_id, cycle, innings, over_number)`.
- **`overs`**: `UNIQUE(match_id, cycle, innings, over_number)`, `status` (`UPCOMING | IN_PROGRESS | COMPLETED`), `total_runs` (includes extras), `legal_balls`, `started_at`, `completed_at`, `scored_at` (idempotency guard).
- **`predictions`**: `UNIQUE(user_id, match_id, cycle, innings, over_number)`, `bucket` (`0-5 | 6-10 | 11+`), `points_awarded`, `actual_runs`, `actual_bucket`, `is_correct`, `scored_at`.
- **`chat_messages`**: `match_id`, `user_id`, `text`, `moderation_provider`, `created_at`, indexed on `(match_id, user_id, created_at)` for fast sliding-window rate checks.
- **`commentary_jobs`**: `ball_id UNIQUE`, `UNIQUE(match_id, seq)`, `status` (`PENDING | PROCESSING | COMPLETED | FAILED`), `attempts`, `max_attempts`, `last_error`, `provider`, `commentary`, `next_attempt_at`, `locked_at`, `completed_at`.

## 3. Canonical Lock Order & Race Safety

Every transaction that touches match scoring or predictions acquires locks in a **strictly identical order** to eliminate deadlocks:

1. `matches` (`SELECT ... FOR UPDATE`)
2. `match_sequences`
3. `overs`
4. `balls`
5. `commentary_jobs`
6. `predictions`

### Prediction Submission vs. Over Start
- `POST /api/matches/:id/predictions` locks `matches FOR UPDATE`, checks `innings >= current_innings` and `over.status === UPCOMING`, then inserts the prediction (unique constraint prevents duplicate concurrent submissions → HTTP `409`).
- `BallsRepository.commitBallAndUpdateMatch` locks `matches FOR UPDATE`, atomically transitions the over `UPCOMING → IN_PROGRESS` before inserting the first delivery, and transitions to `COMPLETED` on the 6th legal ball (or innings end).
- Simultaneous prediction submission and first delivery serialize cleanly: either the prediction commits first (`201`) or the over transitions first and the prediction rejects (`409`).

### Double-Scoring Prevention
When an over transitions to `COMPLETED`, `scoreCompletedOverPredictions` runs inside the same commit transaction and checks BOTH `over.scoredAt IS NULL` AND `prediction.scoredAt IS NULL` (`updateMany`), then stamps `over.scoredAt = NOW()`. A completed over can never be scored twice.

### Leaderboard Calculation
Derived safely from persisted `predictions` with deterministic tie-breaking:
1. `totalPoints DESC`
2. `correctPredictions DESC`
3. `totalPredictions ASC` (higher accuracy efficiency wins ties)
4. `userId ASC` (strictly deterministic)

## 4. Realtime Fan Chat: Moderation & Race-Safe Rate Limiting

1. **Authentication:** Verified JWT with `FAN` role required; client-supplied `userId`/`name` are ignored.
2. **Moderation BEFORE persistence:**
   - Deterministic rule-based filter always runs first as a safety floor (blocks profanity, slurs, harassment, threats, and scams with HTTP `422` even during AI provider outages or timeouts).
   - If an AI provider is configured, an additional contextual JSON classification runs with `AI_TIMEOUT_MS`. On timeout or invalid schema, moderation safely falls back to the rule verdict.
   - Rejected messages are never stored or broadcast.
3. **Race-Safe Rate Limit (5 messages / 10 seconds):**
   - Inside a PostgreSQL transaction, `SELECT pg_advisory_xact_lock(hashtext('chat_rl_' || matchId || '_' || userId))` serializes simultaneous requests from the same user in the same match.
   - Counts rows in `chat_messages` within the last 10 seconds; rejects with HTTP `429` if `count >= 5`.
   - 10 concurrent requests from one user strictly produce `5 × 201` and `5 × 429`.
4. **Broadcast After Commit:** WebSocket `{ type: "chat", message: { id, userId, name, text, createdAt } }` is emitted only after the PostgreSQL transaction commits.

## 5. AI Provider Abstraction & Failure Recovery

`src/modules/ai/ai.provider.ts` defines a provider-agnostic `AiProvider` interface:
- **`OpenAiCompatibleProvider`**: Uses native Node 24 `fetch` with `AbortController` timeout (`AI_TIMEOUT_MS`), bounded exponential backoff retries for HTTP `429` / `5xx` / transient network errors, strict Zod response validation, and secret-safe structured logging (API keys are never logged).
- **`UnconfiguredAiProvider`**: Returned when `AI_PROVIDER=none` or `AI_API_KEY` is empty; explicitly reports `configured: false` so the application never pretends live AI is active.

## 6. Durable Batched AI Commentary Worker & Shared Rate Limiter

- Every ball committed by `BallsRepository.commitBallAndUpdateMatch` transactionally inserts a `PENDING` `CommentaryJob` (unique per `ballId` and `(matchId, seq)`).
- Live `ball` events broadcast **immediately** after commit — AI latency never enters the critical ball path.
- **Shared Priority Rate Limiter (`AiRateLimiter`):** Enforces a configurable global sliding-window cap (`AI_MAX_RPM`, default `14`) with reserved headroom (`AI_INTERACTIVE_RESERVE_RPM`, default `4`). Priority order: **1. Chat moderation → 2. Interactive Ask the Match → 3. Background commentary**.
- **Batched Generation (`COMMENTARY_BATCH_SIZE=4`):** `CommentaryWorker` claims up to 4 pending (or stale `PROCESSING` > `60s`) jobs via `FOR UPDATE SKIP LOCKED`, requests one JSON array `[{"seq","commentary"}]`, strictly validates that every `seq` is present exactly once, persists & broadcasts independently per ball, and retries only missing/duplicate/failed entries with backoff.
- Budgeted throughput under 14 RPM / 4 reserved: `10 commentary calls/min × 4 balls/call = 40 jobs/min` (exceeds the `24 balls/min` simulator rate).
- Without live AI credentials, the worker produces deterministic single-sentence grounded commentary marked `provider: "deterministic-fallback"`.

## 7. Ask the Match Grounding Strategy

Pipeline: `Question → Intent Classification → PostgreSQL Query → Verified Facts → Answer Validation`

- Unsupported / career / external / predictive / prompt-injection queries are rejected before querying or invoking AI (`grounded: false`, `provider: "grounded-refusal"`).
- Supported intents (`TOP_SCORER`, `TOTAL_RUNS`, `TOTAL_WICKETS`, `RUN_RATE`, `LAST_OVER`, `CURRENT_BATTER`, `CURRENT_BOWLER`, `BOUNDARIES`, `SIXES`) compute verified numbers strictly from PostgreSQL.
- Numerical answers are served deterministically from DB facts. When AI phrasing is used for narrative summaries (`LAST_OVER` with live credentials), any output introducing numbers absent from `facts` is rejected and replaced by the deterministic answer.

## 8. WebSocket Event Multiplexing

`/ws?matchId=<id>&since=<seq>` supports three event types scoped strictly by `matchId`:
- **`ball`**: Participates in the race-safe replay buffer, high-water mark fetch, ascending order drain, gap backfill, and `lastSentSeq` deduplication.
- **`commentary`**: Broadcast asynchronously from `CommentaryWorker` without altering `lastSentSeq` or blocking ball replay.
- **`chat`**: Broadcast after moderation + rate-limit + DB commit without altering `lastSentSeq` or blocking ball replay.

## 9. Controlled Admin Simulation Endpoint

`POST /api/matches/:id/simulate` requires a verified JWT with `ADMIN` role (`401` unauthenticated, `403` fan). Uses strict Zod validation (`{ count?: 1..6 }`) rejecting unknown scoreboard fields, executes finite controlled ticks through the same `MatchSimulatorService.simulateSingleBall` pipeline, and never spawns an additional infinite simulator loop.

## 10. Known Limitations

- WebSocket fan-out is single-node in-memory (`WebSocketHub`); Redis Pub/Sub / horizontal scaling is deferred to a future milestone.
- `over` numbers in `POST /api/matches/:id/predictions` are 0-based (`0..19`) to match `balls.over_number`.
- Chat history retrieval endpoint (`GET /api/matches/:id/chat`) is not required by this milestone; messages are persisted in `chat_messages` and delivered live over WebSocket.
- When no live `AI_API_KEY` is configured, AI features operate cleanly via explicitly labeled deterministic fallbacks; live LLM verification requires supplying credentials in `.env`.
- Demo simulator cycles innings `1 → 2 → 1` indefinitely while `match_sequences.last_seq` strictly increases forever.
