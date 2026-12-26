import { CommentaryJobStatus, ExtraType } from '@prisma/client';
import request from 'supertest';
import { createApp } from '../../src/app';
import { AiBudgetService } from '../../src/modules/ai/ai.budget';
import { AiProviderError } from '../../src/modules/ai/ai.errors';
import { AiProvider, CommentaryEvent } from '../../src/modules/ai/ai.types';
import { AskMatchService } from '../../src/modules/ai/ask.service';
import { CommentaryWorker } from '../../src/modules/ai/commentary.worker';
import { normalizeGeminiError, parseRetryAfterMs } from '../../src/modules/ai/gemini.provider';
import { ModerationService } from '../../src/modules/ai/moderation.service';
import { BallsRepository } from '../../src/modules/balls/balls.repository';
import { applyDelivery } from '../../src/modules/balls/scoring.service';
import { createTestPrisma, resetTestDatabase } from '../db.helper';

describe('Zero-Budget AI Optimization — Budget, 100-Ball Batching & Circuit Breaker', () => {
  const prisma = createTestPrisma();
  const ballsRepo = new BallsRepository(prisma);

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('correctly classifies Google daily quota 429 (even with "Please retry in") as non-retryable QUOTA_EXHAUSTED', () => {
    const dailyErr = Object.assign(
      new Error(
        'Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 500, GenerateRequestsPerDayPerProjectPerModel-FreeTier. Please retry in 19h21m21.247s. retryDelay: "69643s"',
      ),
      { status: 429 },
    );
    const normalized = normalizeGeminiError(dailyErr, 'fake-key-123456');
    expect(normalized.code).toBe('QUOTA_EXHAUSTED');
    expect(normalized.retryable).toBe(false);
    expect(normalized.retryAfterMs).toBe(69_643_000);

    const perMinuteErr = Object.assign(
      new Error('Rate limit exceeded: requests per minute. Please retry in 12s.'),
      { status: 429 },
    );
    const normalizedMin = normalizeGeminiError(perMinuteErr, 'fake-key-123456');
    expect(normalizedMin.code).toBe('RATE_LIMITED');
    expect(normalizedMin.retryable).toBe(true);
    expect(normalizedMin.retryAfterMs).toBe(12_000);

    expect(parseRetryAfterMs('Please retry in 1h2m3s')).toBe((3600 + 120 + 3) * 1000);
  });

  it('batches 100 deliveries into a SINGLE Gemini request, validates all seqs, and retries only missing/duplicate entries', async () => {
    let state = { innings: 1, totalRuns: 0, totalWickets: 0, legalBalls: 0 };
    for (let i = 0; i < 100; i += 1) {
      if (state.legalBalls >= 120) {
        state = { innings: 2, totalRuns: 0, totalWickets: 0, legalBalls: 0 };
      }
      const computed = applyDelivery(state, {
        batter: 'V. Kohli',
        bowler: 'J. Bumrah',
        runs: i % 4 === 0 ? 4 : 1,
        extras: 0,
        extraType: ExtraType.NONE,
        wicket: false,
      });
      await ballsRepo.commitBallAndUpdateMatch('demo', computed);
      state = computed.nextState;
    }

    let apiCalls = 0;
    const broadcasted: CommentaryEvent[] = [];
    const mockAi: AiProvider = {
      isConfigured: () => true,
      getStatus: () => ({ provider: 'mock-100', model: 'm1', configured: true, baseUrl: null }),
      complete: async (options) => {
        apiCalls += 1;
        const input = JSON.parse(options.userPrompt) as { seq: number; runs: number }[];
        if (apiCalls === 1) {
          expect(input).toHaveLength(100);
          // Deliberately omit seq 100 AND duplicate seq 99
          const partial = [
            ...input.slice(0, 99),
            { seq: 99, commentary: 'Duplicate line for 99.' },
          ];
          return {
            content: JSON.stringify(
              partial.map((p) => ({
                seq: p.seq,
                commentary: `Ball ${p.seq} scored ${'runs' in p ? p.runs : 1}.`,
              })),
            ),
            provider: 'mock-100',
            model: 'm1',
          };
        }
        expect(input.map((b) => b.seq).sort((a, b) => a - b)).toEqual([99, 100]);
        return {
          content: JSON.stringify(
            input.map((b) => ({ seq: b.seq, commentary: `Recovered ball ${b.seq}.` })),
          ),
          provider: 'mock-100',
          model: 'm1',
        };
      },
    };

    const budget = new AiBudgetService(prisma, {
      globalDailyBudget: 450,
      commentaryDailyBudget: 350,
      interactiveDailyBudget: 100,
      safetyReserve: 50,
    });
    const worker = new CommentaryWorker(
      prisma,
      mockAi,
      { broadcastCommentary: (evt) => broadcasted.push(evt) },
      { pollIntervalMs: 15_000, batchSize: 100, maxAttempts: 3, budgetService: budget },
    );

    const firstPass = await worker.processNextBatch(100);
    expect(firstPass).toBe(98); // 99 invalidated (dup), 100 omitted
    expect(apiCalls).toBe(1);

    await prisma.commentaryJob.updateMany({
      where: { status: CommentaryJobStatus.PENDING },
      data: { nextAttemptAt: new Date(Date.now() - 1000) },
    });

    const secondPass = await worker.processNextBatch(100);
    expect(secondPass).toBe(2);
    expect(apiCalls).toBe(2);

    const snap = await budget.getSnapshot();
    expect(snap.commentaryUsed).toBe(2);
    expect(snap.globalUsed).toBe(2);
    expect(snap.remainingCommentary).toBe(348);
    expect(snap.remainingInteractive).toBe(100);
    expect(broadcasted).toHaveLength(100);
  });

  it('enforces persistent daily budget separation (350 commentary / 100 interactive / 50 safety reserve) across restarts', async () => {
    const budget1 = new AiBudgetService(prisma, {
      globalDailyBudget: 3,
      commentaryDailyBudget: 2,
      interactiveDailyBudget: 1,
      safetyReserve: 50,
    });

    expect((await budget1.tryConsume('commentary')).allowed).toBe(true);
    expect((await budget1.tryConsume('commentary')).allowed).toBe(true);
    // Commentary capped at 2; MUST NOT eat into the interactive reservation!
    const thirdCommentary = await budget1.tryConsume('commentary');
    expect(thirdCommentary.allowed).toBe(false);
    expect(thirdCommentary.reason).toBe('COMMENTARY_DAILY_LIMIT');

    // Simulate process restart with a fresh service instance backed by the same DB
    const budget2 = new AiBudgetService(prisma, {
      globalDailyBudget: 3,
      commentaryDailyBudget: 2,
      interactiveDailyBudget: 1,
      safetyReserve: 50,
    });

    expect((await budget2.tryConsume('ask')).allowed).toBe(true);
    const secondInteractive = await budget2.tryConsume('moderation');
    expect(secondInteractive.allowed).toBe(false);
    expect(secondInteractive.reason).toBe('GLOBAL_DAILY_LIMIT');
  });

  it('opens circuit on daily quota exhaustion, stops futile retries, keeps pending commentary intact, and prevents chat latency stall', async () => {
    const computed = applyDelivery(
      { innings: 1, totalRuns: 0, totalWickets: 0, legalBalls: 0 },
      { batter: 'R. Sharma', bowler: 'M. Siraj', runs: 4, extras: 0, extraType: ExtraType.NONE, wicket: false },
    );
    await ballsRepo.commitBallAndUpdateMatch('demo', computed);

    let aiCalls = 0;
    const quotaAi: AiProvider = {
      isConfigured: () => true,
      getStatus: () => ({ provider: 'gemini', model: 'gemini-3.5-flash-lite', configured: true, baseUrl: null }),
      complete: async () => {
        aiCalls += 1;
        throw new AiProviderError('QUOTA_EXHAUSTED', 'Daily quota exceeded', {
          retryable: false,
          statusCode: 429,
          retryAfterMs: 3600 * 1000,
        });
      },
    };

    const budget = new AiBudgetService(prisma, {
      globalDailyBudget: 450,
      commentaryDailyBudget: 350,
      interactiveDailyBudget: 100,
      safetyReserve: 50,
    });
    const worker = new CommentaryWorker(
      prisma,
      quotaAi,
      { broadcastCommentary: () => undefined },
      { pollIntervalMs: 15_000, batchSize: 100, maxAttempts: 3, budgetService: budget },
    );

    // 1. First commentary batch hits QUOTA_EXHAUSTED -> opens circuit, retains PENDING job with 0 failed attempts
    await worker.processNextBatch(100);
    expect(aiCalls).toBe(1);

    const jobAfter = await prisma.commentaryJob.findFirst();
    expect(jobAfter?.status).toBe(CommentaryJobStatus.PENDING);
    expect(jobAfter?.attempts).toBe(0);

    // 2. Subsequent worker call skips Gemini completely (queue retained!)
    await worker.processNextBatch(100);
    expect(aiCalls).toBe(1);

    const metrics = await worker.getMetrics();
    expect(metrics.status).toBe('delayed_quota');
    expect(metrics.pending).toBe(1);

    // 3. Chat moderation during open circuit is INSTANT (0 Gemini calls), fails closed on ambiguous, allows cheers
    const moderation = new ModerationService(quotaAi, undefined, budget);
    const t0 = Date.now();
    const ambiguous = await moderation.moderate('you suck shut up');
    const elapsedMs = Date.now() - t0;
    expect(ambiguous.allowed).toBe(false);
    expect(ambiguous.provider).toBe('fail-closed-fallback');
    expect(elapsedMs).toBeLessThan(200);
    expect(aiCalls).toBe(1);

    const safeCheer = await moderation.moderate('What a six!');
    expect(safeCheer.allowed).toBe(true);
    expect(safeCheer.provider).toBe('rule-safe-fastpath');
    expect(aiCalls).toBe(1);

    // 4. Ask the Match during open circuit returns grounded DB answer instantly (0 Gemini calls)
    const askService = new AskMatchService(prisma, quotaAi, undefined, budget);
    const askRes = await askService.answerQuestion('demo', 'What happened in the last over?');
    expect(askRes.grounded).toBe(true);
    expect(askRes.provider).toBe('deterministic-db');
    expect(askRes.answer).toContain('4 run(s)');
    expect(aiCalls).toBe(1);

    // 5. Status endpoint reports honest delayed state with zero leaked secrets
    const app = createApp(prisma, {
      aiProvider: quotaAi,
      aiBudgetService: budget,
      commentaryWorker: worker,
    });
    const statusRes = await request(app).get('/api/ai/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.circuitBreaker.state).toBe('OPEN');
    expect(statusRes.body.circuitBreaker.reason).toBe('DAILY_QUOTA_EXHAUSTED');
    expect(statusRes.body.commentaryQueue.status).toBe('delayed_quota');
    expect(statusRes.body.commentaryQueue.pending).toBe(1);
    expect(statusRes.body.budget.safetyReserve).toBe(50);
    expect(JSON.stringify(statusRes.body)).not.toMatch(/AIza|AQ\.|GEMINI_API_KEY/);
  });

  it('uses deterministic safe fast-path for short cricket cheers without calling Gemini', async () => {
    const spyAi: AiProvider = {
      isConfigured: () => true,
      getStatus: () => ({ provider: 'gemini', model: 'm', configured: true, baseUrl: null }),
      complete: jest.fn(),
    };
    const moderation = new ModerationService(spyAi);

    const r1 = await moderation.moderate('What a six!');
    const r2 = await moderation.moderate('Great bowling!');
    const r3 = await moderation.moderate('Go Mumbai!');
    const r4 = await moderation.moderate('You are a fucking idiot');

    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(true);
    expect(r4.allowed).toBe(false);
    expect(spyAi.complete).not.toHaveBeenCalled();
  });

  it('opens transient provider outage circuit after 3 consecutive failures', async () => {
    const budget = new AiBudgetService(prisma, {
      globalDailyBudget: 450,
      commentaryDailyBudget: 350,
      interactiveDailyBudget: 100,
      safetyReserve: 50,
      transientFailureThreshold: 3,
      providerOutageCooldownMs: 60_000,
    });
    const err = new AiProviderError('PROVIDER_ERROR', '503 outage', { retryable: true, statusCode: 503 });
    expect((await budget.recordFailure(err)).opened).toBe(false);
    expect((await budget.recordFailure(err)).opened).toBe(false);
    const third = await budget.recordFailure(err);
    expect(third.opened).toBe(true);
    expect(third.reason).toBe('PROVIDER_OUTAGE');

    const check = await budget.canProceed('ask');
    expect(check.allowed).toBe(false);
    expect(check.reason).toBe('CIRCUIT_OPEN');
    expect(check.circuitReason).toBe('PROVIDER_OUTAGE');
  });

  it('opens circuit immediately on AUTH_ERROR and MODEL_ERROR without retrying', async () => {
    const budget = new AiBudgetService(prisma, {
      globalDailyBudget: 450,
      commentaryDailyBudget: 350,
      interactiveDailyBudget: 100,
      safetyReserve: 50,
    });
    const authRes = await budget.recordFailure(
      new AiProviderError('AUTH_ERROR', 'Invalid key', { retryable: false, statusCode: 401 }),
    );
    expect(authRes.opened).toBe(true);
    expect(authRes.reason).toBe('AUTH_ERROR');

    await resetTestDatabase(prisma);
    const modelRes = await budget.recordFailure(
      new AiProviderError('MODEL_ERROR', 'Model not found', { retryable: false, statusCode: 404 }),
    );
    expect(modelRes.opened).toBe(true);
    expect(modelRes.reason).toBe('MODEL_ERROR');
  });
});
