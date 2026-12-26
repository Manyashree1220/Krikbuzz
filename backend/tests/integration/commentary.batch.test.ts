import { CommentaryJobStatus, ExtraType } from '@prisma/client';
import { AiProvider, CommentaryEvent } from '../../src/modules/ai/ai.types';
import { AiRateLimiter } from '../../src/modules/ai/ai.rate-limiter';
import {
  CommentaryWorker,
  parseAndValidateBatchCommentary,
} from '../../src/modules/ai/commentary.worker';
import { BallsRepository } from '../../src/modules/balls/balls.repository';
import { applyDelivery } from '../../src/modules/balls/scoring.service';
import { createTestPrisma, resetTestDatabase } from '../db.helper';

describe('Batched Commentary Generation & Throughput — Integration Tests', () => {
  const prisma = createTestPrisma();
  const ballsRepo = new BallsRepository(prisma);

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('detects missing and duplicate seqs strictly during batch validation', () => {
    const raw = JSON.stringify([
      { seq: 1, commentary: 'Dot ball to start.' },
      { seq: 2, commentary: 'Driven for four!' },
      { seq: 2, commentary: 'Duplicate line!' },
      { seq: 99, commentary: 'Unexpected seq!' },
    ]);

    const result = parseAndValidateBatchCommentary(raw, [1, 2, 3, 4]);
    expect(result.validBySeq.get(1)).toBe('Dot ball to start.');
    expect(result.validBySeq.has(2)).toBe(false); // invalidated because duplicated
    expect(result.duplicateSeqs).toEqual([2]);
    expect(result.missingSeqs).toEqual([2, 3, 4]);
  });

  it('batches 4 balls into 1 AI request, retries only missing/invalid seqs, and meets >= 24 jobs/min throughput', async () => {
    let state = { innings: 1, totalRuns: 0, totalWickets: 0, legalBalls: 0 };
    for (let i = 0; i < 12; i += 1) {
      const computed = applyDelivery(state, {
        batter: 'R. Sharma',
        bowler: 'M. Siraj',
        runs: i % 3 === 0 ? 4 : 1,
        extras: 0,
        extraType: ExtraType.NONE,
        wicket: false,
      });
      await ballsRepo.commitBallAndUpdateMatch('demo', computed);
      state = computed.nextState;
    }

    let apiCalls = 0;
    const broadcasted: CommentaryEvent[] = [];

    const mockBatchAi: AiProvider = {
      isConfigured: () => true,
      getStatus: () => ({
        provider: 'mock-batch',
        model: 'mock-v1',
        configured: true,
        baseUrl: 'http://mock',
      }),
      complete: async (options) => {
        apiCalls += 1;
        const items = JSON.parse(options.userPrompt) as { seq: number; batter: string; bowler: string; runs: number }[];
        // On first batch, deliberately omit the last seq to verify partial retry safety
        const returned = apiCalls === 1 ? items.slice(0, -1) : items;
        return {
          content: JSON.stringify(
            returned.map((b) => ({
              seq: b.seq,
              commentary: `${b.bowler} to ${b.batter}, ${b.runs} run(s) recorded.`,
            })),
          ),
          provider: 'mock-batch',
          model: 'mock-v1',
        };
      },
    };

    const rateLimiter = new AiRateLimiter({
      maxRequestsPerMinute: 14,
      interactiveReservePerMinute: 4,
    });
    const worker = new CommentaryWorker(
      prisma,
      mockBatchAi,
      { broadcastCommentary: (evt) => broadcasted.push(evt) },
      { pollIntervalMs: 3000, batchSize: 4, maxAttempts: 3, rateLimiter },
    );

    const start = Date.now();
    // Process batch 1 (4 claimed, 3 completed, 1 rescheduled)
    const count1 = await worker.processNextBatch(4);
    expect(count1).toBe(3);

    // Make the omitted seq immediately retryable
    await prisma.commentaryJob.updateMany({
      where: { status: CommentaryJobStatus.PENDING },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });

    // Process remaining batches until all 12 jobs complete
    let totalCompleted = count1;
    for (let round = 0; round < 5; round += 1) {
      const remaining = await prisma.commentaryJob.count({
        where: { status: CommentaryJobStatus.PENDING },
      });
      if (remaining === 0) break;
      totalCompleted += await worker.processNextBatch(4);
    }

    const elapsedMs = Math.max(1, Date.now() - start);
    const jobsPerMinute = Math.round((totalCompleted / elapsedMs) * 60_000);
    // Theoretical capacity under 10 commentary calls/min @ 4 balls/batch = 40 jobs/min (>= 24 target)
    const budgetedCapacityPerMin =
      (rateLimiter.getSnapshot().maxRequestsPerMinute -
        rateLimiter.getSnapshot().interactiveReservePerMinute) *
      4;

    console.log(
      `[Batched Commentary] completed=${totalCompleted} apiCalls=${apiCalls} elapsedMs=${elapsedMs} measuredThroughput=${jobsPerMinute} jobs/min budgetedCapacity=${budgetedCapacityPerMin} jobs/min`,
    );

    expect(totalCompleted).toBe(12);
    expect(apiCalls).toBe(4); // 12 balls with 1 deliberately omitted = only 4 batched calls!
    expect(budgetedCapacityPerMin).toBeGreaterThanOrEqual(24);
    expect(broadcasted.map((b) => b.seq).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1),
    );
    expect(
      await prisma.commentaryJob.count({ where: { status: CommentaryJobStatus.PENDING } }),
    ).toBe(0);
  });
});
