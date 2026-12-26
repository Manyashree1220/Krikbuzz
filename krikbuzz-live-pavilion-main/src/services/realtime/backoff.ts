export const BACKOFF_BASE_MS = 500;
export const BACKOFF_CAP_MS = 15_000;

/**
 * Exponential backoff with jitter: ~500ms, 1s, 2s, 4s, 8s, capped at 15s.
 * `random` is injected so tests are deterministic. Jitter is ±20% of the step.
 */
export function backoffDelay(attempt: number, random: () => number = Math.random): number {
  const step = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, attempt));
  const jitter = step * 0.2 * (random() * 2 - 1);
  return Math.max(0, Math.round(Math.min(BACKOFF_CAP_MS, step + jitter)));
}
