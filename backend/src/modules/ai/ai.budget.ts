import { PrismaClient } from '@prisma/client';
import { logger } from '../../config/logger';
import { AiProviderError } from './ai.errors';
import { AiRequestPriority } from './ai.rate-limiter';

export type CircuitState = 'CLOSED' | 'OPEN';
export type CircuitReason =
  | 'DAILY_QUOTA_EXHAUSTED'
  | 'RATE_LIMITED'
  | 'AUTH_ERROR'
  | 'MODEL_ERROR'
  | 'PROVIDER_OUTAGE';

export interface AiBudgetConfig {
  globalDailyBudget: number;
  commentaryDailyBudget: number;
  interactiveDailyBudget: number;
  safetyReserve: number;
  transientFailureThreshold?: number;
  providerOutageCooldownMs?: number;
  authErrorCooldownMs?: number;
  modelErrorCooldownMs?: number;
  rateLimitCooldownMs?: number;
  now?: () => number;
}

export interface BudgetAcquireResult {
  allowed: boolean;
  reason?: 'CIRCUIT_OPEN' | 'GLOBAL_DAILY_LIMIT' | 'COMMENTARY_DAILY_LIMIT' | 'INTERACTIVE_DAILY_LIMIT';
  circuitReason?: CircuitReason | null;
  openUntil?: Date | null;
  remainingGlobal: number;
  remainingCommentary: number;
  remainingInteractive: number;
}

export interface AiBudgetSnapshot {
  date: string;
  globalUsed: number;
  globalLimit: number;
  commentaryUsed: number;
  commentaryLimit: number;
  interactiveUsed: number;
  interactiveLimit: number;
  moderationUsed: number;
  askUsed: number;
  safetyReserve: number;
  remainingGlobal: number;
  remainingCommentary: number;
  remainingInteractive: number;
  circuitBreaker: {
    state: CircuitState;
    reason: CircuitReason | null;
    openUntil: string | null;
    consecutiveTransientFailures: number;
  };
}

export function utcDateKey(ms: number = Date.now()): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function nextUtcMidnightMs(ms: number = Date.now()): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0, 0);
}

/**
 * Persistent PostgreSQL daily request budget & circuit breaker for zero-budget Gemini usage.
 *
 * Defaults (configurable):
 * - Global ceiling: 450/day (50 held as safety reserve out of 500 RPD)
 * - Commentary budget: 350/day (100 balls/batch ≈ 35,000 balls/day)
 * - Interactive budget: 100/day (shared by ambiguous moderation & synthesis Ask requests)
 *
 * Enforces atomic increments inside PostgreSQL so restarts and concurrent requests
 * never overshoot budgets or forget an open daily-quota circuit breaker.
 */
export class AiBudgetService {
  private readonly now: () => number;
  private readonly transientThreshold: number;
  private readonly outageCooldownMs: number;
  private readonly authCooldownMs: number;
  private readonly modelCooldownMs: number;
  private readonly rateLimitCooldownMs: number;
  private consecutiveTransientFailures = 0;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly config: AiBudgetConfig,
  ) {
    this.now = config.now ?? Date.now;
    this.transientThreshold = Math.max(1, config.transientFailureThreshold ?? 3);
    this.outageCooldownMs = config.providerOutageCooldownMs ?? 120_000;
    this.authCooldownMs = config.authErrorCooldownMs ?? 3_600_000;
    this.modelCooldownMs = config.modelErrorCooldownMs ?? 3_600_000;
    this.rateLimitCooldownMs = config.rateLimitCooldownMs ?? 60_000;
  }

  private remaining(row: {
    totalRequests: number;
    commentaryRequests: number;
    interactiveRequests: number;
  }): { remainingGlobal: number; remainingCommentary: number; remainingInteractive: number } {
    return {
      remainingGlobal: Math.max(0, this.config.globalDailyBudget - row.totalRequests),
      remainingCommentary: Math.max(0, this.config.commentaryDailyBudget - row.commentaryRequests),
      remainingInteractive: Math.max(
        0,
        this.config.interactiveDailyBudget - row.interactiveRequests,
      ),
    };
  }

  async getSnapshot(): Promise<AiBudgetSnapshot> {
    const nowMs = this.now();
    const date = utcDateKey(nowMs);
    const row = await this.prisma.aiDailyUsage.findUnique({ where: { usageDate: date } });

    const effectiveRow = row ?? {
      usageDate: date,
      totalRequests: 0,
      commentaryRequests: 0,
      interactiveRequests: 0,
      moderationRequests: 0,
      askRequests: 0,
      circuitState: 'CLOSED',
      circuitReason: null,
      circuitOpenUntil: null,
    };

    const circuitStillOpen =
      effectiveRow.circuitState === 'OPEN' &&
      effectiveRow.circuitOpenUntil !== null &&
      effectiveRow.circuitOpenUntil.getTime() > nowMs;

    const rem = this.remaining(effectiveRow);

    return {
      date,
      globalUsed: effectiveRow.totalRequests,
      globalLimit: this.config.globalDailyBudget,
      commentaryUsed: effectiveRow.commentaryRequests,
      commentaryLimit: this.config.commentaryDailyBudget,
      interactiveUsed: effectiveRow.interactiveRequests,
      interactiveLimit: this.config.interactiveDailyBudget,
      moderationUsed: effectiveRow.moderationRequests,
      askUsed: effectiveRow.askRequests,
      safetyReserve: this.config.safetyReserve,
      ...rem,
      circuitBreaker: {
        state: circuitStillOpen ? 'OPEN' : 'CLOSED',
        reason: circuitStillOpen ? (effectiveRow.circuitReason as CircuitReason | null) : null,
        openUntil:
          circuitStillOpen && effectiveRow.circuitOpenUntil
            ? effectiveRow.circuitOpenUntil.toISOString()
            : null,
        consecutiveTransientFailures: this.consecutiveTransientFailures,
      },
    };
  }

  /**
   * Checks whether a request is allowed right now without incrementing usage counters.
   */
  async canProceed(category: AiRequestPriority): Promise<BudgetAcquireResult> {
    const snap = await this.getSnapshot();
    if (snap.circuitBreaker.state === 'OPEN') {
      return {
        allowed: false,
        reason: 'CIRCUIT_OPEN',
        circuitReason: snap.circuitBreaker.reason,
        openUntil: snap.circuitBreaker.openUntil ? new Date(snap.circuitBreaker.openUntil) : null,
        remainingGlobal: snap.remainingGlobal,
        remainingCommentary: snap.remainingCommentary,
        remainingInteractive: snap.remainingInteractive,
      };
    }
    if (snap.remainingGlobal <= 0) {
      return {
        allowed: false,
        reason: 'GLOBAL_DAILY_LIMIT',
        remainingGlobal: 0,
        remainingCommentary: snap.remainingCommentary,
        remainingInteractive: snap.remainingInteractive,
      };
    }
    if (category === 'commentary' && snap.remainingCommentary <= 0) {
      return {
        allowed: false,
        reason: 'COMMENTARY_DAILY_LIMIT',
        remainingGlobal: snap.remainingGlobal,
        remainingCommentary: 0,
        remainingInteractive: snap.remainingInteractive,
      };
    }
    if (category !== 'commentary' && snap.remainingInteractive <= 0) {
      return {
        allowed: false,
        reason: 'INTERACTIVE_DAILY_LIMIT',
        remainingGlobal: snap.remainingGlobal,
        remainingCommentary: snap.remainingCommentary,
        remainingInteractive: 0,
      };
    }
    return {
      allowed: true,
      remainingGlobal: snap.remainingGlobal,
      remainingCommentary: snap.remainingCommentary,
      remainingInteractive: snap.remainingInteractive,
    };
  }

  /**
   * Atomically checks circuit breaker + daily budgets and reserves 1 request slot.
   * Uses a PostgreSQL transaction row lock so concurrent callers never overshoot ceilings.
   */
  async tryConsume(category: AiRequestPriority): Promise<BudgetAcquireResult> {
    const nowMs = this.now();
    const nowDate = new Date(nowMs);
    const date = utcDateKey(nowMs);

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO ai_daily_usage (usage_date, updated_at)
        VALUES (${date}, ${nowDate})
        ON CONFLICT (usage_date) DO NOTHING
      `;

      const rows = await tx.$queryRaw<
        {
          total_requests: number;
          commentary_requests: number;
          interactive_requests: number;
          circuit_state: string;
          circuit_reason: string | null;
          circuit_open_until: Date | null;
        }[]
      >`
        SELECT
          total_requests,
          commentary_requests,
          interactive_requests,
          circuit_state,
          circuit_reason,
          circuit_open_until
        FROM ai_daily_usage
        WHERE usage_date = ${date}
        FOR UPDATE
      `;

      const row = rows[0];
      const rem = this.remaining({
        totalRequests: row.total_requests,
        commentaryRequests: row.commentary_requests,
        interactiveRequests: row.interactive_requests,
      });

      if (
        row.circuit_state === 'OPEN' &&
        row.circuit_open_until &&
        row.circuit_open_until.getTime() > nowMs
      ) {
        return {
          allowed: false,
          reason: 'CIRCUIT_OPEN' as const,
          circuitReason: row.circuit_reason as CircuitReason | null,
          openUntil: row.circuit_open_until,
          ...rem,
        };
      }

      if (row.total_requests >= this.config.globalDailyBudget) {
        return {
          allowed: false,
          reason: 'GLOBAL_DAILY_LIMIT' as const,
          ...rem,
        };
      }

      if (category === 'commentary' && row.commentary_requests >= this.config.commentaryDailyBudget) {
        return {
          allowed: false,
          reason: 'COMMENTARY_DAILY_LIMIT' as const,
          ...rem,
        };
      }

      if (category !== 'commentary' && row.interactive_requests >= this.config.interactiveDailyBudget) {
        return {
          allowed: false,
          reason: 'INTERACTIVE_DAILY_LIMIT' as const,
          ...rem,
        };
      }

      const updated = await tx.aiDailyUsage.update({
        where: { usageDate: date },
        data: {
          totalRequests: { increment: 1 },
          ...(category === 'commentary'
            ? { commentaryRequests: { increment: 1 } }
            : {
                interactiveRequests: { increment: 1 },
                ...(category === 'moderation'
                  ? { moderationRequests: { increment: 1 } }
                  : { askRequests: { increment: 1 } }),
              }),
          // Clear expired OPEN state as we enter half-open trial
          ...(row.circuit_state === 'OPEN'
            ? { circuitState: 'CLOSED', circuitReason: null, circuitOpenUntil: null }
            : {}),
        },
      });

      return {
        allowed: true,
        ...this.remaining(updated),
      };
    });
  }

  /**
   * Resets transient failure counter after a successful Gemini response.
   */
  async recordSuccess(): Promise<void> {
    this.consecutiveTransientFailures = 0;
  }

  /**
   * Updates persistent circuit breaker state based on failure classification.
   */
  async recordFailure(error: unknown): Promise<{
    opened: boolean;
    reason: CircuitReason | null;
    openUntil: Date | null;
  }> {
    const nowMs = this.now();
    const date = utcDateKey(nowMs);
    let reason: CircuitReason | null = null;
    let openUntilMs: number | null = null;

    if (error instanceof AiProviderError) {
      switch (error.code) {
        case 'QUOTA_EXHAUSTED': {
          this.consecutiveTransientFailures = 0;
          reason = 'DAILY_QUOTA_EXHAUSTED';
          const fallbackUntil = nextUtcMidnightMs(nowMs);
          const providerUntil =
            error.retryAfterMs && error.retryAfterMs > 0
              ? nowMs + Math.min(error.retryAfterMs, 25 * 3_600_000)
              : fallbackUntil;
          openUntilMs = Math.max(fallbackUntil, providerUntil);
          break;
        }
        case 'AUTH_ERROR':
          this.consecutiveTransientFailures = 0;
          reason = 'AUTH_ERROR';
          openUntilMs = nowMs + this.authCooldownMs;
          break;
        case 'MODEL_ERROR':
          this.consecutiveTransientFailures = 0;
          reason = 'MODEL_ERROR';
          openUntilMs = nowMs + this.modelCooldownMs;
          break;
        case 'RATE_LIMITED':
          this.consecutiveTransientFailures = 0;
          reason = 'RATE_LIMITED';
          openUntilMs =
            nowMs + Math.min(error.retryAfterMs ?? this.rateLimitCooldownMs, 300_000);
          break;
        case 'TIMEOUT':
        case 'PROVIDER_ERROR':
        case 'INVALID_RESPONSE':
          this.consecutiveTransientFailures += 1;
          if (this.consecutiveTransientFailures >= this.transientThreshold) {
            reason = 'PROVIDER_OUTAGE';
            openUntilMs = nowMs + this.outageCooldownMs;
            this.consecutiveTransientFailures = 0;
          }
          break;
      }
    } else {
      this.consecutiveTransientFailures += 1;
      if (this.consecutiveTransientFailures >= this.transientThreshold) {
        reason = 'PROVIDER_OUTAGE';
        openUntilMs = nowMs + this.outageCooldownMs;
        this.consecutiveTransientFailures = 0;
      }
    }

    if (!reason || openUntilMs === null) {
      return { opened: false, reason: null, openUntil: null };
    }

    const openUntil = new Date(openUntilMs);
    await this.prisma.aiDailyUsage.upsert({
      where: { usageDate: date },
      update: {
        circuitState: 'OPEN',
        circuitReason: reason,
        circuitOpenUntil: openUntil,
      },
      create: {
        usageDate: date,
        circuitState: 'OPEN',
        circuitReason: reason,
        circuitOpenUntil: openUntil,
      },
    });

    logger.warn(
      {
        date,
        circuitReason: reason,
        circuitOpenUntil: openUntil.toISOString(),
      },
      'AI circuit breaker opened',
    );

    return { opened: true, reason, openUntil };
  }
}
