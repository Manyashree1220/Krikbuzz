import { ExtraType } from '@prisma/client';
import { BadRequestError } from '../../shared/errors';
import { ComputedDelivery, DeliveryInput, ScoreboardState } from './balls.types';

export const BALLS_PER_OVER = 6;
export const MAX_WICKETS_PER_INNINGS = 10;
export const DEFAULT_MAX_OVERS_PER_INNINGS = 20;
export const DEFAULT_MAX_LEGAL_BALLS_PER_INNINGS =
  DEFAULT_MAX_OVERS_PER_INNINGS * BALLS_PER_OVER;

/**
 * Determines whether a delivery counts as a legal ball in cricket.
 * - Normal (NONE), BYE, and LEG_BYE are legal deliveries.
 * - WIDE and NO_BALL are illegal deliveries and must be re-bowled.
 */
export function isLegalDelivery(extraType: ExtraType): boolean {
  return extraType !== ExtraType.WIDE && extraType !== ExtraType.NO_BALL;
}

/**
 * Computes completed overs and balls within the current over using integer math only.
 */
export function getOverAndBall(legalBalls: number): { over: number; ballInOver: number } {
  if (!Number.isSafeInteger(legalBalls) || legalBalls < 0) {
    throw new BadRequestError('legalBalls must be a non-negative safe integer');
  }
  return {
    over: Math.floor(legalBalls / BALLS_PER_OVER),
    ballInOver: legalBalls % BALLS_PER_OVER,
  };
}

/**
 * Formats legal balls into cricket over notation (e.g. 51 -> "8.3").
 * Never uses floating-point arithmetic.
 */
export function formatOvers(legalBalls: number): string {
  const { over, ballInOver } = getOverAndBall(legalBalls);
  return `${over}.${ballInOver}`;
}

/**
 * Calculates run rate = total innings runs / legal overs.
 * Uses integer multiplication before division and returns 0 when legalBalls is 0.
 */
export function calculateRunRate(totalRuns: number, legalBalls: number): number {
  if (!Number.isFinite(totalRuns) || totalRuns < 0) {
    throw new BadRequestError('totalRuns must be a non-negative number');
  }
  if (!Number.isSafeInteger(legalBalls) || legalBalls < 0) {
    throw new BadRequestError('legalBalls must be a non-negative safe integer');
  }
  if (legalBalls === 0) {
    return 0;
  }
  return Math.round(((totalRuns * BALLS_PER_OVER) / legalBalls) * 100) / 100;
}

/**
 * Validates that a committed sequence number strictly increases.
 */
export function assertStrictlyIncreasingSequence(prevSeq: number, nextSeq: number): void {
  if (!Number.isSafeInteger(prevSeq) || prevSeq < 0) {
    throw new BadRequestError('Previous sequence must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(nextSeq) || nextSeq <= prevSeq) {
    throw new BadRequestError(
      `Sequence must strictly increase (prev=${prevSeq}, next=${nextSeq})`,
    );
  }
}

/**
 * Validates a cricket delivery against scoring rules.
 */
export function validateDelivery(
  state: ScoreboardState,
  delivery: DeliveryInput,
  maxLegalBalls: number = DEFAULT_MAX_LEGAL_BALLS_PER_INNINGS,
): void {
  if (state.totalWickets >= MAX_WICKETS_PER_INNINGS) {
    throw new BadRequestError('Innings is already complete (10 wickets fallen)');
  }
  if (state.legalBalls >= maxLegalBalls) {
    throw new BadRequestError('Innings is already complete (all overs bowled)');
  }
  if (!Number.isSafeInteger(delivery.runs) || delivery.runs < 0 || delivery.runs > 6) {
    throw new BadRequestError('runs must be an integer between 0 and 6');
  }
  if (!Number.isSafeInteger(delivery.extras) || delivery.extras < 0 || delivery.extras > 10) {
    throw new BadRequestError('extras must be an integer between 0 and 10');
  }

  switch (delivery.extraType) {
    case ExtraType.NONE:
      if (delivery.extras !== 0) {
        throw new BadRequestError('extras must be 0 for a normal delivery');
      }
      break;
    case ExtraType.WIDE:
      if (delivery.extras < 1) {
        throw new BadRequestError('WIDE delivery must include at least 1 extra run');
      }
      if (delivery.runs !== 0) {
        throw new BadRequestError('WIDE delivery cannot have bat runs');
      }
      break;
    case ExtraType.NO_BALL:
      if (delivery.extras < 1) {
        throw new BadRequestError('NO_BALL delivery must include at least 1 extra run');
      }
      break;
    case ExtraType.BYE:
    case ExtraType.LEG_BYE:
      if (delivery.extras < 1) {
        throw new BadRequestError(`${delivery.extraType} delivery must include at least 1 extra run`);
      }
      if (delivery.runs !== 0) {
        throw new BadRequestError(`${delivery.extraType} delivery cannot have bat runs`);
      }
      break;
  }

  if (delivery.wicket && delivery.runs > 3) {
    throw new BadRequestError('A wicket delivery cannot score more than 3 runs');
  }
}

/**
 * Pure scoring engine transition: applies a single delivery to the current innings state.
 * For legal balls: ballInOver is 1..6 within the current over (Math.floor(prevLegalBalls / 6)).
 * For illegal balls: ballInOver stays at prevLegalBalls % 6 within the current over.
 */
export function applyDelivery(
  state: ScoreboardState,
  delivery: DeliveryInput,
  maxLegalBalls: number = DEFAULT_MAX_LEGAL_BALLS_PER_INNINGS,
): ComputedDelivery {
  validateDelivery(state, delivery, maxLegalBalls);

  const legal = isLegalDelivery(delivery.extraType);
  const totalRuns = delivery.runs + delivery.extras;

  const overNumber = Math.floor(state.legalBalls / BALLS_PER_OVER);
  const ballInOver = legal
    ? (state.legalBalls % BALLS_PER_OVER) + 1
    : state.legalBalls % BALLS_PER_OVER;

  const nextLegalBalls = legal ? state.legalBalls + 1 : state.legalBalls;
  const nextTotalRuns = state.totalRuns + totalRuns;
  const nextTotalWickets = delivery.wicket ? state.totalWickets + 1 : state.totalWickets;

  const inningsComplete =
    nextTotalWickets >= MAX_WICKETS_PER_INNINGS || nextLegalBalls >= maxLegalBalls;

  return {
    innings: state.innings,
    overNumber,
    ballInOver,
    batter: delivery.batter,
    bowler: delivery.bowler,
    runs: delivery.runs,
    extras: delivery.extras,
    totalRuns,
    extraType: delivery.extraType,
    wicket: delivery.wicket,
    legal,
    commentary: delivery.commentary ?? null,
    nextState: {
      innings: state.innings,
      totalRuns: nextTotalRuns,
      totalWickets: nextTotalWickets,
      legalBalls: nextLegalBalls,
    },
    inningsComplete,
  };
}
