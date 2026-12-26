# Krikbuzz Live — The Live Pavilion

**Every ball. Every moment.**

A mobile-first, real-time cricket match centre built with React, TypeScript (strict), Tailwind CSS v4, TanStack Start/Router, TanStack Query, Zustand, Zod, Radix UI, and native WebSockets.

Four integrated match experiences share one live connection:
- **WATCH** — Live scoreboard, Delivery Pulse, ball-by-ball commentary grouped by innings and over, and honest connection recovery states.
- **PARTICIPATE** — *Call the Over* predictions (`0-5`, `6-10`, `11+` runs, 10/3/0 scoring) and a live fan leaderboard.
- **CONNECT** — *The Stands* fan chat with moderation (`422`), rate-limit (`429`), and draft preservation.
- **UNDERSTAND** — *Ask the Match* contextual AI analyst grounded strictly in backend match data.

---

## Quick Start

### 1. Install dependencies
```bash
npm install
```

### 2. Development Preview (Mock Adapter)
Development defaults to `VITE_DATA_MODE=mock`, which runs an isolated in-browser simulator (`src/services/adapters/mock/`) so the UI can be previewed without a running backend.
```bash
npm run dev
```
- The top bar displays a **Development preview** button with recovery test controls (drop connection for 6s, skip next delivery to trigger gap recovery).
- Preview account: `fan@krikbuzz.dev` / `pavilion123`.
- Mock code lives strictly behind `import.meta.env.DEV` and is removed from production builds.

### 3. Production / Live Backend Mode
Copy `.env.example` to `.env.local` and point it at the Antigravity backend:
```env
VITE_API_BASE_URL=http://localhost:4000
VITE_WS_BASE_URL=ws://localhost:4000
VITE_DATA_MODE=live
```
If `VITE_API_BASE_URL` is missing or `VITE_DATA_MODE=mock` is set in a production build, the app renders an honest `ConfigErrorScreen` — it **never** falls back to mock data.

See [BACKEND_INTEGRATION.md](BACKEND_INTEGRATION.md) and [API_CONTRACT.md](API_CONTRACT.md) for confirmed endpoints, proposed schemas, and feature switches.

---

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start development server |
| `npm run build` | Production build |
| `npm run preview` | Preview built production bundle |
| `npm run test` | Run Vitest unit & component tests |
| `npm run lint` | Run ESLint |
| `npx tsc --noEmit` | Strict TypeScript typecheck |

---

## Architecture Overview

- **Routes (`src/routes/`)**
  - `/` → redirects straight to `/match/demo`
  - `/matches` → match discovery
  - `/match/$matchId` → live match centre (`?tab=predict|leaderboard|chat|ask`), keeping the single `MatchRealtimeProvider` mounted across tab switches
  - `/login`, `/signup` → fallback auth pages (modal/sheet also opens inline without losing drafts)
- **Service Seam (`src/services/`)**
  - `match-service.ts` — single interface used by UI and realtime code
  - `api/client.ts` — centralized HTTP client (base URL, Bearer token, timeouts, cancellation, 401 expiry, `Retry-After` parsing, no automatic retries on writes)
  - `adapters/live-adapter.ts` — production REST + native WebSocket adapter
  - `adapters/mock-adapter.ts` — dev-only isolated mock adapter
  - `adapters/wire-mappers.ts` & `src/contracts/schemas.ts` — Zod runtime validation & wire-to-domain translation
- **Realtime Engine (`src/services/realtime/realtime-manager.ts`)**
  - Single WebSocket per active match, Strict Mode safe via generation tokens
  - Initial bootstrap: authoritative snapshot → bounded recent history (`90` balls) → WS from confirmed `since` cursor
  - Contiguous sequence cursor tracking, duplicate dropping, bounded out-of-order buffer (`200`), and REST gap recovery (`/api/matches/:id/balls?since=<seq>`)
  - Exponential backoff with ±20% jitter (`500ms` → `15s` cap), online/offline & visibility-aware reconnects
  - Non-ball events (`commentary`, `chat`, `leaderboard_updated`, `prediction_state`, `prediction_result`, `innings_summary`, `heartbeat`) never advance the ball cursor
- **State Ownership**
  - **TanStack Query**: match discovery, auth mutations, prediction state/mutations, leaderboard, Ask requests
  - **Zustand stores**: `match.store` (score + normalized balls by `seq`), `connection.store`, `chat.store` (deduped by message `id`), `predictions.store`, `auth.store` (in-memory + `sessionStorage` token mirror, never stores passwords)

---

## Known Limitations & Unconfirmed Contracts

- Endpoints `GET /api/matches/:id/predictions` and `GET /api/matches/:id/chat` are **proposed** and disabled by default in `src/services/adapters/contract-capabilities.ts` until confirmed by the backend.
- WebSocket authentication (`WS_AUTH`) defaults to `"none"` until the backend specifies auth requirements.
- Replay completion uses a proposed `replay_complete` event with an 800ms quiet-period fallback.
- Real backend integration and 50-client load testing must be executed against the deployed Antigravity backend before claiming production readiness.
- Note on routing: this repository uses **TanStack Start / TanStack Router** (matching the Lovable project scaffold) rather than `react-router-dom`.
