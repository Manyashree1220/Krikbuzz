# Krikbuzz Live — AI Usage Log

This document records **development AI usage** and **runtime AI usage** separately, strictly using verified evidence available in the repository and live production deployment. No dates, prompts, token counts, or unverified claims have been fabricated.

---

## 1. Development AI Usage

### Verified Evidence in Repository
- **Frontend Scaffold:** `krikbuzz-live-pavilion-main/.lovable/project.json` and `krikbuzz-live-pavilion-main/AGENTS.md` show the frontend originated from a Lovable project scaffold (`@lovable.dev/vite-tanstack-config`).
- **Final Submission Compliance Audit (2026-12-27):** Conducted with **Antigravity** (AI coding assistant) to inspect the source code, scan full Git history for secrets, execute live HTTP and 50-client WebSocket production tests, run browser verification, verify fresh-clone builds/tests, consolidate root documentation (`ARCHITECTURE.md`, `AI_USAGE.md`, `README.md`, `.env.example`), and produce `SUBMISSION_AUDIT.md`.

### Missing / Unrecoverable Historical Details
The Git repository contains 3 squashed/consolidated commits (`385163e`, `73426fc`, `4a71d63`) created on `2026-12-26`. Detailed prompt transcripts, exact development session dates, per-module AI attribution, and token usage counts for prior planning, code generation, debugging, test authoring, and deployment sessions are **not stored in the repository** and cannot be accurately reconstructed.

### Human Review & Verification Controls
All automated checks and deployment configs remain under human owner control:
- No credentials are committed (verified via full Git blob/history scan).
- Changes to `render.yaml`, Render/Vercel environment variables, and Git pushes require explicit owner review.
- Application tests (Jest backend unit/integration + Vitest frontend) and live production endpoint probes provide objective verification independent of AI claims.

---

## 2. Runtime AI Usage

### Architecture & Provider
- **SDK / Provider:** Official Google Gen AI SDK (`@google/genai`) wrapped by `GeminiProvider` (`backend/src/modules/ai/gemini.provider.ts`), implementing the shared `AiProvider` interface. Optional OpenAI-compatible provider remains available via `AI_PROVIDER=openai`.
- **Configured Default Model:** `gemini-3.5-flash-lite` (`GEMINI_MODEL`).
- **Current Production Status (verified `2026-12-27` via `GET https://krikbuzz-backend-kiea.onrender.com/api/ai/status`):**
  - `provider`: `"gemini"`
  - `model`: `"gemini-3.5-flash-lite"`
  - `configured`: `true`
  - `circuitBreaker.state`: `"CLOSED"`
  - `commentaryQueue.status`: `"healthy"` (first live 100-ball batch completed: `commentaryUsed: 1`, `failed: 0`, `completed: 2712 -> 2812`; `moderationUsed: 1`; `askUsed: 1`; `globalUsed: 3/450`).
  - **Impact:** Live Gemini commentary (batched `100` balls / `<=270s`), contextual moderation, and Ask `LAST_OVER` phrasing are **active in production**, with deterministic fallbacks preserved for safety/outage/quota ceilings.

### Runtime Features, Grounding, & Fallbacks

| Feature | With Live Gemini (`AI_PROVIDER=gemini`) | Current Production (`AI_PROVIDER=none`) | Grounding & Hallucination Safeguards |
| --- | --- | --- | --- |
| **Ball-by-Ball Commentary** | Asynchronous `CommentaryWorker` batches up to `100` pending balls (`COMMENTARY_MAX_BATCH_WAIT_MS=270000`) into one JSON prompt: `[{"seq","commentary"}]`. | Deterministic template lines (`provider: "deterministic-fallback"` in `commentary_jobs`). | Validates exact `seq` match, rejects duplicate/missing items, sanitizes to one concise sentence (<= 220 chars), and supplies only persisted ball facts. |
| **Fan Chat Moderation** | Runs after deterministic abuse floor and safe-cheer fast-path. Returns structured JSON `{ allowed, reason, categories }`. | Deterministic abuse rules (`422 MODERATION_REJECTED`, `rule-fallback`) + benign cheer fast-path (`rule-safe-fastpath`). | On LLM timeout/quota/invalid JSON, ambiguous or obfuscated content (`AMBIGUOUS_FAIL_CLOSED_PATTERNS`, URLs) **fails closed** with HTTP `422`. |
| **Ask the Match** | Optional phrasing synthesis for `LAST_OVER` only, using verified PostgreSQL `facts`. All other intents return deterministic DB answers. | `deterministic-db` for supported intents; `grounded-refusal` for unsupported/adversarial queries. | Intent classifier blocks career/historical/predictive/prompt-injection queries before any DB or LLM call. `containsUnexpectedNumbers()` rejects LLM outputs containing any digit absent from `facts`. |

### Quota Management & Circuit Breaker
Implemented in `backend/src/modules/ai/ai.rate-limiter.ts` and `backend/src/modules/ai/ai.budget.ts` (persisted in PostgreSQL table `ai_daily_usage`):
- **Cadence vs. Free-Tier Math (`SIMULATOR_INTERVAL_MS=2500`):**
  - `2.5s` interval = `24 balls/min` = `1,440 balls/hr` = **`34,560 balls/day`**.
  - With `COMMENTARY_BATCH_SIZE=100`: `34,560 / 100 = 345.6` commentary requests/day — fits cleanly inside the `350/day` commentary budget (`4` requests/day headroom) with batch flush around every `250s` (`COMMENTARY_MAX_BATCH_WAIT_MS=270000`).
  - Reducing batch size to `50` would require `691` requests/day (exceeding the `500 RPD` free-tier cap and tripping the daily circuit breaker mid-day); `80` would require `432` requests/day (exhausting interactive headroom). Keeping `100` balls / `270s` is optimal for 24×7 ₹0 operation.
- **Per-minute cap:** `AI_MAX_RPM=15`, reserving `AI_INTERACTIVE_RESERVE_RPM=4` for moderation and Ask requests.
- **Persistent daily caps:** `450` global (`50` safety reserve under a 500 RPD free-tier ceiling), `350` commentary, `100` interactive.
- **Circuit breaker:** Opens persistently on `DAILY_QUOTA_EXHAUSTED`, `AUTH_ERROR`, `MODEL_ERROR`, `RATE_LIMITED`, or repeated transient failures (`PROVIDER_OUTAGE`), preserving pending commentary jobs without marking them `FAILED`.

### Known Runtime Limitations
1. **Disabled in current production:** Live Gemini behavior cannot be verified against the deployed Render service while `AI_PROVIDER=none`.
2. **Per-ball provenance missing from API/WS payloads:** `BallDTO` and WS `commentary` events do not expose the `provider` column stored in `commentary_jobs`, so clients cannot label individual commentary lines as AI-generated vs. deterministic fallback.
3. **Batching latency:** When Gemini is enabled under free-tier limits (`COMMENTARY_BATCH_SIZE=100`, `maxBatchWaitMs=270s`), commentary can lag several minutes behind live ball events.
4. **Rule-based intent/moderation coverage:** Without an LLM enabled, novel obfuscated abuse or paraphrased match questions outside regex patterns may be missed or refused conservatively.
