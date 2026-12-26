# Krikbuzz Live — Frontend Architecture

> This document describes the **frontend architecture only**. No backend implementation details are assumed or invented. For confirmed vs. proposed API/WebSocket contracts, see [BACKEND_INTEGRATION.md](BACKEND_INTEGRATION.md) and [API_CONTRACT.md](API_CONTRACT.md).

---

## 1. Folder Structure

```text
src/
  routes/                  # TanStack Router file-based routes
    __root.tsx             # Root shell, fonts, auth hydration, config guard, AuthDialog
    index.tsx              # Redirects `/` → `/match/demo`
    matches.tsx            # Match discovery route (`/matches`)
    match/$matchId.tsx     # Live match centre (`/match/:matchId?tab=...`)
    login.tsx              # Dedicated login fallback page
    signup.tsx             # Dedicated signup fallback page
  components/
    brand/                 # Original Krikbuzz Live SVG mark & wordmark
    feedback/              # ConfigErrorScreen, StatePanel, SkeletonLine
    layout/                # TopNav, MobileBottomNav
    ui/                    # Accessible Radix UI primitives (Tailwind-styled)
  features/
    auth/                  # AuthForm, AuthDialog, SessionExpiredBanner
    matches/               # MatchCentrePage, MatchesPage, MatchRealtimeProvider
    scoreboard/            # Scoreboard, CompactScore, ConnectionStatus, DeliveryChip
    commentary/            # CommentaryTimeline (grouped by innings/over, scroll preservation)
    predictions/           # CallTheOver, PredictionPreview
    leaderboard/           # Leaderboard (table + conditional top-3 podium)
    chat/                  # StandChat (The Stands)
    ask/                   # AskTheMatch (contextual AI match analyst)
    dev/                   # DevPreviewControl (lazy-loaded in dev mode only)
  services/
    config.ts              # Environment validation & production mock-mode guard
    index.ts               # Singleton service loader (live vs. dev-only mock)
    match-service.ts       # Shared MatchService interface
    api/client.ts          # Single HTTP client (Bearer auth, timeouts, 401 handling)
    adapters/
      contract-capabilities.ts  # Feature switches for unconfirmed endpoints
      live-adapter.ts           # Production REST + native WebSocket adapter
      mock-adapter.ts           # Dev-only adapter (tree-shaken from prod builds)
      wire-mappers.ts           # Zod-validated wire → domain mapping
      mock/                     # In-browser simulator & sample data (dev-only)
    realtime/
      backoff.ts                # Exponential backoff with ±20% jitter
      realtime-manager.ts       # Framework-free WebSocket & sequence manager
      store-sink.ts             # Adapts RealtimeManager events into Zustand stores
  stores/
    auth.store.ts          # Bearer token (memory + sessionStorage mirror), user, modal prompt
    match.store.ts         # Score snapshot, balls keyed by seq, pending commentary, summaries
    connection.store.ts    # Honest connection status, cursor, recovery metrics
    chat.store.ts          # Accepted chat messages deduped by ID + unsent draft
    predictions.store.ts   # Session-confirmed/scored predictions + selected bucket
    ask.store.ts           # Session-local Ask the Match conversation history
  contracts/
    api.types.ts           # Clean frontend domain types
    events.types.ts        # Normalized realtime event types & MatchSocket interface
    schemas.ts             # Zod schemas for runtime payload validation
  hooks/                   # useOnline, useScrolledPast, useMobile
  lib/                     # cricket.ts, errors.ts, formatters.ts, utils.ts
  styles.css               # Tailwind v4 entry, semantic Live Pavilion tokens, motion rules
  test/                    # Vitest + React Testing Library test suite
```

---

## 2. State Ownership

| Concern | Owner | Rationale |
| --- | --- | --- |
| Match discovery (`GET /api/matches`) | TanStack Query | Cacheable server read with retry |
| Auth mutations (`login`, `signup`) | TanStack Query | Transient mutation state |
| Prediction state & mutations | TanStack Query + `predictions.store` | Server-authoritative reads/writes; no auto-retry on POST; session store preserves confirmed/scored items across tabs |
| Leaderboard (`GET /leaderboard`) | TanStack Query | Invalidated only by `leaderboard_updated` / `prediction_result` / recovery |
| Chat history & POST | TanStack Query + `chat.store` | Accepted messages deduped by server ID; unsent draft survives tab switches and failed posts |
| Ask the Match | TanStack Query + `ask.store` | Session-local Q&A turns preserved across tab switches (never implies server memory) |
| Live score & ball timeline | `match.store` (Zustand) | Normalized by `seq`; selective subscriptions avoid full-page rerenders |
| Connection state & recovery stats | `connection.store` (Zustand) | Single source of truth for `connecting`, `live`, `reconnecting`, `catching_up`, `offline`, `unavailable` |
| Active match tab | TanStack Router (`?tab=`) | Shareable URL state; shell stays mounted across switches |

---

## 3. Service Adapters & Production Isolation

All UI components, hooks, and `RealtimeManager` depend strictly on `MatchService` (`src/services/match-service.ts`).

- **`resolveConfig()`** (`src/services/config.ts`):
  - Defaults to `mock` in development and `live` in production.
  - Rejects `VITE_DATA_MODE=mock` in production builds (`PROD === true`).
  - Rejects missing or invalid `VITE_API_BASE_URL` in `live` mode.
  - Derives `VITE_WS_BASE_URL` from `VITE_API_BASE_URL` (`http`→`ws`, `https`→`wss`) when omitted.
- **Build-time stripping**: `services/index.ts` imports `mock-adapter.ts` exclusively inside `if (import.meta.env.DEV)`, and `TopNav.tsx` lazy-loads `DevPreviewControl.tsx` inside the same guard. Production builds exclude all mock code, users, credentials, and preview controls.
- **Honest failure**: When configuration is invalid, `__root.tsx` renders `ConfigErrorScreen` — it never falls back to mock data.

---

## 4. WebSocket Lifecycle & Sequence Recovery

Managed by `RealtimeManager` (`src/services/realtime/realtime-manager.ts`), instantiated once inside `MatchRealtimeProvider` above all match tabs:

1. **Bootstrap**: Fetch match snapshot (`getMatch`) → fetch bounded recent history (`90` deliveries behind `snapshot.seq`) → initialize contiguous cursor `lastContiguousSeq`.
2. **Connect**: Open exactly one native WebSocket to `/ws?matchId=<id>&since=<cursor>`.
3. **Replay**: Socket enters `catching_up` (never `live` immediately). Applied replay deliveries do **not** trigger Delivery Pulse animations. Transition to `live` occurs on `replay_complete` or after an 800ms quiet window (`REPLAY_QUIET_MS`) when no gap remains open.
4. **Sequence ordering**:
   - `ball.seq <= cursor` or already buffered → dropped (duplicate).
   - `ball.seq === cursor + 1` → applied immediately, cursor advances, and contiguous buffered balls drain in order.
   - `ball.seq > cursor + 1` → buffered (bounded to `MAX_PENDING_BALLS = 200`); cursor does **not** advance. After `GAP_GRACE_MS` (400ms), `GET /api/matches/:id/balls?since=<cursor>` recovers missing deliveries.
5. **Non-ball events**: `commentary`, `chat`, `leaderboard_updated`, `prediction_state`, `prediction_result`, `innings_summary`, and `heartbeat` never advance the ball sequence cursor.
6. **Out-of-order commentary**: `match.store` keeps a bounded buffer (`MAX_PENDING_COMMENTARY = 100`) so commentary arriving before its ball attaches seamlessly once the ball lands, without creating a duplicate row.
7. **Reconnect policy**: Exponential backoff (`500ms`, `1s`, `2s`, `4s`, `8s`, capped at `15s`) with ±20% jitter. Retry count resets only after full sync. Responds immediately to browser `online`, `offline`, and `visibilitychange` events.
8. **Strict Mode & match switching**: Every async continuation and socket callback checks a monotonic `generation` token; calling `stop()` or `start(newMatchId)` closes obsolete sockets, clears timers, aborts in-flight fetches, and discards stale events.

---

## 5. Runtime Validation

Every REST response and WebSocket frame passes through Zod schemas (`src/contracts/schemas.ts`) and translation helpers (`src/services/adapters/wire-mappers.ts`):
- Required fields fail fast with `ApiError({ kind: "validation" })`.
- Invalid individual balls inside history arrays are skipped rather than discarding valid history.
- Unknown WS frame types or malformed JSON are ignored safely.
- Error bodies normalize `error` (string or `{ message, code }`), `message`, `code`, and `Retry-After` / `retryAfter`.
- Domain components never inspect raw wire payloads.

---

## 6. Authentication

- Central bearer token storage in `useAuthStore` (memory + `sessionStorage` mirror for tab reload continuity).
- Passwords are never persisted.
- Signup always creates a fan account (no role selection).
- Protected actions (prediction submission, chat posting) attach `Authorization: Bearer <token>`.
- HTTP `401` on a tokenized request triggers central `expireSession()`, clears stored credentials, shows `SessionExpiredBanner`, and preserves guest viewing.
- Guests can view live scores, commentary, leaderboard, chat (read), and Ask the Match without logging in.

---

## 7. Responsive Design & Accessibility

- **Mobile-first** from `320px` to `1920px+` with zero horizontal overflow:
  - `< lg`: compact header → scoreboard (or inline 48px `CompactScore` on secondary tabs) → prediction preview → timeline → persistent bottom navigation (`Live`, `Predict`, `Chat`, `Ask`) with `env(safe-area-inset-bottom)`.
  - `≥ lg`: full-width Pavilion Green scoreboard → 65/35 two-column match workspace (commentary left, Call the Over + tabbed Chat/Ask/Standings right).
- **Typography & numerals**: `Barlow Condensed` for scores and delivery events, `Manrope` for UI/body, tabular numerals (`tnum`) to prevent layout shifts when scores update.
- **Accessibility**: WCAG AA contrast ratios across all semantic token pairs (5.56:1–14.51:1), visible focus rings (`focus-ring` / `focus-ring-lime`), `>= 44px` primary touch targets, color-independent delivery chips (`W`, `Wd`, `Nb`, `4`, `6`, `•` + aria labels), reduced-motion overrides, and restrained polite live regions.

---

## 8. Known Backend Dependencies

- Single-match endpoint (`GET /api/matches/:id`) is not confirmed; `live-adapter.ts` currently filters `GET /api/matches`.
- `GET /api/matches/:id/predictions` and `GET /api/matches/:id/chat` are disabled via `PROPOSED_ENDPOINTS` in `src/services/adapters/contract-capabilities.ts` until confirmed.
- `WS_AUTH` defaults to `"none"` until the backend defines WebSocket authentication requirements.
- Replay completion uses proposed `replay_complete` with an 800ms quiet-period fallback.
- Real backend integration, CORS verification, E2E flows, and the 50-client load test remain pending until the Antigravity backend is connected.
