# Krikbuzz Live — Backend Integration Guide

This document describes how the Krikbuzz Live frontend integrates with the Antigravity backend, which endpoints and events are **confirmed** by the assessment brief, and which contracts remain **proposed** and require confirmation before enabling in production.

> **Production isolation:** Production builds talk to the real backend exclusively (`VITE_DATA_MODE=live`). The in-browser mock adapter is strictly gated behind `import.meta.env.DEV` and stripped from production bundles.

---

## 1. Environment Variables

Configure these in `.env.local` (development) or your hosting provider's build environment (production):

| Variable | Required | Example | Notes |
| --- | --- | --- | --- |
| `VITE_API_BASE_URL` | Yes (when `live`) | `https://api.example.com` | Origin of the REST API (no trailing slash needed). |
| `VITE_WS_BASE_URL` | Optional | `wss://api.example.com` | Derived from `VITE_API_BASE_URL` (`http`→`ws`, `https`→`wss`) when omitted. |
| `VITE_DATA_MODE` | Optional | `live` or `mock` | Defaults to `mock` in dev, `live` in prod. Setting `mock` in production causes an explicit `ConfigErrorScreen` — never a silent fallback. |

Never put secrets or LLM API keys in `VITE_*` variables; they are embedded in the browser bundle.

---

## 2. Feature Switches for Unconfirmed Endpoints

In [contract-capabilities.ts](file:///c:/Users/manya/Desktop/krikbuzz-live-pavilion-main/src/services/adapters/contract-capabilities.ts):

```ts
export const PROPOSED_ENDPOINTS = {
  predictionState: true, // GET /api/matches/:id/predictions (fan-only, implemented)
  chatHistory: true,     // GET /api/matches/:id/chat?limit=50 (public, implemented)
} as const;

export const WS_AUTH: "none" | "query-token" = "none";
```

Both proposed reads default to `false` so production builds never hit undocumented routes. Flip them to `true` only after the Antigravity backend implements and confirms the exact routes below.

---

## 3. Confirmed Endpoints Used by the Frontend

| Purpose | Method & Path | Auth | Notes |
| --- | --- | --- | --- |
| Health | `GET /api/health` | None | Expects `{ "status": "ok" }` |
| Signup | `POST /api/auth/signup` | None | Body `{ email, password, name }` → `{ token, user }` |
| Login | `POST /api/auth/login` | None | Body `{ email, password }` → `{ token, user }` |
| Matches | `GET /api/matches`, `GET /api/matches/:id` | Optional | Maps flat `MatchDTO` (`homeTeam`/`awayTeam`, `totalRuns`, `legalBalls`, `currentCycle`, `lastSeq`) |
| Ball history / recovery | `GET /api/matches/:id/balls?since=<seq>` | Optional | Returns `{ balls: [] }` with `cycle`, 0-based `over`, `ballInOver`, `totalRuns`, `extraType`, `createdAt` |
| WebSocket | `WS /ws?matchId=<id>&since=<seq>` | None | Events: `ball` (incl. `cycle`), `commentary`, `chat`, `error` |
| Prediction state | `GET /api/matches/:id/predictions` | Bearer (`fan`) | Returns `{ target, mine }` with 0-based `over` (converted to 1-based at wire boundary) |
| Submit prediction | `POST /api/matches/:id/predictions` | Bearer (`fan`) | Body `{ innings, over (0-based), bucket: "0-5" \| "6-10" \| "11+" }` |
| Leaderboard | `GET /api/matches/:id/leaderboard[?cycle=N]` | Optional | Returns `{ matchId, leaderboard: [{ rank, userId, name, totalPoints, correctPredictions, totalPredictions }] }` |
| Chat history | `GET /api/matches/:id/chat?limit=50` | Optional | Returns `{ messages: [{ id, userId, name, text, createdAt }] }` |
| Post chat | `POST /api/matches/:id/chat` | Bearer (`fan`) | Body `{ text }`. 422 = moderation, 429 = rate limit (`Retry-After` header + `error.details.retryAfterSeconds`) |
| Ask the Match | `POST /api/matches/:id/ask` | Optional | Body `{ question }` → `{ answer, intent, grounded, provider, facts? }` |
| Auth restore | `GET /api/auth/me` | Bearer | Validates stored session token on page load |
| Admin simulate | `POST /api/matches/:id/simulate` | Bearer required | Wired in adapter; **not exposed** in ordinary fan UI |

---

## 4. Missing / Proposed Contracts Requiring Confirmation

All wire-to-domain assumptions are isolated in `src/contracts/schemas.ts` and `src/services/adapters/wire-mappers.ts`. Please confirm each item with the backend team:

1. **Match response shape (`GET /api/matches`)**: Optional fields `title`/`name`, `status` (`live`/`upcoming`/`completed`), `isDemo`, `format`, `venue`, `teams[]` (`id`, `name`, `shortName`), `oversPerInnings`, `snapshot`. No single-match endpoint (`GET /api/matches/:id`) is defined, so `getMatch` filters `GET /api/matches`.
2. **Authoritative score snapshot**: `seq`, `cycle`, `innings`, `battingTeamId`, `runs`, `wickets`, `legalBalls`, `batter`, `bowler`, `target`. The frontend prefers this over summing individual deliveries and never overwrites a newer sequence with an older REST snapshot.
3. **Snapshot sequence**: `seq` is assumed to be a gapless, monotonically increasing integer per match (starting at 1). If the backend allows gaps, predecessor/cursor semantics must be agreed upon.
4. **Ball event fields**: Confirmed: `type: "ball"`, `seq`. Proposed: `cycle`, `innings`, `over` (1-based), `ball` (1–6 legal ball number), `batter`, `bowler`, `runs` (team total incl. extras), `batterRuns`, `extra`, `legal`, `wicket` (`boolean` or `{ kind, playerOut }`), `commentary`, `commentaryStatus`, `timestamp`, `score`.
5. **Legal delivery representation**: `legal: boolean` preferred; otherwise inferred (`extra !== "wide" && extra !== "no-ball"`).
6. **Extra types**: Normalized from `"wide"`/`"wd"`, `"no-ball"`/`"noball"`/`"nb"`, `"bye"`/`"b"`, `"leg-bye"`/`"legbye"`/`"lb"`.
7. **Innings identity across simulator loops**: Proposed `cycle` counter (defaults to `0` when omitted) so looping demo matches do not collide on `(innings, over)` prediction keys or commentary groups.
8. **Recent history pagination**: Currently calls `GET /api/matches/:id/balls?since=<seq>` with a bounded window of 90 deliveries behind `snapshot.seq`. Confirm whether the backend supports `limit` / `before` parameters for very long matches.
9. **Replay completion signal**: Proposed `{ type: "replay_complete", lastSeq }` WS frame. Until confirmed, `RealtimeManager` uses an 800ms quiet timer (`REPLAY_QUIET_MS`) before transitioning from `catching_up` to `live`.
10. **Prediction eligibility (`GET /api/matches/:id/predictions`)**: Proposed endpoint returning `{ target: { cycle, innings, over, status }, mine: [] }`. Until confirmed (`PROPOSED_ENDPOINTS.predictionState = false`), the UI derives the upcoming over as `currentOver + 1` and relies on server acceptance/rejection on `POST`.
11. **Existing user prediction**: Returned inside `mine[]` on `GET /predictions` and echoed on `POST /predictions`. Without `GET /predictions`, the frontend retains session-confirmed calls in `usePredictionsStore` and handles HTTP 409 duplicates gracefully.
12. **Prediction result events**: Proposed `{ type: "prediction_result", userId, prediction }` WS event. Also triggers invalidation of `prediction-state` and `leaderboard`.
13. **Chat history (`GET /api/matches/:id/chat`)**: Proposed endpoint returning `{ messages: [] }`. While disabled (`PROPOSED_ENDPOINTS.chatHistory = false`), The Stands starts from live WS events received after connecting.
14. **Chat message IDs**: Stable `id` (string or number) required for deduplication in `useChatStore`.
15. **Chat realtime events**: Proposed `{ type: "chat", message: { id, userId, name, text, timestamp } }` (also accepts flat `{ type: "chat", id, ... }`).
16. **Commentary update events**: Proposed `{ type: "commentary", seq, commentary, status }`. Merges into the existing delivery row keyed by `seq`; never creates a duplicate row.
17. **Leaderboard response**: Accepts bare array or `{ entries | leaderboard, me: { rank, points } }`. Each entry: `{ rank, userId, name, points, correct?, recent? }`.
18. **Leaderboard update events**: Proposed `{ type: "leaderboard_updated" }` event that invalidates the TanStack Query cache instead of polling after every ball.
19. **Error response format**: Parser accepts `{ error: string }`, `{ error: { message, code } }`, `{ message, code }`.
20. **Rate-limit retry duration**: Reads HTTP `Retry-After` header (seconds or HTTP-date) or JSON `retryAfter` number. The countdown timer is only rendered when the server supplies an actual duration.
21. **Heartbeat behavior**: Accepts `{ type: "heartbeat" }` or `{ type: "ping" }` and ignores them without advancing the ball sequence cursor.
22. **Authenticated WebSocket requirements**: Currently connects without a token (`WS_AUTH = "none"`). If the backend requires a token, switch `WS_AUTH` to `"query-token"` (or adopt an agreed subprotocol/cookie auth mechanism).

---

## 5. Connecting the Antigravity Backend

1. Start the Antigravity backend (e.g., on `http://localhost:4000`).
2. Copy `.env.example` to `.env.local`:
   ```env
   VITE_API_BASE_URL=http://localhost:4000
   VITE_WS_BASE_URL=ws://localhost:4000
   VITE_DATA_MODE=live
   ```
3. Confirm CORS allows the frontend origin and `Authorization`, `Content-Type` headers.
4. Confirm WebSocket upgrade requests to `/ws?matchId=demo&since=<seq>` succeed.
5. Verify `GET /api/health` returns `{"status":"ok"}`.
6. Restart `npm run dev` (or run `npm run build` for production).
7. Enable `PROPOSED_ENDPOINTS.predictionState` / `PROPOSED_ENDPOINTS.chatHistory` and `WS_AUTH` only once confirmed by the backend team.
