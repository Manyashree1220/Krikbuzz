import http from 'http';
import request from 'supertest';
import WebSocket from 'ws';
import { CommentaryJobStatus, ExtraType } from '@prisma/client';
import { createApp } from '../../src/app';
import { CommentaryWorker } from '../../src/modules/ai/commentary.worker';
import { UnconfiguredAiProvider } from '../../src/modules/ai/ai.provider';
import { BallsRepository } from '../../src/modules/balls/balls.repository';
import { applyDelivery } from '../../src/modules/balls/scoring.service';
import { MatchSimulatorService } from '../../src/modules/simulator/simulator.service';
import { WebSocketHub } from '../../src/modules/websocket/ws.hub';
import { attachWebSocketServer } from '../../src/modules/websocket/ws.server';
import { createTestPrisma, resetTestDatabase } from '../db.helper';

describe('Restart Recovery & Chat History API Contract — Integration Tests', () => {
  const prisma = createTestPrisma();

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('recovers simulator seq, stale PROCESSING commentary jobs, PENDING jobs, and WS replay after restart', async () => {
    // --- BEFORE "RESTART" ---
    const repo1 = new BallsRepository(prisma);
    let state = { innings: 1, totalRuns: 0, totalWickets: 0, legalBalls: 0 };
    for (let i = 0; i < 3; i += 1) {
      const computed = applyDelivery(state, {
        batter: 'R. Sharma',
        bowler: 'M. Siraj',
        runs: 2,
        extras: 0,
        extraType: ExtraType.NONE,
        wicket: false,
      });
      await repo1.commitBallAndUpdateMatch('demo', computed);
      state = computed.nextState;
    }

    // Simulate a worker crash leaving seq=1 stuck in PROCESSING with a stale lock
    await prisma.commentaryJob.update({
      where: { matchId_seq: { matchId: 'demo', seq: 1 } },
      data: {
        status: CommentaryJobStatus.PROCESSING,
        attempts: 1,
        lockedAt: new Date(Date.now() - 120_000),
      },
    });

    // --- SIMULATE PROCESS RESTART (fresh instances pointing to persisted DB) ---
    const repo2 = new BallsRepository(prisma);
    const hub2 = new WebSocketHub(repo2, {
      heartbeatIntervalMs: 60000,
      maxReplayBuffer: 1000,
      maxBufferedAmountBytes: 1048576,
    });
    const sim2 = new MatchSimulatorService(prisma, hub2, {
      matchId: 'demo',
      intervalMs: 60000,
      lockRetryMs: 60000,
      databaseUrl: process.env.DATABASE_URL!,
    });
    const worker2 = new CommentaryWorker(
      prisma,
      new UnconfiguredAiProvider(),
      hub2,
      { pollIntervalMs: 60000, batchSize: 4, maxAttempts: 3, staleLockMs: 60_000 },
    );

    // 1. Simulator continues seamlessly from seq 4 (never resets to 1)
    const resumedBall = await sim2.simulateSingleBall('demo');
    expect(resumedBall.seq).toBe(4);

    // 2. Worker reclaims stale PROCESSING seq=1 AND processes PENDING seq=2,3,4
    const recoveredCount = await worker2.processNextBatch(4);
    expect(recoveredCount).toBe(4);
    expect(
      await prisma.commentaryJob.count({ where: { status: CommentaryJobStatus.COMPLETED } }),
    ).toBe(4);

    // 3. Reconnecting WebSocket client receives seq 2, 3, 4 in strict order
    const app = createApp(prisma, { wsHub: hub2, simulatorService: sim2 });
    const server = http.createServer(app);
    const wsServer = attachWebSocketServer(server, hub2);

    let port = 0;
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve();
      });
    });

    try {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=1`);
      const replayed = await new Promise<number[]>((resolve, reject) => {
        const seqs: number[] = [];
        const t = setTimeout(() => reject(new Error(`Got seqs ${seqs}`)), 5000);
        ws.on('message', (raw) => {
          const parsed = JSON.parse(raw.toString()) as { type: string; seq: number };
          if (parsed.type === 'ball') {
            seqs.push(parsed.seq);
            if (seqs.length === 3) {
              clearTimeout(t);
              ws.close();
              resolve(seqs);
            }
          }
        });
      });
      expect(replayed).toEqual([2, 3, 4]);
    } finally {
      await sim2.stop();
      await worker2.stop();
      await wsServer.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('supports GET /api/matches/:id/chat history retrieval without breaking existing contracts', async () => {
    const app = createApp(prisma);
    const signup = await request(app).post('/api/auth/signup').send({
      name: 'History Fan',
      email: 'chathistory@test.com',
      password: 'securepassword123',
    });
    const token = signup.body.token as string;

    await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'First cheer!' });
    await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Second cheer!' });

    const historyRes = await request(app).get('/api/matches/demo/chat?limit=10');
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.messages.map((m: { text: string }) => m.text)).toEqual([
      'First cheer!',
      'Second cheer!',
    ]);
    expect(historyRes.body.messages[0]).toMatchObject({
      id: expect.any(String),
      userId: signup.body.user.id,
      name: 'History Fan',
      text: 'First cheer!',
    });

    expect((await request(app).get('/api/matches/demo/chat?limit=0')).status).toBe(400);
    expect((await request(app).get('/api/matches/missing/chat')).status).toBe(404);
  });
});
