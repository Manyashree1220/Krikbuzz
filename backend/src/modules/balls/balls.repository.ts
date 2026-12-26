import { Ball, CommentaryJobStatus, OverStatus, Prisma, PrismaClient } from '@prisma/client';
import { env } from '../../config/env';
import { scoreCompletedOverPredictions } from '../predictions/predictions.repository';
import { BALLS_PER_OVER } from './scoring.service';
import { BallDTO, BroadcastBallEvent, ComputedDelivery } from './balls.types';

export const INTERNAL_BALL_PAGE_SIZE = 500;

export function toBallDTO(ball: Ball): BallDTO {
  return {
    id: ball.id,
    matchId: ball.matchId,
    seq: ball.seq,
    cycle: ball.cycle,
    innings: ball.innings,
    over: ball.overNumber,
    overNumber: ball.overNumber,
    ballInOver: ball.ballInOver,
    batter: ball.batter,
    bowler: ball.bowler,
    runs: ball.runs,
    extras: ball.extras,
    totalRuns: ball.totalRuns,
    extraType: ball.extraType,
    wicket: ball.wicket,
    legal: ball.legal,
    commentary: ball.commentary,
    createdAt: ball.createdAt.toISOString(),
  };
}

export function toBroadcastBallEvent(ball: Ball): BroadcastBallEvent {
  return {
    type: 'ball',
    seq: ball.seq,
    cycle: ball.cycle,
    matchId: ball.matchId,
    innings: ball.innings,
    over: ball.overNumber,
    ballInOver: ball.ballInOver,
    batter: ball.batter,
    bowler: ball.bowler,
    runs: ball.runs,
    extras: ball.extras,
    totalRuns: ball.totalRuns,
    wicket: ball.wicket,
    legal: ball.legal,
    commentary: ball.commentary,
  };
}

export class BallsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async matchExists(matchId: string): Promise<boolean> {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true },
    });
    return match !== null;
  }

  async getHighWaterMark(matchId: string): Promise<number> {
    const seqRow = await this.prisma.matchSequence.findUnique({
      where: { matchId },
      select: { lastSeq: true },
    });
    return seqRow?.lastSeq ?? 0;
  }

  async findBallsSince(
    matchId: string,
    since: number,
    maxSeq?: number,
    pageSize: number = INTERNAL_BALL_PAGE_SIZE,
  ): Promise<Ball[]> {
    const results: Ball[] = [];
    let cursor = since;

    while (true) {
      const seqFilter: Prisma.IntFilter =
        maxSeq !== undefined ? { gt: cursor, lte: maxSeq } : { gt: cursor };

      const batch = await this.prisma.ball.findMany({
        where: {
          matchId,
          seq: seqFilter,
        },
        orderBy: { seq: 'asc' },
        take: pageSize,
      });

      if (batch.length === 0) {
        break;
      }

      results.push(...batch);
      cursor = batch[batch.length - 1].seq;

      if (batch.length < pageSize) {
        break;
      }
      if (maxSeq !== undefined && cursor >= maxSeq) {
        break;
      }
    }

    return results;
  }

  /**
   * Atomically executes the complete delivery commit scoped to the match's active cycle:
   * 1. Row-locks matches (canonical lock order).
   * 2. Increments monotonic global match_sequences.last_seq (never resets across cycles).
   * 3. Updates Over lifecycle scoped by (matchId, cycle, innings, overNumber).
   * 4. Persists Ball tagged with cycle.
   * 5. Creates durable PENDING CommentaryJob.
   * 6. Auto-scores predictions for that exact cycle/innings/over idempotently on completion.
   * 7. Updates Match scoreboard & optional cycle/innings rollover.
   */
  async commitBallAndUpdateMatch(
    matchId: string,
    computed: ComputedDelivery,
    matchUpdateOverride?: {
      currentCycle?: number;
      currentInnings: number;
      totalRuns: number;
      totalWickets: number;
      legalBalls: number;
    },
    cycleOverride?: number,
  ): Promise<Ball> {
    return this.prisma.$transaction(
      async (tx) => {
        const locked = await tx.$queryRaw<{ id: string; current_cycle: number }[]>`
          SELECT id, current_cycle
          FROM matches
          WHERE id = ${matchId}
          FOR UPDATE
        `;

        const activeCycle = cycleOverride ?? locked[0]?.current_cycle ?? 1;

        const updatedSeq = await tx.matchSequence.upsert({
          where: { matchId },
          update: {
            lastSeq: { increment: 1 },
          },
          create: {
            matchId,
            lastSeq: 1,
          },
          select: { lastSeq: true },
        });

        const now = new Date();

        const existingOver = await tx.over.upsert({
          where: {
            matchId_cycle_innings_overNumber: {
              matchId,
              cycle: activeCycle,
              innings: computed.innings,
              overNumber: computed.overNumber,
            },
          },
          update: {},
          create: {
            matchId,
            cycle: activeCycle,
            innings: computed.innings,
            overNumber: computed.overNumber,
            status: OverStatus.UPCOMING,
            totalRuns: 0,
            legalBalls: 0,
          },
        });

        const nextOverRuns = existingOver.totalRuns + computed.totalRuns;
        const nextOverLegalBalls = existingOver.legalBalls + (computed.legal ? 1 : 0);
        const overCompleted =
          nextOverLegalBalls >= BALLS_PER_OVER || computed.inningsComplete;

        await tx.over.update({
          where: { id: existingOver.id },
          data: {
            status: overCompleted ? OverStatus.COMPLETED : OverStatus.IN_PROGRESS,
            totalRuns: nextOverRuns,
            legalBalls: nextOverLegalBalls,
            startedAt: existingOver.startedAt ?? now,
            completedAt: overCompleted ? existingOver.completedAt ?? now : null,
          },
        });

        const ball = await tx.ball.create({
          data: {
            matchId,
            seq: updatedSeq.lastSeq,
            cycle: activeCycle,
            innings: computed.innings,
            overNumber: computed.overNumber,
            ballInOver: computed.ballInOver,
            batter: computed.batter,
            bowler: computed.bowler,
            runs: computed.runs,
            extras: computed.extras,
            totalRuns: computed.totalRuns,
            extraType: computed.extraType,
            wicket: computed.wicket,
            legal: computed.legal,
            commentary: computed.commentary,
          },
        });

        await tx.commentaryJob.create({
          data: {
            matchId,
            ballId: ball.id,
            seq: ball.seq,
            status: CommentaryJobStatus.PENDING,
            maxAttempts: env.COMMENTARY_MAX_ATTEMPTS,
          },
        });

        if (overCompleted) {
          await scoreCompletedOverPredictions(
            tx,
            matchId,
            activeCycle,
            computed.innings,
            computed.overNumber,
            nextOverRuns,
          );
        }

        const nextScoreboard = matchUpdateOverride ?? {
          currentCycle: activeCycle,
          currentInnings: computed.nextState.innings,
          totalRuns: computed.nextState.totalRuns,
          totalWickets: computed.nextState.totalWickets,
          legalBalls: computed.nextState.legalBalls,
        };

        await tx.match.update({
          where: { id: matchId },
          data: {
            currentCycle: nextScoreboard.currentCycle ?? activeCycle,
            currentInnings: nextScoreboard.currentInnings,
            totalRuns: nextScoreboard.totalRuns,
            totalWickets: nextScoreboard.totalWickets,
            legalBalls: nextScoreboard.legalBalls,
          },
        });

        return ball;
      },
      { maxWait: 10000, timeout: 15000 },
    );
  }
}
