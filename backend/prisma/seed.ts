import bcrypt from 'bcryptjs';
import { MatchStatus, PrismaClient, Role } from '@prisma/client';
import dotenv from 'dotenv';

dotenv.config();

export const DEMO_MATCH_ID = 'demo';

export async function seedDatabase(prisma: PrismaClient): Promise<void> {
  // 1. Idempotently ensure the always-live demo match and its sequence row exist
  await prisma.$transaction(async (tx) => {
    await tx.match.upsert({
      where: { id: DEMO_MATCH_ID },
      update: {},
      create: {
        id: DEMO_MATCH_ID,
        name: 'Mumbai Strikers vs Bengaluru Challengers (Live Demo)',
        status: MatchStatus.LIVE,
        currentInnings: 1,
        homeTeam: 'Mumbai Strikers',
        awayTeam: 'Bengaluru Challengers',
        totalRuns: 0,
        totalWickets: 0,
        legalBalls: 0,
      },
    });

    await tx.matchSequence.upsert({
      where: { matchId: DEMO_MATCH_ID },
      update: {},
      create: {
        matchId: DEMO_MATCH_ID,
        lastSeq: 0,
      },
    });
  });

  // 2. Secure optional Admin bootstrap via environment configuration
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD?.trim();
  const adminName = process.env.ADMIN_NAME?.trim() || 'KrikBuzz Admin';
  const bcryptRounds = Number(process.env.BCRYPT_ROUNDS || '12');

  if (adminEmail && adminPassword) {
    const existingAdmin = await prisma.user.findUnique({
      where: { email: adminEmail },
      select: { id: true, role: true },
    });

    if (!existingAdmin) {
      const passwordHash = await bcrypt.hash(adminPassword, bcryptRounds);
      await prisma.user.create({
        data: {
          name: adminName,
          email: adminEmail,
          passwordHash,
          role: Role.ADMIN,
        },
      });
      console.log(`[seed] Bootstrapped admin user: ${adminEmail}`);
    } else if (existingAdmin.role !== Role.ADMIN) {
      console.log(`[seed] User ${adminEmail} already exists with role ${existingAdmin.role}; skipping elevation`);
    }
  }
}

if (require.main === module) {
  const prisma = new PrismaClient();
  seedDatabase(prisma)
    .then(() => {
      console.log('[seed] Database seed completed successfully');
    })
    .catch((error) => {
      console.error('[seed] Database seed failed:', error);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
