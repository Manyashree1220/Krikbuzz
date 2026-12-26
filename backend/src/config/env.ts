import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const booleanFromEnv = z
  .union([z.boolean(), z.string()])
  .transform((val) => {
    if (typeof val === 'boolean') return val;
    const normalized = val.trim().toLowerCase();
    return normalized === 'true' || normalized === '1' || normalized === 'yes';
  });

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  CORS_ORIGIN: z.string().default('http://localhost:3000,http://localhost:5173'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_SECRET: z
    .string()
    .min(16, 'JWT_SECRET must be at least 16 characters long'),
  JWT_EXPIRES_IN: z.string().min(1).default('1h'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  ADMIN_NAME: z.string().default('KrikBuzz Admin'),
  ADMIN_EMAIL: z.string().optional().default(''),
  ADMIN_PASSWORD: z.string().optional().default(''),
  SIMULATOR_ENABLED: booleanFromEnv.default(true),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(200).max(60000).default(2500),
  SIMULATOR_MATCH_ID: z.string().min(1).default('demo'),
  SIMULATOR_LOCK_RETRY_MS: z.coerce.number().int().min(500).max(60000).default(5000),
  WS_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  WS_MAX_PAYLOAD_BYTES: z.coerce.number().int().min(256).max(65536).default(4096),
  WS_MAX_REPLAY_BUFFER: z.coerce.number().int().min(10).max(10000).default(1000),
  WS_MAX_BUFFERED_AMOUNT_BYTES: z.coerce
    .number()
    .int()
    .min(16384)
    .max(16777216)
    .default(1048576),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(1).default(120),
  AUTH_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(1).default(30),
  BODY_LIMIT: z.string().default('100kb'),

  // Chat settings
  CHAT_RATE_LIMIT_MAX_MESSAGES: z.coerce.number().int().min(1).max(100).default(5),
  CHAT_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(1).max(300).default(10),
  CHAT_MAX_MESSAGE_LENGTH: z.coerce.number().int().min(10).max(2000).default(500),

  // AI provider abstraction (Google Gemini primary, OpenAI-compatible optional)
  AI_PROVIDER: z.string().optional().default('none'),
  GEMINI_API_KEY: z.string().optional().default(''),
  GEMINI_MODEL: z.string().optional().default('gemini-3.5-flash-lite'),
  AI_BASE_URL: z.string().optional().default('https://api.openai.com/v1'),
  AI_API_KEY: z.string().optional().default(''),
  AI_MODEL: z.string().optional().default('gpt-4o-mini'),
  AI_TIMEOUT_MS: z.coerce.number().int().min(200).max(60000).default(10000),
  AI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),

  // Shared Gemini rate limiter, daily budget & batched commentary worker (zero-budget free tier)
  AI_MAX_RPM: z.coerce.number().int().min(1).max(1000).default(15),
  AI_INTERACTIVE_RESERVE_RPM: z.coerce.number().int().min(0).max(500).default(4),
  AI_DAILY_GLOBAL_BUDGET: z.coerce.number().int().min(1).max(100000).default(450),
  AI_DAILY_COMMENTARY_BUDGET: z.coerce.number().int().min(0).max(100000).default(350),
  AI_DAILY_INTERACTIVE_BUDGET: z.coerce.number().int().min(0).max(100000).default(100),
  AI_DAILY_SAFETY_RESERVE: z.coerce.number().int().min(0).max(10000).default(50),
  COMMENTARY_WORKER_ENABLED: booleanFromEnv.default(true),
  COMMENTARY_POLL_INTERVAL_MS: z.coerce.number().int().min(200).max(60000).default(15000),
  COMMENTARY_BATCH_SIZE: z.coerce.number().int().min(1).max(200).default(100),
  COMMENTARY_MAX_BATCH_WAIT_MS: z.coerce.number().int().min(0).max(3600000).default(270000),
  COMMENTARY_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(1),
  COMMENTARY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return parsed.data;
}

export const env: Env = loadEnv();
export { envSchema };
