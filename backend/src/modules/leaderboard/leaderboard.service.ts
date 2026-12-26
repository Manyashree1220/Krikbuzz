import { Prisma, PrismaClient } from '@prisma/client';
import { NotFoundError } from '../../shared/errors';
import { LeaderboardEntryDTO } from './leaderboard.types';

interface RawLeaderboardRow {
  user_id: string;
  name: string;
  total_points: number;
  correct_predictions: number;
  total_predictions: number;
}

export class LeaderboardService {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * Computes a deterministically ranked leaderboard from persisted predictions:
   * 1. totalPoints DESC
   * 2. correctPredictions DESC
   * 3. totalPredictions ASC
   * 4. userId ASC
   *
   * Optionally filtered to a single simulation cycle.
   */
  async getMatchLeaderboard(matchId: string, cycle?: number): Promise<LeaderboardEntryDTO[]> {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    if (!match) {
      throw new NotFoundError(`Match '${matchId}' not found`);
    }

    const cycleFilter =
      cycle !== undefined ? Prisma.sql`AND p.cycle = ${cycle}` : Prisma.empty;

    const rows = await this.prisma.$queryRaw<RawLeaderboardRow[]>`
      SELECT
        p.user_id,
        u.name,
        COALESCE(SUM(p.points_awarded), 0)::int AS total_points,
        COALESCE(SUM(CASE WHEN p.is_correct = true THEN 1 ELSE 0 END), 0)::int AS correct_predictions,
        COUNT(p.id)::int AS total_predictions
      FROM predictions p
      JOIN users u ON u.id = p.user_id
      WHERE p.match_id = ${matchId}
      ${cycleFilter}
      GROUP BY p.user_id, u.name
      ORDER BY
        total_points DESC,
        correct_predictions DESC,
        total_predictions ASC,
        p.user_id ASC
    `;

    return rows.map((row, index) => ({
      rank: index + 1,
      userId: row.user_id,
      name: row.name,
      totalPoints: row.total_points,
      correctPredictions: row.correct_predictions,
      totalPredictions: row.total_predictions,
    }));
  }
}
