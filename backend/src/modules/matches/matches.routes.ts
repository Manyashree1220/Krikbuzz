import { Router } from 'express';
import { PrismaClient, Role } from '@prisma/client';
import { env } from '../../config/env';
import { authenticate, requireRole } from '../../middleware/auth.middleware';
import { validate } from '../../middleware/validate.middleware';
import { AiBudgetService } from '../ai/ai.budget';
import { AiController } from '../ai/ai.controller';
import { createAiProviderFromEnv } from '../ai/ai.provider';
import { AiRateLimiter } from '../ai/ai.rate-limiter';
import { AiProvider } from '../ai/ai.types';
import { AskMatchService, askMatchSchema } from '../ai/ask.service';
import { ModerationService } from '../ai/moderation.service';
import { BallsController } from '../balls/balls.controller';
import { BallsRepository } from '../balls/balls.repository';
import { ballsSinceQuerySchema, matchIdParamsSchema } from '../balls/balls.schemas';
import { BallsService } from '../balls/balls.service';
import { ChatController } from '../chat/chat.controller';
import { ChatRepository } from '../chat/chat.repository';
import { createChatMessageSchema } from '../chat/chat.schemas';
import { ChatService } from '../chat/chat.service';
import { LeaderboardController } from '../leaderboard/leaderboard.controller';
import { LeaderboardService } from '../leaderboard/leaderboard.service';
import { PredictionsController } from '../predictions/predictions.controller';
import { PredictionsRepository } from '../predictions/predictions.repository';
import { createPredictionSchema } from '../predictions/predictions.schemas';
import { PredictionsService } from '../predictions/predictions.service';
import { SimulatorController } from '../simulator/simulator.controller';
import { simulateMatchSchema } from '../simulator/simulator.schemas';
import { MatchSimulatorService } from '../simulator/simulator.service';
import { WebSocketHub } from '../websocket/ws.hub';
import { MatchesController } from './matches.controller';
import { MatchesRepository } from './matches.repository';
import { createMatchSchema } from './matches.schemas';
import { MatchesService } from './matches.service';

export interface MatchesRouterDeps {
  wsHub?: WebSocketHub | null;
  aiProvider?: AiProvider;
  aiRateLimiter?: AiRateLimiter;
  aiBudgetService?: AiBudgetService;
  moderationService?: ModerationService;
  simulatorService?: MatchSimulatorService;
}

export function createMatchesRouter(
  prisma: PrismaClient,
  deps: MatchesRouterDeps = {},
): Router {
  const router = Router();

  const matchesRepo = new MatchesRepository(prisma);
  const matchesService = new MatchesService(matchesRepo);
  const matchesController = new MatchesController(matchesService);

  const ballsRepo = new BallsRepository(prisma);
  const ballsService = new BallsService(ballsRepo);
  const ballsController = new BallsController(ballsService);

  const predictionsRepo = new PredictionsRepository(prisma);
  const predictionsService = new PredictionsService(predictionsRepo);
  const predictionsController = new PredictionsController(predictionsService);

  const leaderboardService = new LeaderboardService(prisma);
  const leaderboardController = new LeaderboardController(leaderboardService);

  const aiProvider = deps.aiProvider ?? createAiProviderFromEnv(env);
  const aiRateLimiter =
    deps.aiRateLimiter ??
    new AiRateLimiter({
      maxRequestsPerMinute: env.AI_MAX_RPM,
      interactiveReservePerMinute: env.AI_INTERACTIVE_RESERVE_RPM,
    });
  const aiBudgetService =
    deps.aiBudgetService ??
    new AiBudgetService(prisma, {
      globalDailyBudget: env.AI_DAILY_GLOBAL_BUDGET,
      commentaryDailyBudget: env.AI_DAILY_COMMENTARY_BUDGET,
      interactiveDailyBudget: env.AI_DAILY_INTERACTIVE_BUDGET,
      safetyReserve: env.AI_DAILY_SAFETY_RESERVE,
    });
  const moderationService =
    deps.moderationService ??
    new ModerationService(aiProvider, aiRateLimiter, aiBudgetService);
  const askService = new AskMatchService(prisma, aiProvider, aiRateLimiter, aiBudgetService);
  const aiController = new AiController(askService);

  const chatRepo = new ChatRepository(prisma);
  const chatService = new ChatService(chatRepo, moderationService, deps.wsHub ?? null, {
    maxMessages: env.CHAT_RATE_LIMIT_MAX_MESSAGES,
    windowSeconds: env.CHAT_RATE_LIMIT_WINDOW_SECONDS,
  });
  const chatController = new ChatController(chatService);

  const simulatorService =
    deps.simulatorService ??
    new MatchSimulatorService(prisma, deps.wsHub ?? null, {
      matchId: env.SIMULATOR_MATCH_ID,
      intervalMs: env.SIMULATOR_INTERVAL_MS,
      lockRetryMs: env.SIMULATOR_LOCK_RETRY_MS,
      databaseUrl: env.DATABASE_URL,
    });
  const simulatorController = new SimulatorController(simulatorService);

  // Match APIs
  router.get('/', matchesController.listMatches);
  router.get('/:id', validate({ params: matchIdParamsSchema }), matchesController.getMatch);
  router.post(
    '/',
    authenticate,
    requireRole(Role.ADMIN),
    validate({ body: createMatchSchema }),
    matchesController.createMatch,
  );

  // Balls history API
  router.get(
    '/:id/balls',
    validate({ params: matchIdParamsSchema, query: ballsSinceQuerySchema }),
    ballsController.getBalls,
  );

  // Predictions & Leaderboard (Stage 2 + authenticated per-user prediction retrieval)
  router.get(
    '/:id/predictions',
    authenticate,
    requireRole(Role.FAN),
    validate({ params: matchIdParamsSchema }),
    predictionsController.getState,
  );
  router.post(
    '/:id/predictions',
    authenticate,
    requireRole(Role.FAN),
    validate({ params: matchIdParamsSchema, body: createPredictionSchema }),
    predictionsController.create,
  );
  router.get(
    '/:id/leaderboard',
    validate({ params: matchIdParamsSchema }),
    leaderboardController.getLeaderboard,
  );

  // Realtime Fan Chat (Stage 2 + optional history retrieval)
  router.get(
    '/:id/chat',
    validate({ params: matchIdParamsSchema }),
    chatController.listMessages,
  );
  router.post(
    '/:id/chat',
    authenticate,
    requireRole(Role.FAN),
    validate({ params: matchIdParamsSchema, body: createChatMessageSchema }),
    chatController.postMessage,
  );

  // Ask the Match AI (Stage 2)
  router.post(
    '/:id/ask',
    validate({ params: matchIdParamsSchema, body: askMatchSchema }),
    aiController.ask,
  );

  // Controlled Admin Simulation Endpoint (Stage 2)
  router.post(
    '/:id/simulate',
    authenticate,
    requireRole(Role.ADMIN),
    validate({ params: matchIdParamsSchema, body: simulateMatchSchema }),
    simulatorController.simulate,
  );

  return router;
}
