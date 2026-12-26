import http from 'http';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import WebSocket from 'ws';
import { Role } from '@prisma/client';
import { createApp } from '../../src/app';
import { AiProvider } from '../../src/modules/ai/ai.types';
import { ModerationService } from '../../src/modules/ai/moderation.service';
import { BallsRepository } from '../../src/modules/balls/balls.repository';
import { WebSocketHub } from '../../src/modules/websocket/ws.hub';
import { attachWebSocketServer } from '../../src/modules/websocket/ws.server';
import { createTestPrisma, resetTestDatabase } from '../db.helper';

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
}

describe('Realtime Fan Chat, Rate Limit & Moderation — Integration Tests', () => {
  const prisma = createTestPrisma();
  const ballsRepo = new BallsRepository(prisma);

  let server: http.Server;
  let wsHub: WebSocketHub;
  let wsClose: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  let port: number;

  const failingAiProvider: AiProvider = {
    isConfigured: () => true,
    getStatus: () => ({
      provider: 'mock-timeout',
      model: 'mock',
      configured: true,
      baseUrl: 'http://localhost:0',
    }),
    complete: async () => {
      throw new Error('AI provider request timed out');
    },
  };

  async function signupFan(name: string, email: string): Promise<{ token: string; id: string }> {
    const res = await request(app).post('/api/auth/signup').send({
      name,
      email,
      password: 'securepassword123',
    });
    return { token: res.body.token as string, id: res.body.user.id as string };
  }

  beforeEach(async () => {
    await resetTestDatabase(prisma);
    wsHub = new WebSocketHub(ballsRepo, {
      heartbeatIntervalMs: 60000,
      maxReplayBuffer: 1000,
      maxBufferedAmountBytes: 1048576,
    });
    const moderationService = new ModerationService(failingAiProvider);
    app = createApp(prisma, { wsHub, aiProvider: failingAiProvider, moderationService });
    server = http.createServer(app);
    const attached = attachWebSocketServer(server, wsHub);
    wsClose = attached.close;

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        port = typeof addr === 'object' && addr ? addr.port : 0;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await wsClose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('enforces FAN auth, rejects empty/overlong messages, and ignores spoofed userId', async () => {
    const fan = await signupFan('Rohit Fan', 'rohit@chat.test');

    const adminHash = await bcrypt.hash('adminpassword123', 4);
    await prisma.user.create({
      data: { name: 'Admin', email: 'admin@chat.test', passwordHash: adminHash, role: Role.ADMIN },
    });
    const adminLogin = await request(app).post('/api/auth/login').send({
      email: 'admin@chat.test',
      password: 'adminpassword123',
    });

    expect((await request(app).post('/api/matches/demo/chat').send({ text: 'Hi' })).status).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${adminLogin.body.token}`)
          .send({ text: 'Hi' })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${fan.token}`)
          .send({ text: '   ' })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${fan.token}`)
          .send({ text: 'x'.repeat(501) })
      ).status,
    ).toBe(400);

    const okRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'What a brilliant six!', userId: 'spoofed-id', name: 'Hacker' });

    expect(okRes.status).toBe(201);
    expect(okRes.body.message.userId).toBe(fan.id);
    expect(okRes.body.message.name).toBe('Rohit Fan');
    expect(okRes.body.message.text).toBe('What a brilliant six!');
  });

  it('persists and broadcasts accepted chat messages over WebSocket in exact required format', async () => {
    const fan = await signupFan('MS Fan', 'ms@chat.test');
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    await waitForOpen(ws);

    const chatPromise = new Promise<{ type: string; message: Record<string, unknown> }>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Timed out waiting for chat WS event')), 5000);
      ws.on('message', (raw) => {
        const parsed = JSON.parse(raw.toString()) as { type: string; message: Record<string, unknown> };
        if (parsed.type === 'chat') {
          clearTimeout(t);
          resolve(parsed);
        }
      });
    });

    await new Promise((r) => setTimeout(r, 80));
    const postRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Helicopter shot!' });

    expect(postRes.status).toBe(201);
    const wsEvent = await chatPromise;

    expect(wsEvent).toEqual({
      type: 'chat',
      message: {
        id: postRes.body.message.id,
        userId: fan.id,
        name: 'MS Fan',
        text: 'Helicopter shot!',
        createdAt: postRes.body.message.createdAt,
      },
    });

    const dbCount = await prisma.chatMessage.count({ where: { matchId: 'demo', userId: fan.id } });
    expect(dbCount).toBe(1);

    ws.close();
  });

  it('blocks abusive content with HTTP 422 even when AI moderation provider times out, and never persists or broadcasts it', async () => {
    const fan = await signupFan('Clean Check', 'mod@chat.test');
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    await waitForOpen(ws);

    let receivedChat = false;
    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString()) as { type: string };
      if (parsed.type === 'chat') receivedChat = true;
    });

    // Abusive message must be blocked by fallback rules with HTTP 422
    const blockedRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'You are a fucking idiot' });

    expect(blockedRes.status).toBe(422);
    expect(blockedRes.body.error.code).toBe('MODERATION_REJECTED');

    // Clean message still allowed when AI provider times out (fallback)
    const allowedRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Superb bowling spell!' });
    expect(allowedRes.status).toBe(201);

    await new Promise((r) => setTimeout(r, 80));
    expect(receivedChat).toBe(true);

    const messages = await prisma.chatMessage.findMany({ where: { matchId: 'demo' } });
    expect(messages).toHaveLength(1);
    expect(messages[0].text).toBe('Superb bowling spell!');

    ws.close();
  });

  it('enforces 5 messages per 10 seconds sequentially and under simultaneous race requests', async () => {
    const fan = await signupFan('Spammer Fan', 'spam@chat.test');

    // Sequential 1..5 pass, 6th rejected with 429
    for (let i = 1; i <= 5; i += 1) {
      const res = await request(app)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fan.token}`)
        .send({ text: `Cheer ${i}` });
      expect(res.status).toBe(201);
    }

    const sixth = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fan.token}`)
      .send({ text: 'Cheer 6' });
    expect(sixth.status).toBe(429);

    // Concurrent race with a second fan: 10 simultaneous requests -> exactly 5 x 201 and 5 x 429
    const raceFan = await signupFan('Concurrent Fan', 'concurrent@chat.test');
    const burst = await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        request(app)
          .post('/api/matches/demo/chat')
          .set('Authorization', `Bearer ${raceFan.token}`)
          .send({ text: `Burst message ${idx}` }),
      ),
    );

    const okCount = burst.filter((r) => r.status === 201).length;
    const limitedCount = burst.filter((r) => r.status === 429).length;
    expect(okCount).toBe(5);
    expect(limitedCount).toBe(5);

    const persisted = await prisma.chatMessage.count({
      where: { matchId: 'demo', userId: raceFan.id },
    });
    expect(persisted).toBe(5);
  });
});
