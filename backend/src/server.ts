import http from 'http';
import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { disconnectDatabase, prisma, waitForDatabase } from './config/prisma';
import { AiBudgetService } from './modules/ai/ai.budget';
import { createAiProviderFromEnv } from './modules/ai/ai.provider';
import { AiRateLimiter } from './modules/ai/ai.rate-limiter';
import { CommentaryWorker } from './modules/ai/commentary.worker';
import { ModerationService } from './modules/ai/moderation.service';
import { BallsRepository } from './modules/balls/balls.repository';
import { MatchSimulatorService } from './modules/simulator/simulator.service';
import { WebSocketHub } from './modules/websocket/ws.hub';
import { attachWebSocketServer } from './modules/websocket/ws.server';
import { seedDatabase } from '../prisma/seed';

async function bootstrap(): Promise<void> {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Bootstrapping KrikBuzz Live backend');

  // Ensure PostgreSQL is reachable before accepting traffic
  await waitForDatabase(prisma);

  // Idempotent seed guarantees the demo match always exists
  await seedDatabase(prisma);

  const ballsRepository = new BallsRepository(prisma);
  const wsHub = new WebSocketHub(ballsRepository, {
    heartbeatIntervalMs: env.WS_HEARTBEAT_INTERVAL_MS,
    maxReplayBuffer: env.WS_MAX_REPLAY_BUFFER,
    maxBufferedAmountBytes: env.WS_MAX_BUFFERED_AMOUNT_BYTES,
  });

  const aiProvider = createAiProviderFromEnv(env);
  logger.info({ aiStatus: aiProvider.getStatus() }, 'AI provider initialized');

  const aiRateLimiter = new AiRateLimiter({
    maxRequestsPerMinute: env.AI_MAX_RPM,
    interactiveReservePerMinute: env.AI_INTERACTIVE_RESERVE_RPM,
  });

  const aiBudgetService = new AiBudgetService(prisma, {
    globalDailyBudget: env.AI_DAILY_GLOBAL_BUDGET,
    commentaryDailyBudget: env.AI_DAILY_COMMENTARY_BUDGET,
    interactiveDailyBudget: env.AI_DAILY_INTERACTIVE_BUDGET,
    safetyReserve: env.AI_DAILY_SAFETY_RESERVE,
  });

  const moderationService = new ModerationService(aiProvider, aiRateLimiter, aiBudgetService);

  const simulator = new MatchSimulatorService(prisma, wsHub, {
    matchId: env.SIMULATOR_MATCH_ID,
    intervalMs: env.SIMULATOR_INTERVAL_MS,
    lockRetryMs: env.SIMULATOR_LOCK_RETRY_MS,
    databaseUrl: env.DATABASE_URL,
  });

  const commentaryWorker = new CommentaryWorker(prisma, aiProvider, wsHub, {
    pollIntervalMs: env.COMMENTARY_POLL_INTERVAL_MS,
    batchSize: env.COMMENTARY_BATCH_SIZE,
    maxBatchWaitMs: env.COMMENTARY_MAX_BATCH_WAIT_MS,
    maxConcurrency: env.COMMENTARY_MAX_CONCURRENCY,
    maxAttempts: env.COMMENTARY_MAX_ATTEMPTS,
    rateLimiter: aiRateLimiter,
    budgetService: aiBudgetService,
  });

  const app = createApp(prisma, {
    wsHub,
    aiProvider,
    aiRateLimiter,
    aiBudgetService,
    commentaryWorker,
    moderationService,
    simulatorService: simulator,
  });
  const server = http.createServer(app);
  const wsServer = attachWebSocketServer(server, wsHub);

  await new Promise<void>((resolve) => {
    server.listen(env.PORT, '0.0.0.0', () => {
      logger.info({ port: env.PORT, host: '0.0.0.0' }, 'HTTP and WebSocket server listening');
      resolve();
    });
  });

  if (env.COMMENTARY_WORKER_ENABLED) {
    commentaryWorker.start();
  } else {
    logger.info('Commentary worker disabled via COMMENTARY_WORKER_ENABLED=false');
  }

  if (env.SIMULATOR_ENABLED) {
    await simulator.start();
  } else {
    logger.info('Demo simulator disabled via SIMULATOR_ENABLED=false');
  }

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.info({ signal }, 'Graceful shutdown initiated');

    const forceExitTimer = setTimeout(() => {
      logger.error('Graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, 15000);
    forceExitTimer.unref();

    try {
      await simulator.stop();
      await commentaryWorker.stop();
      await wsServer.close();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await disconnectDatabase(prisma);
      logger.info('Graceful shutdown complete');
      process.exit(0);
    } catch (error) {
      logger.error({ err: error instanceof Error ? error.message : String(error) }, 'Error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    logger.error({ reason }, 'Unhandled promise rejection');
  });

  process.on('uncaughtException', (error) => {
    logger.fatal({ err: error }, 'Uncaught exception');
    void shutdown('uncaughtException');
  });
}

bootstrap().catch((error) => {
  logger.fatal({ err: error instanceof Error ? error.message : String(error) }, 'Failed to start server');
  process.exit(1);
});
