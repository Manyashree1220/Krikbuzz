import http from 'http';
import WebSocket from 'ws';
import { ExtraType } from '@prisma/client';
import { createApp } from '../../src/app';
import { BallsRepository, toBroadcastBallEvent } from '../../src/modules/balls/balls.repository';
import { BroadcastBallEvent } from '../../src/modules/balls/balls.types';
import { applyDelivery } from '../../src/modules/balls/scoring.service';
import { WebSocketHub } from '../../src/modules/websocket/ws.hub';
import { attachWebSocketServer } from '../../src/modules/websocket/ws.server';
import { createTestPrisma, resetTestDatabase } from '../db.helper';

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
}

function waitForClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once('close', (code, reason) => resolve({ code, reason: reason.toString() }));
  });
}

function collectBalls(ws: WebSocket, count: number, timeoutMs = 10000): Promise<BroadcastBallEvent[]> {
  return new Promise((resolve, reject) => {
    const received: BroadcastBallEvent[] = [];
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for ${count} balls; got ${received.length}`));
    }, timeoutMs);

    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString()) as BroadcastBallEvent;
      if (parsed.type === 'ball') {
        received.push(parsed);
        if (received.length >= count) {
          clearTimeout(timer);
          resolve(received);
        }
      }
    });
  });
}

function assertStrictlyContiguous(events: BroadcastBallEvent[], startSeq: number, endSeq: number): void {
  const expected = Array.from({ length: endSeq - startSeq + 1 }, (_, i) => startSeq + i);
  expect(events.map((e) => e.seq)).toEqual(expected);
}

describe('WebSocket Realtime & Replay-to-Live — Integration Tests', () => {
  const prisma = createTestPrisma();
  const ballsRepo = new BallsRepository(prisma);
  let server: http.Server;
  let wsHub: WebSocketHub;
  let wsClose: () => Promise<void>;
  let port: number;
  let state = { innings: 1, totalRuns: 0, totalWickets: 0, legalBalls: 0 };

  async function commitAndBroadcast(runs = 1) {
    const computed = applyDelivery(state, {
      batter: 'Player A',
      bowler: 'Player B',
      runs,
      extras: 0,
      extraType: ExtraType.NONE,
      wicket: false,
      commentary: null,
    });
    const ball = await ballsRepo.commitBallAndUpdateMatch('demo', computed);
    state = computed.nextState;
    const event = toBroadcastBallEvent(ball);
    wsHub.broadcast(event);
    return event;
  }

  beforeEach(async () => {
    await resetTestDatabase(prisma);
    state = { innings: 1, totalRuns: 0, totalWickets: 0, legalBalls: 0 };

    const app = createApp(prisma);
    server = http.createServer(app);
    wsHub = new WebSocketHub(ballsRepo, {
      heartbeatIntervalMs: 60000,
      maxReplayBuffer: 1000,
      maxBufferedAmountBytes: 1048576,
    });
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

  it('rejects missing matchId, invalid since, and non-existent matches', async () => {
    const missing = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const missingClose = await waitForClose(missing);
    expect(missingClose.code).toBe(4000);

    const invalidSince = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=-3`);
    const invalidClose = await waitForClose(invalidSince);
    expect(invalidClose.code).toBe(4001);

    const notFound = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=does-not-exist&since=0`);
    const notFoundClose = await waitForClose(notFound);
    expect(notFoundClose.code).toBe(4004);
  });

  it('broadcasts exact required ball event structure with increasing seq to multiple live clients', async () => {
    const clientA = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    const clientB = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    await Promise.all([waitForOpen(clientA), waitForOpen(clientB)]);
    // Allow replay-to-live handshake to finish
    await new Promise((r) => setTimeout(r, 100));

    const pA = collectBalls(clientA, 3);
    const pB = collectBalls(clientB, 3);

    await commitAndBroadcast(1);
    await commitAndBroadcast(4);
    await commitAndBroadcast(6);

    const [eventsA, eventsB] = await Promise.all([pA, pB]);
    assertStrictlyContiguous(eventsA, 1, 3);
    assertStrictlyContiguous(eventsB, 1, 3);

    expect(eventsA[1]).toEqual({
      type: 'ball',
      seq: 2,
      cycle: 1,
      matchId: 'demo',
      innings: 1,
      over: 0,
      ballInOver: 2,
      batter: 'Player A',
      bowler: 'Player B',
      runs: 4,
      extras: 0,
      totalRuns: 4,
      wicket: false,
      legal: true,
      commentary: null,
    });

    clientA.close();
    clientB.close();
    await new Promise((r) => setTimeout(r, 100));
    expect(wsHub.getConnectionCount('demo')).toBe(0);
  });

  it('replays missed events in ascending sequence order before delivering live events', async () => {
    for (let i = 0; i < 5; i += 1) {
      await commitAndBroadcast(1);
    }

    const client = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=2`);
    const receivedPromise = collectBalls(client, 6);
    await waitForOpen(client);

    // Emit live deliveries shortly after reconnect
    await new Promise((r) => setTimeout(r, 80));
    await commitAndBroadcast(2);
    await commitAndBroadcast(4);
    await commitAndBroadcast(6);

    const received = await receivedPromise;
    assertStrictlyContiguous(received, 3, 8);

    client.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(wsHub.getConnectionCount('demo')).toBe(0);
  });

  it('handles replay-to-live race condition with zero gaps and zero duplicates', async () => {
    // Pre-populate 40 balls
    for (let i = 0; i < 40; i += 1) {
      await commitAndBroadcast(i % 2 === 0 ? 1 : 0);
    }

    // Intercept findBallsSince briefly so live broadcasts definitely arrive mid-replay
    const originalFind = ballsRepo.findBallsSince.bind(ballsRepo);
    const delayOnce = jest.spyOn(ballsRepo, 'findBallsSince').mockImplementationOnce(async (...args) => {
      await new Promise((r) => setTimeout(r, 120));
      return originalFind(...args);
    });

    const client = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    const receivedPromise = collectBalls(client, 60);
    await waitForOpen(client);

    // Concurrently commit & broadcast balls 41..60 while replay query is paused in flight
    await new Promise((r) => setTimeout(r, 30));
    for (let i = 0; i < 20; i += 1) {
      await commitAndBroadcast(1);
    }

    const received = await receivedPromise;
    delayOnce.mockRestore();

    assertStrictlyContiguous(received, 1, 60);

    client.close();
    await new Promise((r) => setTimeout(r, 50));
    expect(wsHub.getConnectionCount('demo')).toBe(0);
  });
});
