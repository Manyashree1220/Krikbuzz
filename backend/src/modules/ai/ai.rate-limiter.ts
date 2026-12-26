export type AiRequestPriority = 'moderation' | 'ask' | 'commentary';

const PRIORITY_RANK: Record<AiRequestPriority, number> = {
  moderation: 1,
  ask: 2,
  commentary: 3,
};

export interface AiRateLimiterConfig {
  /** Maximum requests allowed per minute across ALL AI features combined. */
  maxRequestsPerMinute: number;
  /** Number of RPM slots reserved for interactive traffic (moderation + ask). */
  interactiveReservePerMinute: number;
  /** Sliding window size in ms (defaults to 60_000ms). */
  windowMs?: number;
}

export interface AiRateLimiterSnapshot {
  usedInWindow: number;
  maxRequestsPerMinute: number;
  interactiveReservePerMinute: number;
  commentaryBudgetRemaining: number;
  interactiveBudgetRemaining: number;
  queuedWaiters: number;
}

/**
 * Shared priority-aware sliding-window rate limiter for Gemini API requests:
 * 1. Chat moderation (highest priority — can use full budget including reserve)
 * 2. Interactive Ask the Match (can use full budget including reserve)
 * 3. Background commentary (yields reserve slots so interactive users stay fast)
 */
export class AiRateLimiter {
  private readonly timestamps: number[] = [];
  private readonly windowMs: number;
  private readonly maxRpm: number;
  private readonly interactiveReserve: number;

  constructor(config: AiRateLimiterConfig) {
    this.windowMs = config.windowMs ?? 60_000;
    this.maxRpm = Math.max(1, config.maxRequestsPerMinute);
    this.interactiveReserve = Math.max(
      0,
      Math.min(this.maxRpm - 1, config.interactiveReservePerMinute),
    );
  }

  private prune(now: number): void {
    const cutoff = now - this.windowMs;
    while (this.timestamps.length > 0 && this.timestamps[0] <= cutoff) {
      this.timestamps.shift();
    }
  }

  getSnapshot(now: number = Date.now()): AiRateLimiterSnapshot {
    this.prune(now);
    const used = this.timestamps.length;
    const commentaryCap = Math.max(1, this.maxRpm - this.interactiveReserve);
    return {
      usedInWindow: used,
      maxRequestsPerMinute: this.maxRpm,
      interactiveReservePerMinute: this.interactiveReserve,
      commentaryBudgetRemaining: Math.max(0, commentaryCap - used),
      interactiveBudgetRemaining: Math.max(0, this.maxRpm - used),
      queuedWaiters: 0,
    };
  }

  /**
   * Attempts to consume one rate-limit slot immediately according to priority.
   * Returns true if allowed (and records timestamp), false if budget is exhausted.
   */
  tryAcquire(priority: AiRequestPriority, now: number = Date.now()): boolean {
    this.prune(now);
    const cap =
      priority === 'commentary'
        ? Math.max(1, this.maxRpm - this.interactiveReserve)
        : this.maxRpm;

    if (this.timestamps.length >= cap) {
      return false;
    }

    this.timestamps.push(now);
    return true;
  }

  /**
   * Returns the highest priority among a list of queued requests.
   */
  static comparePriority(a: AiRequestPriority, b: AiRequestPriority): number {
    return PRIORITY_RANK[a] - PRIORITY_RANK[b];
  }
}
