import bcrypt from 'bcryptjs';
import request from 'supertest';
import { ExtraType, Role } from '@prisma/client';
import { createApp } from '../../src/app';
import { BallsRepository } from '../../src/modules/balls/balls.repository';
import { applyDelivery } from '../../src/modules/balls/scoring.service';
import { scoreCompletedOverPredictions } from '../../src/modules/predictions/predictions.repository';
import { createTestPrisma, resetTestDatabase } from '../db.helper';

describe('Predictions, Over Lifecycle & Leaderboard — Integration Tests', () => {
  const prisma = createTestPrisma();
  const app = createApp(prisma);
  const ballsRepo = new BallsRepository(prisma);

  async function signupFan(name: string, email: string): Promise<{ token: string; id: string }> {
    const res = await request(app).post('/api/auth/signup').send({
      name,
      email,
      password: 'securepassword123',
    });
    return { token: res.body.token as string, id: res.body.user.id as string };
  }

  async function createAdminToken(): Promise<string> {
    const hash = await bcrypt.hash('adminpassword123', 4);
    await prisma.user.create({
      data: {
        name: 'Admin User',
        email: 'admin@predictions.test',
        passwordHash: hash,
        role: Role.ADMIN,
      },
    });
    const res = await request(app).post('/api/auth/login').send({
      email: 'admin@predictions.test',
      password: 'adminpassword123',
    });
    return res.body.token as string;
  }

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('allows authenticated FAN users to submit predictions and rejects auth/role/validation errors', async () => {
    const fan = await signupFan('Fan One', 'fan1@test.com');
    const adminToken = await createAdminToken();

    const unauth = await request(app).post('/api/matches/demo/predictions').send({
      innings: 1,
      over: 1,
      bucket: '6-10',
    });
    expect(unauth.status).toBe(401);

    const adminRes = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(adminRes.status).toBe(403);

    const badBucket = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '12-20' });
    expect(badBucket.status).toBe(400);

    const ok = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(ok.status).toBe(201);
    expect(ok.body.prediction.bucket).toBe('6-10');
    expect(ok.body.prediction.over).toBe(1);
    expect(ok.body.prediction.pointsAwarded).toBeNull();
  });

  it('prevents duplicate predictions including simultaneous concurrent submissions', async () => {
    const fan = await signupFan('Race Fan', 'race@test.com');

    const attempts = Array.from({ length: 5 }, () =>
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ innings: 1, over: 3, bucket: '0-5' }),
    );

    const results = await Promise.all(attempts);
    const createdCount = results.filter((r) => r.status === 201).length;
    const conflictCount = results.filter((r) => r.status === 409).length;

    expect(createdCount).toBe(1);
    expect(conflictCount).toBe(4);

    const persisted = await prisma.prediction.count({
      where: { matchId: 'demo', userId: fan.id, innings: 1, overNumber: 3 },
    });
    expect(persisted).toBe(1);
  });

  it('locks predictions once the first delivery of an over transitions it to IN_PROGRESS', async () => {
    const fan = await signupFan('Late Fan', 'late@test.com');

    // Bowl 1 delivery in over 0 -> over 0 transitions UPCOMING -> IN_PROGRESS
    const computed = applyDelivery(
      { innings: 1, totalRuns: 0, totalWickets: 0, legalBalls: 0 },
      { batter: 'A', bowler: 'B', runs: 1, extras: 0, extraType: ExtraType.NONE, wicket: false },
    );
    await ballsRepo.commitBallAndUpdateMatch('demo', computed);

    const overRow = await prisma.over.findUnique({
      where: {
        matchId_cycle_innings_overNumber: {
          matchId: 'demo',
          cycle: 1,
          innings: 1,
          overNumber: 0,
        },
      },
    });
    expect(overRow?.status).toBe('IN_PROGRESS');

    const lockedRes = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });
    expect(lockedRes.status).toBe(409);

    // Upcoming over 1 is still open for predictions
    const openRes = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    expect(openRes.status).toBe(201);
  });

  it('serializes simultaneous prediction submission against over start without race bugs', async () => {
    const fan = await signupFan('Boundary Fan', 'boundary@test.com');
    const computed = applyDelivery(
      { innings: 1, totalRuns: 0, totalWickets: 0, legalBalls: 0 },
      { batter: 'A', bowler: 'B', runs: 4, extras: 0, extraType: ExtraType.NONE, wicket: false },
    );

    const [predRes] = await Promise.all([
      request(app)
        .post('/api/matches/demo/predictions')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ innings: 1, over: 0, bucket: '0-5' }),
      ballsRepo.commitBallAndUpdateMatch('demo', computed),
    ]);

    // Outcome MUST be cleanly either 201 (won lock before first ball) or 409 (locked after first ball)
    expect([201, 409]).toContain(predRes.status);
    const overRow = await prisma.over.findUnique({
      where: {
        matchId_cycle_innings_overNumber: {
          matchId: 'demo',
          cycle: 1,
          innings: 1,
          overNumber: 0,
        },
      },
    });
    expect(overRow?.status).toBe('IN_PROGRESS');
  });

  it('auto-scores predictions on over completion (including extras), prevents double scoring, and ranks leaderboard deterministically', async () => {
    const fanExact = await signupFan('Alice Exact', 'alice@test.com');
    const fanAdjacent = await signupFan('Bob Adjacent', 'bob@test.com');
    const fanMiss = await signupFan('Charlie Miss', 'charlie@test.com');

    // Submit predictions for over 0 before it starts
    // Actual over total will be 12 (includes 1 wide extra) -> bucket "11+"
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanExact.token}`)
      .send({ innings: 1, over: 0, bucket: '11+' });
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanAdjacent.token}`)
      .send({ innings: 1, over: 0, bucket: '6-10' });
    await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanMiss.token}`)
      .send({ innings: 1, over: 0, bucket: '0-5' });

    // Simulate over 0: total runs = 4+1+1(wd)+1+2+2+1 = 12 runs -> bucket "11+"
    let state = { innings: 1, totalRuns: 0, totalWickets: 0, legalBalls: 0 };
    const deliveries = [
      { runs: 4, extras: 0, extraType: ExtraType.NONE },
      { runs: 1, extras: 0, extraType: ExtraType.NONE },
      { runs: 0, extras: 1, extraType: ExtraType.WIDE }, // extra counts toward over runs!
      { runs: 1, extras: 0, extraType: ExtraType.NONE },
      { runs: 2, extras: 0, extraType: ExtraType.NONE },
      { runs: 2, extras: 0, extraType: ExtraType.NONE },
      { runs: 1, extras: 0, extraType: ExtraType.NONE }, // 6th legal ball completes over 0
    ];

    for (const d of deliveries) {
      const computed = applyDelivery(state, {
        batter: 'Batter',
        bowler: 'Bowler',
        runs: d.runs,
        extras: d.extras,
        extraType: d.extraType,
        wicket: false,
      });
      await ballsRepo.commitBallAndUpdateMatch('demo', computed);
      state = computed.nextState;
    }

    const overRow = await prisma.over.findUnique({
      where: {
        matchId_cycle_innings_overNumber: {
          matchId: 'demo',
          cycle: 1,
          innings: 1,
          overNumber: 0,
        },
      },
    });
    expect(overRow?.status).toBe('COMPLETED');
    expect(overRow?.totalRuns).toBe(12);
    expect(overRow?.scoredAt).not.toBeNull();

    // Attempt double-scoring -> must score 0 rows
    const rescored = await prisma.$transaction((tx) =>
      scoreCompletedOverPredictions(tx, 'demo', 1, 1, 0, 12),
    );
    expect(rescored).toBe(0);

    const lbRes = await request(app).get('/api/matches/demo/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.leaderboard).toEqual([
      {
        rank: 1,
        userId: fanExact.id,
        name: 'Alice Exact',
        totalPoints: 10,
        correctPredictions: 1,
        totalPredictions: 1,
      },
      {
        rank: 2,
        userId: fanAdjacent.id,
        name: 'Bob Adjacent',
        totalPoints: 3,
        correctPredictions: 0,
        totalPredictions: 1,
      },
      {
        rank: 3,
        userId: fanMiss.id,
        name: 'Charlie Miss',
        totalPoints: 0,
        correctPredictions: 0,
        totalPredictions: 1,
      },
    ]);

    // GET /api/matches/:id/predictions requires auth and returns only the caller's predictions
    const unauthPreds = await request(app).get('/api/matches/demo/predictions');
    expect(unauthPreds.status).toBe(401);

    const exactMine = await request(app)
      .get('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanExact.token}`);
    expect(exactMine.status).toBe(200);
    expect(exactMine.body.target).toMatchObject({
      cycle: 1,
      innings: 1,
      over: 2,
      status: 'open',
    });
    expect(exactMine.body.mine).toHaveLength(1);
    expect(exactMine.body.mine[0]).toMatchObject({
      userId: fanExact.id,
      over: 0,
      bucket: '11+',
      pointsAwarded: 10,
      actualRuns: 12,
      isCorrect: true,
    });
  });
});
