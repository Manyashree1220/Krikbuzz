import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { PrismaClient } from '@prisma/client';
import { env } from '../../config/env';
import { authenticate } from '../../middleware/auth.middleware';
import { validate } from '../../middleware/validate.middleware';
import { AuthController } from './auth.controller';
import { AuthRepository } from './auth.repository';
import { loginSchema, signupSchema } from './auth.schemas';
import { AuthService } from './auth.service';

export function createAuthRouter(prisma: PrismaClient): Router {
  const router = Router();
  const repository = new AuthRepository(prisma);
  const service = new AuthService(repository);
  const controller = new AuthController(service);

  const authLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.NODE_ENV === 'test' ? 1000 : env.AUTH_RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too many authentication attempts. Please try again later.',
      },
    },
  });

  router.post('/signup', authLimiter, validate({ body: signupSchema }), controller.signup);
  router.post('/login', authLimiter, validate({ body: loginSchema }), controller.login);
  router.get('/me', authenticate, controller.me);

  return router;
}
