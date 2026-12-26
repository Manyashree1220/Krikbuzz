import { PrismaClient } from '@prisma/client';
import { seedDatabase } from '../prisma/seed';

export function createTestPrisma(): PrismaClient {
  return new PrismaClient({
    datasources: {
      db: {
        url: process.env.DATABASE_URL,
      },
    },
  });
}

export async function resetTestDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.aiDailyUsage.deleteMany();
  await prisma.commentaryJob.deleteMany();
  await prisma.chatMessage.deleteMany();
  await prisma.prediction.deleteMany();
  await prisma.over.deleteMany();
  await prisma.ball.deleteMany();
  await prisma.matchSequence.deleteMany();
  await prisma.match.deleteMany();
  await prisma.user.deleteMany();
  await seedDatabase(prisma);
}
