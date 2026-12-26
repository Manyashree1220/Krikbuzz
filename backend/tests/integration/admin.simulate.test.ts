import bcrypt from 'bcryptjs';
import request from 'supertest';
import { Role } from '@prisma/client';
import { createApp } from '../../src/app';
import { BallsRepository } from '../../src/modules/balls/balls.repository';
import { MatchSimulatorService } from '../../src/modules/simulator/simulator.service';
import { WebSocketHub } from '../../src/modules/websocket/ws.hub';
import { createTestPrisma, resetTestDatabase } from '../db.helper';

describe('Admin Simulation Endpoint — Integration Tests', () => {
  const prisma = createTestPrisma();
  const ballsRepo = new BallsRepository(prisma);
  const wsHub = new WebSocketHub(ballsRepo, {
    heartbeatIntervalMs: 60000,
    maxReplayBuffer: 1000,
    maxBufferedAmountBytes: 1048576,
  });
  const simulator = new MatchSimulatorService(prisma, wsHub, {
    matchId: 'demo',
    intervalMs: 60000,
    lockRetryMs: 60000,
    databaseUrl: process.env.DATABASE_URL!,
  });
  const app = createApp(prisma, { wsHub, simulatorService: simulator });

  beforeEach(async () => {
    await resetTestDatabase(prisma);
  });

  afterAll(async () => {
    await simulator.stop();
    wsHub.closeAll();
    await prisma.$disconnect();
  });

  it('rejects unauthenticated (401) and FAN (403) requests, and allows ADMIN (200) controlled ticks', async () => {
    const unauth = await request(app).post('/api/matches/demo/simulate').send({ count: 1 });
    expect(unauth.status).toBe(401);

    const fanRes = await request(app).post('/api/matches/demo/signup').send({});
    expect(fanRes.status).toBe(404); // sanity route isolation

    const signup = await request(app).post('/api/auth/signup').send({
      name: 'Fan User',
      email: 'fan@sim.test',
      password: 'securepassword123',
    });
    const fanForbidden = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${signup.body.token}`)
      .send({ count: 1 });
    expect(fanForbidden.status).toBe(403);

    const adminHash = await bcrypt.hash('adminpassword123', 4);
    await prisma.user.create({
      data: {
        name: 'Admin Sim',
        email: 'admin@sim.test',
        passwordHash: adminHash,
        role: Role.ADMIN,
      },
    });
    const adminLogin = await request(app).post('/api/auth/login').send({
      email: 'admin@sim.test',
      password: 'adminpassword123',
    });

    // Reject attempts to directly manipulate scoreboard fields
    const spoofed = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminLogin.body.token}`)
      .send({ count: 1, totalRuns: 999 });
    expect(spoofed.status).toBe(400);

    // Trigger 2 controlled ticks as ADMIN
    const okRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminLogin.body.token}`)
      .send({ count: 2 });

    expect(okRes.status).toBe(200);
    expect(okRes.body.simulatedCount).toBe(2);
    expect(okRes.body.balls.map((b: { seq: number }) => b.seq)).toEqual([1, 2]);
    // Controlled tick must NOT start an uncontrolled background loop
    expect(simulator.isActive()).toBe(false);

    // Durable commentary jobs created for both simulated balls
    const jobs = await prisma.commentaryJob.count({ where: { matchId: 'demo' } });
    expect(jobs).toBe(2);
  });
});
