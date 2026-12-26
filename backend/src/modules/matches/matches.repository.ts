import { Match, MatchSequence, PrismaClient } from '@prisma/client';
import { CreateMatchInput } from './matches.schemas';

export type MatchWithSequence = Match & { sequence: MatchSequence | null };

export class MatchesRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findAll(): Promise<MatchWithSequence[]> {
    return this.prisma.match.findMany({
      include: { sequence: true },
      orderBy: [{ createdAt: 'asc' }],
    });
  }

  async findById(id: string): Promise<MatchWithSequence | null> {
    return this.prisma.match.findUnique({
      where: { id },
      include: { sequence: true },
    });
  }

  async create(input: CreateMatchInput): Promise<MatchWithSequence> {
    return this.prisma.$transaction(async (tx) => {
      const match = await tx.match.create({
        data: {
          id: input.id,
          name: input.name,
          homeTeam: input.homeTeam,
          awayTeam: input.awayTeam,
          status: input.status,
          currentInnings: 1,
          totalRuns: 0,
          totalWickets: 0,
          legalBalls: 0,
        },
      });
      const sequence = await tx.matchSequence.create({
        data: {
          matchId: match.id,
          lastSeq: 0,
        },
      });
      return { ...match, sequence };
    });
  }
}
