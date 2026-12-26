import pino from 'pino';
import { env } from './env';

export const logger = pino({
  level: env.NODE_ENV === 'test' && process.env.LOG_LEVEL === undefined ? 'silent' : env.LOG_LEVEL,
  base: {
    service: 'krikbuzz-backend',
    env: env.NODE_ENV,
  },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-goog-api-key"]',
      'password',
      'passwordHash',
      'token',
      'apiKey',
      'GEMINI_API_KEY',
      'AI_API_KEY',
    ],
    censor: '[REDACTED]',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});
