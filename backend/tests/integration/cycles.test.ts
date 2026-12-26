import request from 'supertest';
import { createApp } from '../../src/app';
import { MatchSimulatorService } from '../../src/modules/simulator/simulator.service';
import { createTestPrisma, resetTestDatabase } from '../db.helper';

describe('Simulation Cycle Consistency (2 Full Cycles) — Integration Tests', () => {
  const prisma = createTestPrisma();
  const app = createApp(prisma);

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('isolates overs, stats, Ask the Match, and prediction uniqueness across 2 full cycles while keeping global seq monotonic', async () => {
    // 1-over innings (maxLegalBallsPerInnings = 6) so 2 complete cycles run rapidly
    const sim = new MatchSimulatorService(prisma, null, {
      matchId: 'demo',
      intervalMs: 60_000,
      lockRetryMs: 60_000,
      databaseUrl: process.env.DATABASE_URL!,
      maxLegalBallsPerInnings: 6,
    });

    const signup = await request(app).post('/api/auth/signup').send({
      name: 'Cycle Fan',
      email: 'cyclefan@test.com',
      password: 'securepassword123',
    });
    const fanToken = signup.body.token as string;

    // Submit prediction for Cycle 1, Innings 1, Over 0 before Cycle 1 starts
    const predC1 = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(predC1.status).toBe(201);
    expect(predC1.body.prediction.cycle).toBe(1);

    // Advance simulator until Cycle 1 completes (currentCycle transitions 1 -> 2)
    let cycle1Seqs: number[] = [];
    for (let safety = 0; safety < 40; safety += 1) {
      const mBefore = await prisma.match.findUnique({ where: { id: 'demo' } });
      if (mBefore!.currentCycle >= 2) break;
      const b = await sim.simulateSingleBall('demo');
      cycle1Seqs.push(b.seq);
    }

    const afterCycle1 = await prisma.match.findUnique({ where: { id: 'demo' } });
    expect(afterCycle1?.currentCycle).toBe(2);
    expect(afterCycle1?.currentInnings).toBe(1);

    // Submit prediction for Cycle 2, Innings 1, Over 0 — MUST succeed (same innings/over, new cycle!)
    const predC2 = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    expect(predC2.status).toBe(201);
    expect(predC2.body.prediction.cycle).toBe(2);

    // Advance simulator until Cycle 2 completes (currentCycle transitions 2 -> 3)
    const cycle2Seqs: number[] = [];
    let midCycle2LastOverRuns = -1;
    let midCycle2Deliveries = -1;

    for (let safety = 0; safety < 40; safety += 1) {
      const mBefore = await prisma.match.findUnique({ where: { id: 'demo' } });
      if (mBefore!.currentCycle >= 3) break;
      const b = await sim.simulateSingleBall('demo');
      cycle2Seqs.push(b.seq);

      // Capture Ask the Match stats mid-way through Cycle 2, Innings 1, Over 0
      if (mBefore?.currentInnings === 1 && mBefore.legalBalls === 2) {
        const askRes = await request(app)
          .post('/api/matches/demo/ask')
          .send({ question: 'What happened in the last over?' });
        expect(askRes.status).toBe(200);
        midCycle2LastOverRuns = askRes.body.facts.runs as number;
        midCycle2Deliveries = askRes.body.facts.deliveries as number;

        const actualCycle2Innings1Balls = await prisma.ball.findMany({
          where: { matchId: 'demo', cycle: 2, innings: 1, overNumber: 0 },
        });
        const expectedRuns = actualCycle2Innings1Balls.reduce((s, row) => s + row.totalRuns, 0);
        expect(midCycle2LastOverRuns).toBe(expectedRuns);
        expect(midCycle2Deliveries).toBe(actualCycle2Innings1Balls.length);
      }
    }

    const afterCycle2 = await prisma.match.findUnique({ where: { id: 'demo' } });
    expect(afterCycle2?.currentCycle).toBe(3);

    // Global seq MUST strictly increase across both cycles with zero resets or gaps
    const allSeqs = [...cycle1Seqs, ...cycle2Seqs];
    expect(allSeqs).toEqual(Array.from({ length: allSeqs.length }, (_, i) => i + 1));

    // Historical Cycle 1 AND Cycle 2 balls remain fully preserved in DB
    const c1Count = await prisma.ball.count({ where: { matchId: 'demo', cycle: 1 } });
    const c2Count = await prisma.ball.count({ where: { matchId: 'demo', cycle: 2 } });
    expect(c1Count).toBeGreaterThanOrEqual(12);
    expect(c2Count).toBeGreaterThanOrEqual(12);

    // Leaderboard supports both total across cycles AND per-cycle filtering
    const lbAll = await request(app).get('/api/matches/demo/leaderboard');
    expect(lbAll.status).toBe(200);
    expect(lbAll.body.leaderboard[0].totalPredictions).toBe(2);

    const lbC1 = await request(app).get('/api/matches/demo/leaderboard?cycle=1');
    expect(lbC1.status).toBe(200);
    expect(lbC1.body.cycle).toBe(1);
    expect(lbC1.body.leaderboard[0].totalPredictions).toBe(1);

    const lbC2 = await request(app).get('/api/matches/demo/leaderboard?cycle=2');
    expect(lbC2.status).toBe(200);
    expect(lbC2.body.cycle).toBe(2);
    expect(lbC2.body.leaderboard[0].totalPredictions).toBe(1);

    await sim.stop();
  });
});
