import { CommentaryJobStatus, ExtraType, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { logger } from '../../config/logger';
import { AiBudgetService } from './ai.budget';
import { AiProviderError, redactSecrets } from './ai.errors';
import { AiRateLimiter } from './ai.rate-limiter';
import { AiProvider, CommentaryBallInput, CommentaryEvent } from './ai.types';

export interface CommentaryBroadcaster {
  broadcastCommentary(event: CommentaryEvent): void;
}

export interface CommentaryWorkerConfig {
  pollIntervalMs: number;
  batchSize: number;
  maxAttempts: number;
  maxBatchWaitMs?: number;
  maxConcurrency?: number;
  staleLockMs?: number;
  rateLimiter?: AiRateLimiter;
  budgetService?: AiBudgetService;
}

export interface CommentaryQueueMetrics {
  pending: number;
  processing: number;
  completed: number;
  failed: number;
  batchSize: number;
  maxBatchWaitMs: number;
  oldestPendingAgeMs: number | null;
  expectedDelaySeconds: number | null;
  status: 'healthy' | 'delayed_quota' | 'delayed_circuit' | 'delayed_backlog' | 'unconfigured';
}

interface ClaimedJobRow {
  id: string;
  match_id: string;
  ball_id: string;
  seq: number;
  attempts: number;
  max_attempts: number;
  innings: number;
  over_number: number;
  ball_in_over: number;
  batter: string;
  bowler: string;
  runs: number;
  extras: number;
  total_runs: number;
  extra_type: ExtraType;
  wicket: boolean;
  legal: boolean;
}

const batchCommentaryResponseSchema = z.array(
  z.object({
    seq: z.number().int().positive(),
    commentary: z.string().min(1),
  }),
);

export function sanitizeCommentaryLine(raw: string): string {
  const collapsed = raw.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
  if (!collapsed) {
    throw new Error('Commentary output was empty');
  }
  const sentenceBoundary = /\b(?<!^[A-Z])(?<!\s[A-Z])[.!?](?=\s|$)/g;
  let match: RegExpExecArray | null;
  let endIndex = collapsed.length;

  while ((match = sentenceBoundary.exec(collapsed)) !== null) {
    const prefix = collapsed.slice(0, match.index + 1);
    if (/(?:^|\s)[A-Z]\.$/.test(prefix)) {
      continue;
    }
    endIndex = match.index + 1;
    break;
  }

  return collapsed.slice(0, endIndex).trim().slice(0, 220);
}

export function buildGroundedFallbackCommentary(ball: CommentaryBallInput): string {
  const ballLabel = `${ball.overNumber}.${ball.ballInOver}`;

  if (ball.extraType === ExtraType.WIDE) {
    if (ball.wicket) {
      return `${ballLabel}: Wide from ${ball.bowler} and a wicket falls off the delivery for ${ball.totalRuns} run(s).`;
    }
    return `${ballLabel}: ${ball.bowler} bowls a wide down the line, adding ${ball.extras} extra run(s).`;
  }

  if (ball.extraType === ExtraType.NO_BALL) {
    return `${ballLabel}: No ball from ${ball.bowler}; ${ball.batter} collects ${ball.runs} off the bat for ${ball.totalRuns} total run(s).`;
  }

  if (ball.extraType === ExtraType.BYE) {
    return `${ballLabel}: ${ball.bowler} beats the bat and ${ball.extras} bye run(s) are scored.`;
  }

  if (ball.extraType === ExtraType.LEG_BYE) {
    return `${ballLabel}: ${ball.bowler} to ${ball.batter}, ${ball.extras} leg-bye run(s) taken.`;
  }

  if (ball.wicket) {
    return `${ballLabel}: WICKET! ${ball.bowler} dismisses ${ball.batter}!`;
  }

  if (ball.runs === 6) {
    return `${ballLabel}: SIX! ${ball.batter} launches ${ball.bowler} over the rope!`;
  }

  if (ball.runs === 4) {
    return `${ballLabel}: FOUR! ${ball.batter} strikes ${ball.bowler} to the boundary!`;
  }

  if (ball.runs === 0) {
    return `${ballLabel}: Dot ball from ${ball.bowler} to ${ball.batter}.`;
  }

  return `${ballLabel}: ${ball.batter} takes ${ball.runs} run(s) off ${ball.bowler}.`;
}

/**
 * Parses and validates a batched commentary JSON array returned by an AI model.
 * Ensures every entry maps to an expected claimed `seq`, rejects duplicate `seq`s,
 * and returns a map of valid entries plus lists of missing/invalid `seq`s.
 */
export function parseAndValidateBatchCommentary(
  rawContent: string,
  expectedSeqs: number[],
): {
  validBySeq: Map<number, string>;
  missingSeqs: number[];
  duplicateSeqs: number[];
} {
  const expectedSet = new Set(expectedSeqs);
  const validBySeq = new Map<number, string>();
  const duplicateSeqs: number[] = [];

  const cleaned = rawContent
    .replace(/^```json\s*|\s*```$/gi, '')
    .trim();

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleaned);
  } catch {
    return {
      validBySeq,
      missingSeqs: [...expectedSeqs],
      duplicateSeqs,
    };
  }

  const parsed = batchCommentaryResponseSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return {
      validBySeq,
      missingSeqs: [...expectedSeqs],
      duplicateSeqs,
    };
  }

  for (const item of parsed.data) {
    if (!expectedSet.has(item.seq)) {
      continue;
    }
    if (validBySeq.has(item.seq)) {
      duplicateSeqs.push(item.seq);
      continue;
    }
    try {
      const sanitized = sanitizeCommentaryLine(item.commentary);
      validBySeq.set(item.seq, sanitized);
    } catch {
      // Leave missing so it is safely retried
    }
  }

  // If a seq was duplicated, invalidate it so it is retried cleanly rather than guessing
  for (const dupSeq of duplicateSeqs) {
    validBySeq.delete(dupSeq);
  }

  const missingSeqs = expectedSeqs.filter((seq) => !validBySeq.has(seq));
  return { validBySeq, missingSeqs, duplicateSeqs };
}

export class CommentaryWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private inFlight: Promise<number> | null = null;
  private readonly staleLockMs: number;
  private readonly maxBatchWaitMs: number;
  private readonly rateLimiter: AiRateLimiter | null;
  private readonly budgetService: AiBudgetService | null;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly aiProvider: AiProvider,
    private readonly broadcaster: CommentaryBroadcaster,
    private readonly config: CommentaryWorkerConfig,
  ) {
    this.staleLockMs = config.staleLockMs ?? 60_000;
    this.maxBatchWaitMs = config.maxBatchWaitMs ?? 0;
    this.rateLimiter = config.rateLimiter ?? null;
    this.budgetService = config.budgetService ?? null;
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    logger.info(
      {
        pollIntervalMs: this.config.pollIntervalMs,
        batchSize: this.config.batchSize,
        aiStatus: this.aiProvider.getStatus(),
      },
      'Starting batched durable AI commentary worker',
    );

    void this.tick();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.config.pollIntervalMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.inFlight) {
      await this.inFlight;
    }
    logger.info('Commentary worker stopped cleanly');
  }

  private async tick(): Promise<void> {
    if (!this.running || this.inFlight) {
      return;
    }
    const task = this.runScheduledTick().catch((error) => {
      logger.error(
        { err: error instanceof Error ? error.message : String(error) },
        'Error in batched commentary worker tick',
      );
      return 0;
    });
    this.inFlight = task;
    try {
      await task;
    } finally {
      this.inFlight = null;
    }
  }

  /**
   * Background scheduler gate: waits until a full batch (e.g. 100 balls) has accumulated
   * OR the oldest pending ball has waited past `maxBatchWaitMs`. Keeps daily request count
   * around ~345 requests/day at 24 balls/min under the 350/day commentary budget.
   */
  private async runScheduledTick(): Promise<number> {
    if (this.maxBatchWaitMs > 0 && this.aiProvider.isConfigured()) {
      if (this.budgetService) {
        const precheck = await this.budgetService.canProceed('commentary');
        if (!precheck.allowed) {
          return 0;
        }
      }
      const [pendingCount, oldest] = await Promise.all([
        this.prisma.commentaryJob.count({
          where: {
            status: CommentaryJobStatus.PENDING,
            nextAttemptAt: { lte: new Date() },
          },
        }),
        this.prisma.commentaryJob.findFirst({
          where: {
            status: CommentaryJobStatus.PENDING,
            nextAttemptAt: { lte: new Date() },
          },
          orderBy: { createdAt: 'asc' },
          select: { createdAt: true },
        }),
      ]);
      if (pendingCount === 0) {
        return 0;
      }
      const oldestAgeMs = oldest ? Date.now() - oldest.createdAt.getTime() : 0;
      if (pendingCount < this.config.batchSize && oldestAgeMs < this.maxBatchWaitMs) {
        return 0;
      }
    }
    return this.processNextBatch();
  }

  async getMetrics(): Promise<CommentaryQueueMetrics> {
    const [grouped, oldest] = await Promise.all([
      this.prisma.commentaryJob.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
      this.prisma.commentaryJob.findFirst({
        where: { status: CommentaryJobStatus.PENDING },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
    ]);

    const counts: Record<string, number> = {};
    for (const row of grouped) {
      counts[row.status] = row._count._all;
    }
    const pending = counts[CommentaryJobStatus.PENDING] ?? 0;
    const processing = counts[CommentaryJobStatus.PROCESSING] ?? 0;
    const completed = counts[CommentaryJobStatus.COMPLETED] ?? 0;
    const failed = counts[CommentaryJobStatus.FAILED] ?? 0;
    const oldestPendingAgeMs = oldest ? Math.max(0, Date.now() - oldest.createdAt.getTime()) : null;

    let status: CommentaryQueueMetrics['status'] = 'healthy';
    let expectedDelaySeconds: number | null =
      this.maxBatchWaitMs > 0 ? Math.round(this.maxBatchWaitMs / 1000) : Math.round(this.config.pollIntervalMs / 1000);

    if (!this.aiProvider.isConfigured()) {
      status = 'unconfigured';
      expectedDelaySeconds = 0;
    } else if (this.budgetService) {
      const snap = await this.budgetService.getSnapshot();
      if (snap.circuitBreaker.state === 'OPEN') {
        status =
          snap.circuitBreaker.reason === 'DAILY_QUOTA_EXHAUSTED'
            ? 'delayed_quota'
            : 'delayed_circuit';
        expectedDelaySeconds = snap.circuitBreaker.openUntil
          ? Math.max(0, Math.round((Date.parse(snap.circuitBreaker.openUntil) - Date.now()) / 1000))
          : null;
      } else if (snap.remainingCommentary <= 0 || snap.remainingGlobal <= 0) {
        status = 'delayed_quota';
        expectedDelaySeconds = null;
      } else if (pending > this.config.batchSize * 2) {
        status = 'delayed_backlog';
      }
    } else if (pending > this.config.batchSize * 2) {
      status = 'delayed_backlog';
    }

    return {
      pending,
      processing,
      completed,
      failed,
      batchSize: this.config.batchSize,
      maxBatchWaitMs: this.maxBatchWaitMs,
      oldestPendingAgeMs,
      expectedDelaySeconds,
      status,
    };
  }

  async claimJobs(limit: number = this.config.batchSize): Promise<ClaimedJobRow[]> {
    const staleThreshold = new Date(Date.now() - this.staleLockMs);

    return this.prisma.$queryRaw<ClaimedJobRow[]>`
      WITH claimed AS (
        SELECT cj.id
        FROM commentary_jobs cj
        WHERE (
          cj.status = 'PENDING'::"CommentaryJobStatus"
          AND cj.next_attempt_at <= NOW()
        ) OR (
          cj.status = 'PROCESSING'::"CommentaryJobStatus"
          AND cj.locked_at < ${staleThreshold}
        )
        ORDER BY cj.seq ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      ),
      updated AS (
        UPDATE commentary_jobs cj
        SET status = 'PROCESSING'::"CommentaryJobStatus",
            attempts = cj.attempts + 1,
            locked_at = NOW(),
            updated_at = NOW()
        FROM claimed
        WHERE cj.id = claimed.id
        RETURNING cj.id, cj.match_id, cj.ball_id, cj.seq, cj.attempts, cj.max_attempts
      )
      SELECT
        u.id,
        u.match_id,
        u.ball_id,
        u.seq,
        u.attempts,
        u.max_attempts,
        b.innings,
        b.over_number,
        b.ball_in_over,
        b.batter,
        b.bowler,
        b.runs,
        b.extras,
        b.total_runs,
        b.extra_type,
        b.wicket,
        b.legal
      FROM updated u
      JOIN balls b ON b.id = u.ball_id
      ORDER BY u.seq ASC
    `;
  }

  private computeRetryDelayMs(error: unknown, attempt: number): {
    delayMs: number;
    nonRetryable: boolean;
  } {
    if (error instanceof AiProviderError) {
      if (error.code === 'AUTH_ERROR' || error.code === 'MODEL_ERROR') {
        return { delayMs: 0, nonRetryable: true };
      }
      if (error.code === 'QUOTA_EXHAUSTED') {
        return { delayMs: 60_000, nonRetryable: false };
      }
      if (error.code === 'RATE_LIMITED') {
        return {
          delayMs: Math.min(60_000, 10_000 * Math.pow(2, Math.max(0, attempt - 1))),
          nonRetryable: false,
        };
      }
    }
    return {
      delayMs: Math.min(30_000, 1_500 * Math.pow(2, Math.max(0, attempt - 1))),
      nonRetryable: false,
    };
  }

  private async persistJobSuccess(
    job: ClaimedJobRow,
    commentary: string,
    provider: string,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.commentaryJob.update({
        where: { id: job.id },
        data: {
          status: CommentaryJobStatus.COMPLETED,
          commentary,
          provider,
          lastError: null,
          lockedAt: null,
          completedAt: new Date(),
        },
      });

      await tx.ball.update({
        where: { id: job.ball_id },
        data: { commentary },
      });
    });

    this.broadcaster.broadcastCommentary({
      type: 'commentary',
      matchId: job.match_id,
      seq: job.seq,
      commentary,
    });
  }

  private async persistJobRetryOrFailure(
    job: ClaimedJobRow,
    errorMessage: string,
    delayMs: number,
    nonRetryable: boolean,
  ): Promise<void> {
    const safeMessage = redactSecrets(errorMessage).slice(0, 500);
    const exhausted = nonRetryable || job.attempts >= job.max_attempts;

    await this.prisma.commentaryJob.update({
      where: { id: job.id },
      data: {
        status: exhausted ? CommentaryJobStatus.FAILED : CommentaryJobStatus.PENDING,
        lastError: safeMessage,
        lockedAt: null,
        nextAttemptAt: exhausted ? new Date() : new Date(Date.now() + delayMs),
      },
    });

    logger.warn(
      {
        jobId: job.id,
        matchId: job.match_id,
        seq: job.seq,
        attempts: job.attempts,
        maxAttempts: job.max_attempts,
        exhausted,
        retryInMs: exhausted ? null : delayMs,
        err: safeMessage,
      },
      exhausted
        ? 'Commentary job permanently failed'
        : 'Commentary job rescheduled for retry',
    );
  }

  /**
   * Claims up to `limit` pending ball jobs (default 4) and generates commentary
   * in a single batched AI request. Validates exact `seq` completeness, persists
   * independently per ball, and retries only missing/duplicate/failed items.
   * Respects the shared AiRateLimiter with lowest ('commentary') priority so
   * chat moderation and Ask the Match always retain headroom.
   */
  async processNextBatch(limit: number = this.config.batchSize): Promise<number> {
    if (this.aiProvider.isConfigured()) {
      // Check persistent circuit breaker & daily budget BEFORE claiming jobs so
      // quota exhaustion never increments attempts or marks pending jobs FAILED.
      if (this.budgetService) {
        const precheck = await this.budgetService.canProceed('commentary');
        if (!precheck.allowed) {
          logger.debug(
            { reason: precheck.reason, circuitReason: precheck.circuitReason },
            'Retaining pending commentary jobs while AI budget/circuit is unavailable',
          );
          return 0;
        }
      }
      if (this.rateLimiter) {
        const allowed = this.rateLimiter.tryAcquire('commentary');
        if (!allowed) {
          logger.debug(
            { limiter: this.rateLimiter.getSnapshot() },
            'Deferring commentary batch to preserve interactive AI budget',
          );
          return 0;
        }
      }
    }

    const claimed = await this.claimJobs(limit);
    if (claimed.length === 0) {
      return 0;
    }

    // Reserve daily budget slot atomically after confirming we actually have work
    if (this.aiProvider.isConfigured() && this.budgetService) {
      const budget = await this.budgetService.tryConsume('commentary');
      if (!budget.allowed) {
        // Release claimed jobs cleanly without incrementing attempts
        await this.prisma.commentaryJob.updateMany({
          where: { id: { in: claimed.map((j) => j.id) } },
          data: {
            status: CommentaryJobStatus.PENDING,
            lockedAt: null,
            attempts: { decrement: 1 },
          },
        });
        logger.debug(
          { reason: budget.reason, circuitReason: budget.circuitReason },
          'Released commentary batch without retry because daily budget/circuit blocked execution',
        );
        return 0;
      }
    }

    // Fallback mode when AI credentials are unconfigured (never labeled as real AI)
    if (!this.aiProvider.isConfigured()) {
      for (const job of claimed) {
        const line = buildGroundedFallbackCommentary({
          matchId: job.match_id,
          seq: job.seq,
          innings: job.innings,
          overNumber: job.over_number,
          ballInOver: job.ball_in_over,
          batter: job.batter,
          bowler: job.bowler,
          runs: job.runs,
          extras: job.extras,
          totalRuns: job.total_runs,
          extraType: job.extra_type,
          wicket: job.wicket,
          legal: job.legal,
        });
        await this.persistJobSuccess(job, line, 'deterministic-fallback');
      }
      return claimed.length;
    }

    const expectedSeqs = claimed.map((j) => j.seq);
    const ballPayload = claimed.map((job) => ({
      seq: job.seq,
      over: job.over_number,
      ballInOver: job.ball_in_over,
      innings: job.innings,
      batter: job.batter,
      bowler: job.bowler,
      runs: job.runs,
      extras: job.extras,
      totalRuns: job.total_runs,
      extraType: job.extra_type,
      wicket: job.wicket,
      legal: job.legal,
    }));

    try {
      const result = await this.aiProvider.complete({
        systemPrompt: [
          'Concise cricket commentator.',
          'Given JSON deliveries, return ONLY a JSON array: [{"seq":number,"commentary":string}].',
          'Exactly one short sentence per input seq. No skipped or duplicate seqs.',
          'Use ONLY supplied ball facts; never invent history or totals.',
        ].join(' '),
        userPrompt: JSON.stringify(ballPayload),
        maxTokens: Math.min(8192, Math.max(120, claimed.length * 60)),
        temperature: 0.4,
      });

      if (this.budgetService) {
        await this.budgetService.recordSuccess();
      }

      const { validBySeq, duplicateSeqs } = parseAndValidateBatchCommentary(
        result.content,
        expectedSeqs,
      );
      const providerLabel = `${result.provider}:${result.model}`;
      let persistedCount = 0;

      for (const job of claimed) {
        const line = validBySeq.get(job.seq);
        if (line) {
          await this.persistJobSuccess(job, line, providerLabel);
          persistedCount += 1;
        } else {
          const reason = duplicateSeqs.includes(job.seq)
            ? `Batch commentary returned duplicate seq ${job.seq}`
            : `Batch commentary omitted or returned invalid entry for seq ${job.seq}`;
          await this.persistJobRetryOrFailure(job, reason, 3_000, false);
        }
      }

      logger.debug(
        {
          claimed: claimed.length,
          completed: persistedCount,
          retried: claimed.length - persistedCount,
          provider: providerLabel,
        },
        'Processed batched commentary request',
      );

      return persistedCount;
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : String(error);

      if (this.budgetService) {
        await this.budgetService.recordFailure(error);
      }

      // On daily quota exhaustion or rate limit, keep jobs PENDING without consuming attempts
      if (
        error instanceof AiProviderError &&
        (error.code === 'QUOTA_EXHAUSTED' || error.code === 'RATE_LIMITED')
      ) {
        const delayMs = error.code === 'QUOTA_EXHAUSTED' ? 300_000 : 60_000;
        await this.prisma.commentaryJob.updateMany({
          where: { id: { in: claimed.map((j) => j.id) } },
          data: {
            status: CommentaryJobStatus.PENDING,
            lockedAt: null,
            attempts: { decrement: 1 },
            lastError: redactSecrets(rawMessage).slice(0, 500),
            nextAttemptAt: new Date(Date.now() + delayMs),
          },
        });
        logger.warn(
          {
            claimed: claimed.length,
            code: error.code,
            retryInMs: delayMs,
          },
          'Retaining pending commentary batch without failing jobs due to provider quota/rate limit',
        );
        return 0;
      }

      const { delayMs, nonRetryable } = this.computeRetryDelayMs(error, claimed[0].attempts);

      for (const job of claimed) {
        await this.persistJobRetryOrFailure(job, rawMessage, delayMs, nonRetryable);
      }

      return 0;
    }
  }
}
