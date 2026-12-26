# KrikBuzz Live — Frontend Integration Guide

This guide matches the exact implemented backend contracts in [API_CONTRACT.md](./API_CONTRACT.md).

---

## 1. Environment Configuration (Vite / React)

```env
VITE_API_BASE_URL=http://localhost:4000
VITE_WS_BASE_URL=ws://localhost:4000
```

> **Security:** Never place `GEMINI_API_KEY`, `JWT_SECRET`, or database credentials in frontend env vars. All AI calls go strictly through the backend API.

Ensure your frontend origin (e.g. `http://localhost:5173`) is listed in backend `CORS_ORIGIN`.

---

## 2. Authentication Flow & Bearer Tokens

1. **Sign up:** `POST /api/auth/signup` with `{ name, email, password }`.
   - Always creates a `"fan"` account (lowercase `user.role === "fan"`).
2. **Login:** `POST /api/auth/login` with `{ email, password }`.
3. **Store JWT:** Keep `token` in memory or `localStorage`, and attach it on authenticated requests:
   ```ts
   headers: {
     'Content-Type': 'application/json',
     Authorization: `Bearer ${token}`,
   }
   ```
4. **Restore session on reload:** Call `GET /api/auth/me` with the Bearer token. On `401`, clear stored token and prompt login.
5. **Role-gated UI:**
   - Predictions & chat endpoints require `user.role === "fan"` (`admin` receives `403`).
   - `POST /api/matches` and `POST /api/matches/:id/simulate` require `user.role === "admin"` (`fan` receives `403`).

---

## 3. Initial Match Load & REST Replay

On entering a match view (default match ID: `"demo"`):

1. Fetch `GET /api/matches` (or `GET /api/matches/demo`) for scoreboard metadata (`currentCycle`, `currentInnings`, `totalRuns`, `totalWickets`, `legalBalls`, `overs`, `runRate`, `lastSeq`).
2. Fetch recent chat history: `GET /api/matches/demo/chat?limit=50`.
3. Fetch leaderboard: `GET /api/matches/demo/leaderboard` (or `?cycle=<currentCycle>`).
4. Load missed balls if resuming from persisted `lastSeq`: `GET /api/matches/demo/balls?since=${lastSeq}`.

---

## 4. WebSocket Connection, Sequence Persistence & Reconnect Logic

1. Persist the highest processed `seq` per match in state (and optionally `localStorage.setItem('krikbuzz:lastSeq:demo', String(seq))`).
2. Connect to:
   ```ts
   const ws = new WebSocket(`${WS_BASE_URL}/ws?matchId=${matchId}&since=${lastSeq}`);
   ```
3. The backend performs a **race-safe replay-to-live transition**, guaranteeing every missed ball with `seq > since` arrives in strict ascending order with no gaps or duplicates.
4. **Client-side safety guard:** Keep a `lastSeqRef`. When a `ball` event arrives:
   - If `event.seq <= lastSeqRef.current`, ignore (idempotent safety).
   - Otherwise update `lastSeqRef.current = event.seq` and append to ball feed.
5. **On disconnect (`onclose`):**
   - If close code is `4000`, `4001`, or `4004`, do **not** retry infinitely.
   - Otherwise reconnect with exponential backoff (`500ms → 1s → 2s → max 10s`) passing the latest `since=${lastSeqRef.current}`.
   - Optionally call `GET /api/matches/${matchId}/balls?since=${lastSeqRef.current}` before reopening the socket.

---

## 5. Handling Multiplexed WebSocket Events

Switch strictly on `event.type`:

```ts
switch (event.type) {
  case 'ball':
    // event.seq, event.innings, event.over (0-based), event.ballInOver,
    // event.batter, event.bowler, event.runs, event.extras, event.totalRuns,
    // event.wicket, event.legal, event.commentary (may be null initially)
    break;

  case 'commentary':
    // Asynchronous AI commentary arrives after the ball!
    // Attach event.commentary to the existing ball matching (event.matchId, event.seq).
    break;

  case 'chat':
    // event.message: { id, userId, name, text, createdAt }
    // Deduplicate by event.message.id if also hydrating from GET /chat.
    break;

  case 'error':
    // Surface event.message gracefully
    break;
}
```

> **Note:** On `ball` events, `commentary` is often `null` initially so live scoring is never delayed by AI. Update the ball row in place when the matching `commentary` event (`event.seq`) arrives!

---

## 6. Prediction Submission & Over Numbering

- `over` is **0-based (`0..19`)**:
  - When displaying **Over 1** to users, submit `over: 0`.
  - When the scoreboard shows `overs: "1.3"`, `over: 0` is `COMPLETED`, `over: 1` is `IN_PROGRESS` (locked), and `over: 2`+ are `UPCOMING` (open for predictions).
- Valid buckets: `"0-5"`, `"6-10"`, `"11+"`.
- Handle HTTP statuses explicitly:
  - `201`: Prediction accepted.
  - `401`: Redirect/prompt login.
  - `403`: Admin accounts cannot submit fan predictions.
  - `409`: Already predicted this over OR over has already started/completed — refresh match state & show inline message.

---

## 7. Chat UX & Moderation / Rate Limit Handling

- Submit via `POST /api/matches/:id/chat` with `{ text }`.
- Do **not** optimistically insert messages permanently until `201` returns (or roll back on error), because:
  - `422 MODERATION_REJECTED`: Show moderation rejection notice; the message is **never** persisted or broadcast.
  - `429 RATE_LIMIT_EXCEEDED`: Limit is 5 messages / 10 seconds — show cooldown toast.
- When `201` returns, either deduplicate by `message.id` against the incoming WebSocket `chat` event or rely on the WebSocket broadcast.

---

## 8. Ask the Match UX

- `POST /api/matches/:id/ask` with `{ question }`.
- Expect a slight delay (~0.5–3s) when Gemini formats `LAST_OVER` narratives; show a loading indicator.
- Inspect `response.grounded`:
  - `true`: Verified answer backed by `response.facts` (`response.provider` indicates `"gemini:..."` or `"deterministic-db"`).
  - `false`: Explicit refusal (`"grounded-refusal"`) for unsupported/career/prompt-injection questions — display politely.
- Recommended quick-prompt chips matching supported intents:
  - *"Who is the top scorer?"*
  - *"How many runs have been scored?"*
  - *"How many wickets have fallen?"*
  - *"What is the current run rate?"*
  - *"What happened in the last over?"*
  - *"Who is batting?"*
  - *"Who is bowling?"*
  - *"How many boundaries have been scored?"*
  - *"How many sixes have been scored?"*

---

## 9. Common Loading & Error Handling Pattern

Read errors from `res.body.error.message` (with `res.body.error.code` for branching):

- `400` → Inline form validation feedback (`error.details` lists `{ field, message }`).
- `401` → Clear token, show login modal.
- `403` → Show permission denied message.
- `404` → Match not found state.
- `409` → Conflict (duplicate email/prediction or locked over).
- `422` → Chat moderation rejected.
- `429` → Rate limited; disable send button briefly.
- `500` → Generic retryable error banner.
