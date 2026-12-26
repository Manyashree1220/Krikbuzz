import { PrismaClient } from '@prisma/client';
import { NotFoundError, TooManyRequestsError } from '../../shared/errors';
import { ChatMessageDTO } from './chat.types';

export interface CreateChatMessageParams {
  matchId: string;
  userId: string;
  text: string;
  moderationProvider: string;
  maxMessages: number;
  windowSeconds: number;
}

export class ChatRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listRecentMessages(matchId: string, limit = 50): Promise<ChatMessageDTO[]> {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    if (!match) {
      throw new NotFoundError(`Match '${matchId}' not found`);
    }

    const safeLimit = Math.min(200, Math.max(1, limit));
    const rows = await this.prisma.chatMessage.findMany({
      where: { matchId },
      orderBy: [{ createdAt: 'desc' }],
      take: safeLimit,
      include: {
        user: {
          select: { name: true },
        },
      },
    });

    return rows.reverse().map((row) => ({
      id: row.id,
      userId: row.userId,
      name: row.user.name,
      text: row.text,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async createWithRateLimit(params: CreateChatMessageParams): Promise<ChatMessageDTO> {
    return this.prisma.$transaction(
      async (tx) => {
        const match = await tx.match.findUnique({
          where: { id: params.matchId },
          select: { id: true },
        });
        if (!match) {
          throw new NotFoundError(`Match '${params.matchId}' not found`);
        }

        const lockKey = `chat_rl_${params.matchId}_${params.userId}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;

        const countRows = await tx.$queryRaw<{ count: number; oldest_at: Date | null }[]>`
          SELECT COUNT(*)::int AS count, MIN(created_at) AS oldest_at
          FROM chat_messages
          WHERE match_id = ${params.matchId}
            AND user_id = ${params.userId}
            AND created_at >= NOW() - make_interval(secs => ${params.windowSeconds})
        `;

        const recentCount = countRows[0]?.count ?? 0;
        if (recentCount >= params.maxMessages) {
          const oldestMs = countRows[0]?.oldest_at?.getTime() ?? Date.now();
          const retryAfterSeconds = Math.max(
            1,
            Math.ceil((oldestMs + params.windowSeconds * 1000 - Date.now()) / 1000),
          );
          throw new TooManyRequestsError(
            `Chat rate limit exceeded: maximum ${params.maxMessages} messages per ${params.windowSeconds} seconds`,
            { retryAfterSeconds },
          );
        }

        const created = await tx.chatMessage.create({
          data: {
            matchId: params.matchId,
            userId: params.userId,
            text: params.text,
            moderationProvider: params.moderationProvider,
          },
          include: {
            user: {
              select: { name: true },
            },
          },
        });

        return {
          id: created.id,
          userId: created.userId,
          name: created.user.name,
          text: created.text,
          createdAt: created.createdAt.toISOString(),
        };
      },
      { maxWait: 10000, timeout: 15000 },
    );
  }
}
