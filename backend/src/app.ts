import express, { Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { PrismaClient } from '@prisma/client';
import { env } from './config/env';
import { errorHandler, notFoundHandler } from './middleware/error.middleware';
import { requestLogger } from './middleware/request-logger';
import { AiBudgetService } from './modules/ai/ai.budget';
import { createAiProviderFromEnv } from './modules/ai/ai.provider';
import { CommentaryWorker } from './modules/ai/commentary.worker';
import { createAuthRouter } from './modules/auth/auth.routes';
import { createHealthRouter } from './modules/health/health.routes';
import { createMatchesRouter, MatchesRouterDeps } from './modules/matches/matches.routes';

export interface AppDeps extends MatchesRouterDeps {
  commentaryWorker?: CommentaryWorker;
}

function parseCorsOrigins(raw: string, nodeEnv: string): string[] | boolean {
  const trimmed = raw.trim();
  if (trimmed === '*') {
    if (nodeEnv === 'production') {
      throw new Error('CORS_ORIGIN cannot be "*" in production when credentials are enabled');
    }
    return true;
  }
  return trimmed
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0 && !(nodeEnv === 'production' && origin === '*'));
}

export function createApp(prisma: PrismaClient, deps: AppDeps = {}): Express {
  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin: parseCorsOrigins(env.CORS_ORIGIN, env.NODE_ENV),
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      exposedHeaders: ['Retry-After'],
    }),
  );

  app.use(requestLogger);
  app.use(express.json({ limit: env.BODY_LIMIT }));
  app.use(express.urlencoded({ extended: false, limit: env.BODY_LIMIT }));

  // Global rate limiting (skips health probe)
  app.use(
    '/api',
    rateLimit({
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      max: env.NODE_ENV === 'test' ? 5000 : env.RATE_LIMIT_MAX_REQUESTS,
      standardHeaders: true,
      legacyHeaders: false,
      skip: (req) => req.path === '/health',
      message: {
        error: {
          code: 'RATE_LIMIT_EXCEEDED',
          message: 'Too many requests. Please slow down.',
        },
      },
    }),
  );

  app.use('/api/health', createHealthRouter());

  // Secret-free AI quota, circuit breaker, and commentary queue status
  const statusBudgetService =
    deps.aiBudgetService ??
    new AiBudgetService(prisma, {
      globalDailyBudget: env.AI_DAILY_GLOBAL_BUDGET,
      commentaryDailyBudget: env.AI_DAILY_COMMENTARY_BUDGET,
      interactiveDailyBudget: env.AI_DAILY_INTERACTIVE_BUDGET,
      safetyReserve: env.AI_DAILY_SAFETY_RESERVE,
    });
  const statusAiProvider = deps.aiProvider ?? createAiProviderFromEnv(env);
  app.get('/api/ai/status', async (_req, res, next) => {
    try {
      const [budget, queue] = await Promise.all([
        statusBudgetService.getSnapshot(),
        deps.commentaryWorker ? deps.commentaryWorker.getMetrics() : Promise.resolve(null),
      ]);
      const aiStatus = statusAiProvider.getStatus();
      res.status(200).json({
        provider: aiStatus.provider,
        model: aiStatus.model,
        configured: aiStatus.configured,
        budget: {
          date: budget.date,
          globalUsed: budget.globalUsed,
          globalLimit: budget.globalLimit,
          commentaryUsed: budget.commentaryUsed,
          commentaryLimit: budget.commentaryLimit,
          interactiveUsed: budget.interactiveUsed,
          interactiveLimit: budget.interactiveLimit,
          moderationUsed: budget.moderationUsed,
          askUsed: budget.askUsed,
          safetyReserve: budget.safetyReserve,
          remainingGlobal: budget.remainingGlobal,
          remainingCommentary: budget.remainingCommentary,
          remainingInteractive: budget.remainingInteractive,
        },
        circuitBreaker: budget.circuitBreaker,
        rateLimiter: deps.aiRateLimiter ? deps.aiRateLimiter.getSnapshot() : null,
        commentaryQueue: queue,
      });
    } catch (error) {
      next(error);
    }
  });

  app.use('/api/auth', createAuthRouter(prisma));
  app.use('/api/matches', createMatchesRouter(prisma, deps));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
