import request from 'supertest';
import { ExtraType } from '@prisma/client';
import { createApp } from '../../src/app';
import { BallsRepository } from '../../src/modules/balls/balls.repository';
import { applyDelivery } from '../../src/modules/balls/scoring.service';
import { AdvisoryLock } from '../../src/modules/simulator/simulator.lock';
import { createTestPrisma, resetTestDatabase } from '../db.helper';

describe('Matches, Balls, Sequence & Advisory Lock — Integration Tests', () => {
  const prisma = createTestPrisma();
  const app = createApp(prisma);
  const ballsRepo = new BallsRepository(prisma);

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('GET /api/matches returns the seeded demo match with scoreboard fields', async () => {
    const res = await request(app).get('/api/matches');

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.matches)).toBe(true);
    const demo = res.body.matches.find((m: { id: string }) => m.id === 'demo');
    expect(demo).toBeDefined();
    expect(demo.overs).toBe('0.0');
    expect(demo.runRate).toBe(0);
    expect(demo.lastSeq).toBe(0);
  });

  it('persists balls with strictly increasing atomic sequence numbers and returns complete history via since=<seq>', async () => {
    let state = { innings: 1, totalRuns: 0, totalWickets: 0, legalBalls: 0 };

    const deliveries = [
      { batter: 'A', bowler: 'B', runs: 1, extras: 0, extraType: ExtraType.NONE, wicket: false },
      { batter: 'A', bowler: 'B', runs: 4, extras: 0, extraType: ExtraType.NONE, wicket: false },
      { batter: 'A', bowler: 'B', runs: 0, extras: 1, extraType: ExtraType.WIDE, wicket: false },
      { batter: 'A', bowler: 'B', runs: 0, extras: 0, extraType: ExtraType.NONE, wicket: true },
      { batter: 'C', bowler: 'B', runs: 6, extras: 0, extraType: ExtraType.NONE, wicket: false },
    ];

    for (const d of deliveries) {
      const computed = applyDelivery(state, d);
      await ballsRepo.commitBallAndUpdateMatch('demo', computed);
      state = computed.nextState;
    }

    const matchRes = await request(app).get('/api/matches');
    const demo = matchRes.body.matches.find((m: { id: string }) => m.id === 'demo');
    expect(demo.totalRuns).toBe(12);
    expect(demo.totalWickets).toBe(1);
    expect(demo.legalBalls).toBe(4);
    expect(demo.overs).toBe('0.4');
    expect(demo.lastSeq).toBe(5);
    expect(demo.runRate).toBe(18);

    const allBallsRes = await request(app).get('/api/matches/demo/balls?since=0');
    expect(allBallsRes.status).toBe(200);
    expect(Object.keys(allBallsRes.body)).toEqual(['balls']);
    expect(allBallsRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([1, 2, 3, 4, 5]);

    const sinceTwoRes = await request(app).get('/api/matches/demo/balls?since=2');
    expect(sinceTwoRes.status).toBe(200);
    expect(sinceTwoRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([3, 4, 5]);

    // Verify internal cursor pagination recovers all balls even with small pageSize
    const paginated = await ballsRepo.findBallsSince('demo', 0, undefined, 2);
    expect(paginated.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5]);
  });

  it('validates match existence and since query parameter on GET /api/matches/:id/balls', async () => {
    const missingMatch = await request(app).get('/api/matches/unknown-match/balls?since=0');
    expect(missingMatch.status).toBe(404);

    const negativeSince = await request(app).get('/api/matches/demo/balls?since=-1');
    expect(negativeSince.status).toBe(400);

    const alphaSince = await request(app).get('/api/matches/demo/balls?since=abc');
    expect(alphaSince.status).toBe(400);

    const floatSince = await request(app).get('/api/matches/demo/balls?since=2.5');
    expect(floatSince.status).toBe(400);
  });

  it('enforces single-owner exclusion using PostgreSQL advisory locks', async () => {
    const dbUrl = process.env.DATABASE_URL!;
    const lockKey = 'krikbuzz_test_advisory_lock_check';

    const lockA = new AdvisoryLock(dbUrl, lockKey);
    const lockB = new AdvisoryLock(dbUrl, lockKey);

    try {
      expect(await lockA.tryAcquire()).toBe(true);
      expect(await lockB.tryAcquire()).toBe(false);

      await lockA.release();
      expect(await lockB.tryAcquire()).toBe(true);
    } finally {
      await lockA.release();
      await lockB.release();
    }
  });
});
