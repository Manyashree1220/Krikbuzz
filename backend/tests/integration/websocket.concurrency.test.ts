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

const CLIENT_COUNT = 50;
const DELIVERY_COUNT = 10;

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs: number,
  description: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for: ${description}`);
}

describe('WebSocket 50-Client Concurrency — Integration Test', () => {
  const prisma = createTestPrisma();
  const ballsRepo = new BallsRepository(prisma);
  let server: http.Server;
  let wsHub: WebSocketHub;
  let wsClose: () => Promise<void>;
  let port: number;

  beforeAll(async () => {
    await resetTestDatabase(prisma);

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

  afterAll(async () => {
    await wsClose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  });

  it(`delivers all ${DELIVERY_COUNT} live events in order to ${CLIENT_COUNT} simultaneous clients with latency metrics`, async () => {
    const emitTimestamps = new Map<number, number>();
    const latenciesMs: number[] = [];

    const clients: WebSocket[] = [];
    const timers: NodeJS.Timeout[] = [];
    const perClientEvents: BroadcastBallEvent[][] = Array.from({ length: CLIENT_COUNT }, () => []);
    const completionPromises: Promise<void>[] = [];

    try {
      for (let i = 0; i < CLIENT_COUNT; i += 1) {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
        clients.push(ws);

        const done = new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            reject(
              new Error(
                `Client #${i} timed out; received ${perClientEvents[i].length}/${DELIVERY_COUNT}`,
              ),
            );
          }, 15000);
          timers.push(timer);

          ws.on('message', (raw) => {
            const event = JSON.parse(raw.toString()) as BroadcastBallEvent;
            if (event.type !== 'ball') return;

            const receivedAt = Date.now();
            const sentAt = emitTimestamps.get(event.seq);
            if (sentAt !== undefined) {
              latenciesMs.push(receivedAt - sentAt);
            }

            perClientEvents[i].push(event);
            if (perClientEvents[i].length >= DELIVERY_COUNT) {
              clearTimeout(timer);
              resolve();
            }
          });

          ws.once('error', (err) => {
            clearTimeout(timer);
            reject(err);
          });
        });

        completionPromises.push(done);
      }

      // Wait for all 50 WebSocket handshakes to open
      await Promise.all(
        clients.map(
          (ws) =>
            new Promise<void>((resolve, reject) => {
              if (ws.readyState === WebSocket.OPEN) {
                resolve();
                return;
              }
              ws.once('open', () => resolve());
              ws.once('error', reject);
            }),
        ),
      );

      // Wait until all 50 clients complete DB match validation and register in the room
      await waitForCondition(
        () => wsHub.getConnectionCount('demo') === CLIENT_COUNT,
        10000,
        `${CLIENT_COUNT} WebSocket clients registered`,
      );

      // Allow replay-to-live transitions to settle before emitting live balls
      await new Promise((r) => setTimeout(r, 150));

      let state = { innings: 1, totalRuns: 0, totalWickets: 0, legalBalls: 0 };
      for (let d = 1; d <= DELIVERY_COUNT; d += 1) {
        const computed = applyDelivery(state, {
          batter: `Batter ${d}`,
          bowler: 'Bowler X',
          runs: d % 4 === 0 ? 4 : 1,
          extras: 0,
          extraType: ExtraType.NONE,
          wicket: false,
          commentary: `Ball ${d}`,
        });
        const committed = await ballsRepo.commitBallAndUpdateMatch('demo', computed);
        state = computed.nextState;

        emitTimestamps.set(committed.seq, Date.now());
        wsHub.broadcast(toBroadcastBallEvent(committed));
        await new Promise((r) => setTimeout(r, 25));
      }

      await Promise.all(completionPromises);

      const expectedSeqs = Array.from({ length: DELIVERY_COUNT }, (_, idx) => idx + 1);
      for (let i = 0; i < CLIENT_COUNT; i += 1) {
        expect(perClientEvents[i].map((e) => e.seq)).toEqual(expectedSeqs);
      }

      // Compute and report latency statistics
      latenciesMs.sort((a, b) => a - b);
      const totalDeliveries = latenciesMs.length;
      const min = latenciesMs[0] ?? 0;
      const max = latenciesMs[totalDeliveries - 1] ?? 0;
      const avg =
        totalDeliveries > 0
          ? Math.round((latenciesMs.reduce((sum, v) => sum + v, 0) / totalDeliveries) * 100) / 100
          : 0;
      const p95 = latenciesMs[Math.floor(totalDeliveries * 0.95)] ?? 0;

      console.log(
        `[50-Client WS Concurrency] clients=${CLIENT_COUNT} deliveries=${DELIVERY_COUNT} totalReceived=${totalDeliveries} latencyMs={min:${min}, avg:${avg}, p95:${p95}, max:${max}}`,
      );

      expect(totalDeliveries).toBe(CLIENT_COUNT * DELIVERY_COUNT);
    } finally {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      for (const ws of clients) {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      }
      await waitForCondition(
        () => wsHub.getConnectionCount('demo') === 0,
        5000,
        'all WebSocket clients cleaned up',
      ).catch(() => undefined);
    }
  });
});
