# KrikBuzz Live — Backend API Contract

> **Base HTTP URL (local Docker):** `http://localhost:4000`  
> **Base WebSocket URL (local Docker):** `ws://localhost:4000/ws`  
> **Content-Type:** `application/json` (body limit: `100kb`)  
> **Authentication Header:** `Authorization: Bearer <jwt>`

---

## Standard Error Format

All error responses (`4xx` / `5xx`) use a uniform JSON envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request data",
    "details": [
      { "field": "email", "message": "Invalid email address" }
    ]
  }
}
```

Common error codes: `BAD_REQUEST` (`400`), `VALIDATION_ERROR` (`400`), `INVALID_JSON` (`400`), `UNAUTHORIZED` (`401`), `FORBIDDEN` (`403`), `NOT_FOUND` (`404`), `CONFLICT` (`409`), `MODERATION_REJECTED` (`422`), `RATE_LIMIT_EXCEEDED` (`429`), `INTERNAL_SERVER_ERROR` (`500`).

---

## Key Conventions

1. **Roles:** Database stores `FAN | ADMIN`. Public API responses return lowercase `"fan" | "admin"`.
2. **Prediction Over Numbering (CRITICAL):** `over` is **0-based (`0..19`)**, matching `ball.over` and `ball.overNumber`:
   - 1st over (balls `0.1`–`0.6`) → `over: 0`
   - 2nd over (balls `1.1`–`1.6`) → `over: 1`
   - 6th over (balls `5.1`–`5.6`) → `over: 5`
   - 20th over (balls `19.1`–`19.6`) → `over: 19`
3. **Global Ball Sequence (`seq`):** Strictly increasing positive integer per match (`1, 2, 3, ...`), persisted in `match_sequences.last_seq`. Never resets across innings or demo cycles.
4. **Demo Cycle (`currentCycle`):** Starts at `1`. When innings 2 completes, `currentCycle` increments (`2, 3, ...`), `currentInnings` resets to `1`, and `seq` keeps incrementing.
5. **Overs Notation:** String using integer math only (`legalBalls = 51` → `"8.3"`).

---

## 1. Health Check

### `GET /api/health`
- **Auth:** Public (excluded from rate limit & request logs)
- **Response `200 OK` (exact):**
```json
{
  "status": "ok"
}
```

### `GET /api/ai/status`
- **Auth:** Public (secret-free — never returns API keys or raw credentials)
- **Response `200 OK`:** Returns active provider/model, persistent daily request budget (`450` global / `350` commentary / `100` interactive / `50` safety reserve), circuit breaker state/reason/openUntil, RPM limiter snapshot, and commentary queue metrics (`pending`, `processing`, `completed`, `failed`, `batchSize`, `expectedDelaySeconds`, `status`).

---

## 2. Authentication

### `POST /api/auth/signup`
- **Auth:** Public (always assigns role `"fan"`; any client-supplied `role` is ignored)
- **Request:**
```json
{
  "email": "fan@example.com",
  "password": "securepassword",
  "name": "Fan Name"
}
```
  - `name`: 2–100 chars (trimmed)
  - `email`: valid email, max 255 chars (trimmed & lowercased)
  - `password`: 8–128 chars
- **Response `201 Created`:**
```json
{
  "token": "<jwt>",
  "user": {
    "id": "uuid",
    "name": "Fan Name",
    "email": "fan@example.com",
    "role": "fan"
  }
}
```
- **Errors:** `400` validation error, `409` duplicate email, `429` auth rate limit.

### `POST /api/auth/login`
- **Auth:** Public
- **Request:**
```json
{
  "email": "fan@example.com",
  "password": "securepassword"
}
```
- **Response `200 OK`:**
```json
{
  "token": "<jwt>",
  "user": {
    "id": "uuid",
    "name": "Fan Name",
    "email": "fan@example.com",
    "role": "fan"
  }
}
```
- **Errors:** `400` validation error, `401` `"Invalid email or password"`, `429` auth rate limit.

### `GET /api/auth/me`
- **Auth:** Bearer JWT (`fan` or `admin`)
- **Response `200 OK`:**
```json
{
  "user": {
    "id": "uuid",
    "name": "Fan Name",
    "email": "fan@example.com",
    "role": "fan"
  }
}
```
- **Errors:** `401` missing/invalid/expired JWT.

---

## 3. Matches & Balls

### `GET /api/matches`
- **Auth:** Public
- **Response `200 OK`:**
```json
{
  "matches": [
    {
      "id": "demo",
      "name": "Mumbai Strikers vs Bengaluru Challengers (Live Demo)",
      "status": "LIVE",
      "currentCycle": 2,
      "currentInnings": 2,
      "homeTeam": "Mumbai Strikers",
      "awayTeam": "Bengaluru Challengers",
      "totalRuns": 18,
      "totalWickets": 0,
      "legalBalls": 9,
      "overs": "1.3",
      "runRate": 12,
      "lastSeq": 1078,
      "createdAt": "2026-12-26T11:29:15.636Z"
    }
  ]
}
```

### `GET /api/matches/:id`
- **Auth:** Public
- **Response `200 OK`:** `{ "match": { ...MatchDTO } }`
- **Errors:** `404` match not found.

### `POST /api/matches`
- **Auth:** Bearer JWT (**`admin` only**)
- **Request:**
```json
{
  "id": "ind-aus-t20",
  "name": "India vs Australia T20",
  "homeTeam": "India",
  "awayTeam": "Australia",
  "status": "SCHEDULED"
}
```
- **Response `201 Created`:** `{ "match": { ...MatchDTO } }`
- **Errors:** `400` validation, `401` unauth, `403` fan, `409` duplicate ID.

### `GET /api/matches/:id/balls?since=<seq>`
- **Auth:** Public
- **Query Params:** `since` (optional non-negative integer, defaults to `0`).
- **Behavior:** Returns every committed delivery with `seq > since`, sorted ascending by `seq` (internally cursor-paginated in chunks of 500).
- **Response `200 OK`:**
```json
{
  "balls": [
    {
      "id": "uuid",
      "matchId": "demo",
      "seq": 1078,
      "cycle": 2,
      "innings": 2,
      "over": 1,
      "overNumber": 1,
      "ballInOver": 3,
      "batter": "V. Kohli",
      "bowler": "J. Bumrah",
      "runs": 4,
      "extras": 0,
      "totalRuns": 4,
      "extraType": "NONE",
      "wicket": false,
      "legal": true,
      "commentary": "J. Bumrah bowls to V. Kohli, and it is driven away for four runs.",
      "createdAt": "2026-12-26T12:14:20.000Z"
    }
  ]
}
```
- **Errors:** `400` invalid `since`, `404` match not found.

---

## 4. Predictions & Leaderboard

### `GET /api/matches/:id/predictions`
- **Auth:** Bearer JWT (**`fan` only**; `admin` receives `403`, unauthenticated receives `401`)
- **Behavior:** Returns the next eligible upcoming over (`target`, 0-based `over`) and the authenticated fan's persisted predictions for this match (`mine`, ordered newest first, up to 50 rows).
- **Response `200 OK`:**
```json
{
  "target": {
    "cycle": 2,
    "innings": 2,
    "over": 2,
    "status": "open"
  },
  "mine": [
    {
      "id": "uuid",
      "matchId": "demo",
      "userId": "uuid",
      "cycle": 2,
      "innings": 2,
      "over": 1,
      "bucket": "6-10",
      "pointsAwarded": null,
      "actualRuns": null,
      "actualBucket": null,
      "isCorrect": null,
      "scoredAt": null,
      "createdAt": "2026-12-26T12:14:20.000Z"
    }
  ]
}
```
- **Errors:** `401` unauth, `403` admin, `404` match not found.

### `POST /api/matches/:id/predictions`
- **Auth:** Bearer JWT (**`fan` only**; `admin` receives `403`)
- **Request:**
```json
{
  "innings": 1,
  "over": 5,
  "bucket": "6-10"
}
```
  - `cycle` (optional integer ≥ 1): defaults to the match's `currentCycle`.
  - `innings`: `1` or `2`.
  - `over`: `0..19` (**0-based**; must be `UPCOMING`).
  - `bucket`: `"0-5"` | `"6-10"` | `"11+"`.
- **Scoring:** `10` pts exact bucket, `3` pts immediately adjacent bucket, `0` pts otherwise. Actual over total includes extras. Auto-scored atomically when over completes (`idempotent`, never double-scored).
- **Response `201 Created`:**
```json
{
  "prediction": {
    "id": "uuid",
    "matchId": "demo",
    "userId": "uuid",
    "cycle": 2,
    "innings": 1,
    "over": 5,
    "bucket": "6-10",
    "pointsAwarded": null,
    "actualRuns": null,
    "actualBucket": null,
    "isCorrect": null,
    "scoredAt": null,
    "createdAt": "2026-12-26T12:14:20.000Z"
  }
}
```
- **Errors:** `400` invalid body/bucket, `401` unauth, `403` admin, `404` match not found, `409` duplicate prediction or over/innings/cycle already started/completed.

### `GET /api/matches/:id/leaderboard`
- **Auth:** Public
- **Optional Query Param:** `?cycle=<positive-int>` (filters leaderboard to a specific cycle; omit for cumulative match standings).
- **Deterministic Ranking:** `totalPoints DESC`, `correctPredictions DESC`, `totalPredictions ASC`, `userId ASC`.
- **Response `200 OK`:**
```json
{
  "matchId": "demo",
  "leaderboard": [
    {
      "rank": 1,
      "userId": "uuid",
      "name": "Alice",
      "totalPoints": 10,
      "correctPredictions": 1,
      "totalPredictions": 1
    }
  ]
}
```
- **Errors:** `400` invalid `cycle`, `404` match not found.

---

## 5. Realtime Fan Chat

### `GET /api/matches/:id/chat?limit=<n>`
- **Auth:** Public
- **Query Param:** `limit` (optional `1..200`, default `50`).
- **Response `200 OK` (ascending chronologically):**
```json
{
  "messages": [
    {
      "id": "uuid",
      "userId": "uuid",
      "name": "Fan Name",
      "text": "What a brilliant six!",
      "createdAt": "2026-12-26T12:14:20.000Z"
    }
  ]
}
```
- **Errors:** `400` invalid `limit`, `404` match not found.

### `POST /api/matches/:id/chat`
- **Auth:** Bearer JWT (**`fan` only**; sender identity strictly from JWT, ignores client-supplied `userId`/`name`)
- **Limits & Moderation:**
  - `text`: trimmed non-empty string, max `500` chars (`CHAT_MAX_MESSAGE_LENGTH`).
  - Rate limit: **5 messages per user per match per 10 seconds** (race-safe via PostgreSQL `pg_advisory_xact_lock`).
  - Moderation runs **before** persistence or broadcast. Blocked messages return `422` and are never stored or broadcast.
  - On Gemini timeout/quota error: deterministic safety floor blocks obvious abuse and fails closed (`422`) on ambiguous/obfuscated content; benign cheers allowed with `fallbackUsed: true`.
- **Request:**
```json
{
  "text": "What a brilliant six!"
}
```
- **Response `201 Created`:**
```json
{
  "message": {
    "id": "uuid",
    "userId": "uuid",
    "name": "Fan Name",
    "text": "What a brilliant six!",
    "createdAt": "2026-12-26T12:14:20.000Z"
  }
}
```
- **Errors:** `400` empty/too long, `401` unauth, `403` admin, `404` match not found, `422` `MODERATION_REJECTED`, `429` `RATE_LIMIT_EXCEEDED` (includes `Retry-After` HTTP header and `error.details.retryAfterSeconds`).

---

## 6. Ask the Match (Grounded AI)

### `POST /api/matches/:id/ask`
- **Auth:** Public
- **Request:**
```json
{
  "question": "Who is the top scorer?"
}
```
- **Supported Intents (scoped strictly to `currentCycle` + `currentInnings`):**
  `TOP_SCORER`, `TOTAL_RUNS`, `TOTAL_WICKETS`, `RUN_RATE`, `LAST_OVER`, `CURRENT_BATTER`, `CURRENT_BOWLER`, `BOUNDARIES`, `SIXES`.
- **Grounded Response `200 OK`:**
```json
{
  "answer": "In over 1, there were 12 runs and 0 wickets across 6 deliveries.",
  "intent": "LAST_OVER",
  "grounded": true,
  "provider": "gemini:gemini-3.5-flash-lite",
  "facts": {
    "matchId": "demo",
    "cycle": 2,
    "innings": 2,
    "overNumber": 1,
    "runs": 12,
    "wickets": 0,
    "deliveries": 6,
    "sequence": "1, 4, 0, 1, 2, 4"
  }
}
```
- **Unsupported / Prompt-Injection Refusal `200 OK`:**
```json
{
  "answer": "I cannot answer that because that information is not available in this match's stored data. Try asking about top scorer, total runs, wickets, run rate, current batter, current bowler, boundaries, sixes, or the last over.",
  "intent": "UNSUPPORTED",
  "grounded": false,
  "provider": "grounded-refusal"
}
```
- **Errors:** `400` validation, `404` match not found.

---

## 7. Controlled Admin Simulation

### `POST /api/matches/:id/simulate`
- **Auth:** Bearer JWT (**`admin` only**; `fan` → `403`, unauth → `401`)
- **Request (strict Zod schema — unknown scoreboard fields rejected with `400`):**
```json
{
  "count": 1
}
```
  - `count`: optional integer `1..6` (default `1`). Triggers finite ticks through the canonical scoring pipeline; never spawns an extra background loop.
- **Response `200 OK`:**
```json
{
  "matchId": "demo",
  "simulatedCount": 1,
  "balls": [ { ...BallDTO } ]
}
```
- **Errors:** `400` invalid or extra fields, `401` unauth, `403` fan, `404` match not found.

---

## 8. WebSocket Realtime Protocol

### Connection URL
```text
ws://localhost:4000/ws?matchId=demo&since=0
```
- `matchId` (required): Existing match ID.
- `since` (optional, default `0`): Last processed global `seq` integer.

### Close Codes
| Code | Meaning | Client Action |
| --- | --- | --- |
| `4000` | Missing `matchId` / malformed URL | Fix URL |
| `4001` | Invalid `since` parameter | Pass non-negative integer |
| `4004` | Match not found | Verify match ID |
| `1013` | Replay buffer cap or slow-consumer backpressure | Reconnect with latest `seq` |
| `1001` | Server shutting down gracefully | Reconnect with exponential backoff |

### Event Schemas

1. **`ball` event** (ordered, replayed from `since` with race-safe transition):
```json
{
  "type": "ball",
  "seq": 1078,
  "cycle": 2,
  "matchId": "demo",
  "innings": 2,
  "over": 1,
  "ballInOver": 3,
  "batter": "V. Kohli",
  "bowler": "J. Bumrah",
  "runs": 4,
  "extras": 0,
  "totalRuns": 4,
  "wicket": false,
  "legal": true,
  "commentary": null
}
```

2. **`commentary` event** (asynchronous, arrives separately after Gemini worker completes):
```json
{
  "type": "commentary",
  "matchId": "demo",
  "seq": 1078,
  "commentary": "J. Bumrah bowls to V. Kohli, and it is driven away for four runs."
}
```

3. **`chat` event** (broadcast strictly after moderation + rate-limit + DB commit):
```json
{
  "type": "chat",
  "message": {
    "id": "uuid",
    "userId": "uuid",
    "name": "Fan Name",
    "text": "What a brilliant six!",
    "createdAt": "2026-12-26T12:14:20.000Z"
  }
}
```

4. **`error` event** (sent immediately before closing invalid connections):
```json
{
  "type": "error",
  "code": "MATCH_NOT_FOUND",
  "message": "Match 'unknown' not found"
}
```
