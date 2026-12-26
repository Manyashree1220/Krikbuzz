import { PrismaClient } from '@prisma/client';
import { env } from './env';
import { logger } from './logger';

export const prisma = new PrismaClient({
  datasources: {
    db: {
      url: env.DATABASE_URL,
    },
  },
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

export async function waitForDatabase(
  client: PrismaClient = prisma,
  maxAttempts = 20,
  delayMs = 1500,
): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await client.$queryRaw`SELECT 1`;
      logger.info({ attempt }, 'Database connection verified');
      return;
    } catch (error) {
      logger.warn(
        { attempt, maxAttempts, err: error instanceof Error ? error.message : String(error) },
        'Database not ready yet, retrying',
      );
      if (attempt === maxAttempts) {
        throw new Error(`Database failed to become ready after ${maxAttempts} attempts`);
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

export async function disconnectDatabase(client: PrismaClient = prisma): Promise<void> {
  await client.$disconnect();
}
