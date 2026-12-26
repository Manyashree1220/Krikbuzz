import { OverStatus, Prediction, Prisma, PrismaClient } from '@prisma/client';
import { ConflictError, NotFoundError } from '../../shared/errors';
import { BALLS_PER_OVER } from '../balls/scoring.service';
import { scorePrediction, toExternalBucket, toPrismaBucket } from './predictions.scoring';
import { ExternalPredictionBucket, PredictionDTO } from './predictions.types';

export function toPredictionDTO(prediction: Prediction): PredictionDTO {
  return {
    id: prediction.id,
    matchId: prediction.matchId,
    userId: prediction.userId,
    cycle: prediction.cycle,
    innings: prediction.innings,
    over: prediction.overNumber,
    bucket: toExternalBucket(prediction.bucket),
    pointsAwarded: prediction.pointsAwarded,
    actualRuns: prediction.actualRuns,
    actualBucket: prediction.actualBucket ? toExternalBucket(prediction.actualBucket) : null,
    isCorrect: prediction.isCorrect,
    scoredAt: prediction.scoredAt ? prediction.scoredAt.toISOString() : null,
    createdAt: prediction.createdAt.toISOString(),
  };
}

interface LockedMatchRow {
  id: string;
  current_cycle: number;
  current_innings: number;
  legal_balls: number;
}

/**
 * Scores all unscored predictions for a completed over inside the caller's transaction.
 * Guarded by cycle, over.scoredAt IS NULL, and prediction.scoredAt IS NULL.
 */
export async function scoreCompletedOverPredictions(
  tx: Prisma.TransactionClient,
  matchId: string,
  cycle: number,
  innings: number,
  overNumber: number,
  actualTotalRuns: number,
): Promise<number> {
  const over = await tx.over.findUnique({
    where: {
      matchId_cycle_innings_overNumber: {
        matchId,
        cycle,
        innings,
        overNumber,
      },
    },
    select: { id: true, scoredAt: true },
  });

  if (!over || over.scoredAt !== null) {
    return 0;
  }

  const pendingPredictions = await tx.prediction.findMany({
    where: {
      matchId,
      cycle,
      innings,
      overNumber,
      scoredAt: null,
    },
  });

  const now = new Date();
  let scoredCount = 0;

  for (const pred of pendingPredictions) {
    const outcome = scorePrediction(pred.bucket, actualTotalRuns);
    const updated = await tx.prediction.updateMany({
      where: {
        id: pred.id,
        scoredAt: null,
      },
      data: {
        pointsAwarded: outcome.points,
        actualRuns: actualTotalRuns,
        actualBucket: outcome.actualBucket,
        isCorrect: outcome.isCorrect,
        scoredAt: now,
      },
    });
    scoredCount += updated.count;
  }

  await tx.over.update({
    where: { id: over.id },
    data: { scoredAt: now },
  });

  return scoredCount;
}

export class PredictionsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async getMatchAndUserPredictions(
    matchId: string,
    userId: string,
  ): Promise<{
    match: {
      id: string;
      status: string;
      currentCycle: number;
      currentInnings: number;
      legalBalls: number;
    };
    predictions: Prediction[];
  }> {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: {
        id: true,
        status: true,
        currentCycle: true,
        currentInnings: true,
        legalBalls: true,
      },
    });
    if (!match) {
      throw new NotFoundError(`Match '${matchId}' not found`);
    }

    const predictions = await this.prisma.prediction.findMany({
      where: { matchId, userId },
      orderBy: [{ cycle: 'desc' }, { innings: 'desc' }, { overNumber: 'desc' }],
      take: 50,
    });

    return { match, predictions };
  }

  async createPredictionAtomic(params: {
    matchId: string;
    userId: string;
    cycle?: number;
    innings: number;
    overNumber: number;
    bucket: ExternalPredictionBucket;
  }): Promise<Prediction> {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const lockedMatches = await tx.$queryRaw<LockedMatchRow[]>`
            SELECT id, current_cycle, current_innings, legal_balls
            FROM matches
            WHERE id = ${params.matchId}
            FOR UPDATE
          `;

          if (lockedMatches.length === 0) {
            throw new NotFoundError(`Match '${params.matchId}' not found`);
          }

          const match = lockedMatches[0];
          const targetCycle = params.cycle ?? match.current_cycle;

          if (targetCycle < match.current_cycle) {
            throw new ConflictError(
              `Cycle ${targetCycle} has already completed; predictions are locked`,
            );
          }

          if (
            targetCycle === match.current_cycle &&
            params.innings < match.current_innings
          ) {
            throw new ConflictError(
              `Innings ${params.innings} has already completed; predictions are locked`,
            );
          }

          if (
            targetCycle === match.current_cycle &&
            params.innings === match.current_innings &&
            params.overNumber * BALLS_PER_OVER < match.legal_balls
          ) {
            throw new ConflictError(
              `Over ${params.overNumber} in innings ${params.innings} has already started; predictions are locked`,
            );
          }

          const over = await tx.over.upsert({
            where: {
              matchId_cycle_innings_overNumber: {
                matchId: params.matchId,
                cycle: targetCycle,
                innings: params.innings,
                overNumber: params.overNumber,
              },
            },
            update: {},
            create: {
              matchId: params.matchId,
              cycle: targetCycle,
              innings: params.innings,
              overNumber: params.overNumber,
              status: OverStatus.UPCOMING,
            },
          });

          if (over.status !== OverStatus.UPCOMING) {
            throw new ConflictError(
              `Over ${params.overNumber} in cycle ${targetCycle}, innings ${params.innings} is ${over.status}; predictions are locked`,
            );
          }

          return await tx.prediction.create({
            data: {
              matchId: params.matchId,
              userId: params.userId,
              cycle: targetCycle,
              innings: params.innings,
              overNumber: params.overNumber,
              bucket: toPrismaBucket(params.bucket),
            },
          });
        },
        { maxWait: 10000, timeout: 15000 },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictError(
          `You have already submitted a prediction for innings ${params.innings}, over ${params.overNumber}`,
        );
      }
      throw error;
    }
  }
}
