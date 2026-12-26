import { ExtraType } from '@prisma/client';
import {
  applyDelivery,
  calculateRunRate,
  formatOvers,
  getOverAndBall,
  isLegalDelivery,
} from '../../src/modules/balls/scoring.service';
import { ScoreboardState } from '../../src/modules/balls/balls.types';

describe('Scoring Service — Unit Tests', () => {
  const initialState: ScoreboardState = {
    innings: 1,
    totalRuns: 0,
    totalWickets: 0,
    legalBalls: 0,
  };

  describe('isLegalDelivery', () => {
    it('treats NONE, BYE, and LEG_BYE as legal deliveries', () => {
      expect(isLegalDelivery(ExtraType.NONE)).toBe(true);
      expect(isLegalDelivery(ExtraType.BYE)).toBe(true);
      expect(isLegalDelivery(ExtraType.LEG_BYE)).toBe(true);
    });

    it('treats WIDE and NO_BALL as illegal deliveries', () => {
      expect(isLegalDelivery(ExtraType.WIDE)).toBe(false);
      expect(isLegalDelivery(ExtraType.NO_BALL)).toBe(false);
    });
  });

  describe('overs calculation (integer math only)', () => {
    it('formats overs accurately', () => {
      expect(formatOvers(0)).toBe('0.0');
      expect(formatOvers(1)).toBe('0.1');
      expect(formatOvers(5)).toBe('0.5');
      expect(formatOvers(6)).toBe('1.0');
      expect(formatOvers(51)).toBe('8.3');
      expect(formatOvers(120)).toBe('20.0');
    });

    it('computes over and ballInOver components', () => {
      expect(getOverAndBall(51)).toEqual({ over: 8, ballInOver: 3 });
      expect(getOverAndBall(12)).toEqual({ over: 2, ballInOver: 0 });
    });

    it('rejects negative or non-integer legalBalls', () => {
      expect(() => formatOvers(-1)).toThrow();
      expect(() => formatOvers(1.5)).toThrow();
    });
  });

  describe('calculateRunRate', () => {
    it('returns 0 safely when legalBalls is zero', () => {
      expect(calculateRunRate(0, 0)).toBe(0);
      expect(calculateRunRate(5, 0)).toBe(0);
    });

    it('computes exact run rate from runs and legal balls', () => {
      expect(calculateRunRate(6, 6)).toBe(6);
      expect(calculateRunRate(50, 30)).toBe(10);
      expect(calculateRunRate(13, 9)).toBe(8.67);
      expect(calculateRunRate(45, 51)).toBe(5.29);
    });
  });

  describe('applyDelivery — legal deliveries', () => {
    it('scores a normal boundary (4 runs)', () => {
      const result = applyDelivery(initialState, {
        batter: 'Player A',
        bowler: 'Player B',
        runs: 4,
        extras: 0,
        extraType: ExtraType.NONE,
        wicket: false,
      });

      expect(result.legal).toBe(true);
      expect(result.totalRuns).toBe(4);
      expect(result.overNumber).toBe(0);
      expect(result.ballInOver).toBe(1);
      expect(result.nextState).toEqual({
        innings: 1,
        totalRuns: 4,
        totalWickets: 0,
        legalBalls: 1,
      });
      expect(result.inningsComplete).toBe(false);
    });

    it('scores a bye as a legal delivery with extras included in totalRuns', () => {
      const state: ScoreboardState = { innings: 1, totalRuns: 10, totalWickets: 1, legalBalls: 5 };
      const result = applyDelivery(state, {
        batter: 'Player A',
        bowler: 'Player B',
        runs: 0,
        extras: 2,
        extraType: ExtraType.BYE,
        wicket: false,
      });

      expect(result.legal).toBe(true);
      expect(result.totalRuns).toBe(2);
      expect(result.overNumber).toBe(0);
      expect(result.ballInOver).toBe(6);
      expect(result.nextState.legalBalls).toBe(6);
      expect(result.nextState.totalRuns).toBe(12);
    });

    it('scores a leg-bye as a legal delivery', () => {
      const result = applyDelivery(initialState, {
        batter: 'Player A',
        bowler: 'Player B',
        runs: 0,
        extras: 1,
        extraType: ExtraType.LEG_BYE,
        wicket: false,
      });

      expect(result.legal).toBe(true);
      expect(result.nextState.legalBalls).toBe(1);
      expect(result.nextState.totalRuns).toBe(1);
    });

    it('handles a wicket and completes innings on the 10th wicket', () => {
      const state: ScoreboardState = { innings: 1, totalRuns: 120, totalWickets: 9, legalBalls: 95 };
      const result = applyDelivery(state, {
        batter: 'Tailender',
        bowler: 'Pacer',
        runs: 0,
        extras: 0,
        extraType: ExtraType.NONE,
        wicket: true,
      });

      expect(result.wicket).toBe(true);
      expect(result.legal).toBe(true);
      expect(result.nextState.totalWickets).toBe(10);
      expect(result.nextState.legalBalls).toBe(96);
      expect(result.inningsComplete).toBe(true);
    });

    it('completes innings when the final legal ball of the 20th over is bowled', () => {
      const state: ScoreboardState = { innings: 1, totalRuns: 175, totalWickets: 5, legalBalls: 119 };
      const result = applyDelivery(state, {
        batter: 'Finisher',
        bowler: 'Death Bowler',
        runs: 6,
        extras: 0,
        extraType: ExtraType.NONE,
        wicket: false,
      });

      expect(result.overNumber).toBe(19);
      expect(result.ballInOver).toBe(6);
      expect(result.nextState.legalBalls).toBe(120);
      expect(result.inningsComplete).toBe(true);
    });
  });

  describe('applyDelivery — illegal deliveries', () => {
    it('does not increment legalBalls on a WIDE delivery', () => {
      const state: ScoreboardState = { innings: 1, totalRuns: 12, totalWickets: 0, legalBalls: 8 };
      const result = applyDelivery(state, {
        batter: 'Player A',
        bowler: 'Player B',
        runs: 0,
        extras: 1,
        extraType: ExtraType.WIDE,
        wicket: false,
      });

      expect(result.legal).toBe(false);
      expect(result.totalRuns).toBe(1);
      expect(result.overNumber).toBe(1);
      expect(result.ballInOver).toBe(2);
      expect(result.nextState.legalBalls).toBe(8);
      expect(result.nextState.totalRuns).toBe(13);
    });

    it('includes both bat runs and extra on a NO_BALL without incrementing legalBalls', () => {
      const state: ScoreboardState = { innings: 1, totalRuns: 20, totalWickets: 1, legalBalls: 14 };
      const result = applyDelivery(state, {
        batter: 'Player A',
        bowler: 'Player B',
        runs: 4,
        extras: 1,
        extraType: ExtraType.NO_BALL,
        wicket: false,
      });

      expect(result.legal).toBe(false);
      expect(result.totalRuns).toBe(5);
      expect(result.nextState.legalBalls).toBe(14);
      expect(result.nextState.totalRuns).toBe(25);
    });

    it('allows a stumping/run-out wicket on a wide', () => {
      const result = applyDelivery(initialState, {
        batter: 'Player A',
        bowler: 'Player B',
        runs: 0,
        extras: 1,
        extraType: ExtraType.WIDE,
        wicket: true,
      });

      expect(result.legal).toBe(false);
      expect(result.wicket).toBe(true);
      expect(result.nextState.totalWickets).toBe(1);
      expect(result.nextState.legalBalls).toBe(0);
    });
  });

  describe('applyDelivery — rule validation', () => {
    it('rejects extras on a normal delivery', () => {
      expect(() =>
        applyDelivery(initialState, {
          batter: 'A',
          bowler: 'B',
          runs: 1,
          extras: 1,
          extraType: ExtraType.NONE,
          wicket: false,
        }),
      ).toThrow();
    });

    it('rejects wide with zero extras or non-zero bat runs', () => {
      expect(() =>
        applyDelivery(initialState, {
          batter: 'A',
          bowler: 'B',
          runs: 0,
          extras: 0,
          extraType: ExtraType.WIDE,
          wicket: false,
        }),
      ).toThrow();

      expect(() =>
        applyDelivery(initialState, {
          batter: 'A',
          bowler: 'B',
          runs: 2,
          extras: 1,
          extraType: ExtraType.WIDE,
          wicket: false,
        }),
      ).toThrow();
    });

    it('rejects deliveries after 10 wickets have already fallen', () => {
      const completed: ScoreboardState = {
        innings: 1,
        totalRuns: 100,
        totalWickets: 10,
        legalBalls: 80,
      };
      expect(() =>
        applyDelivery(completed, {
          batter: 'A',
          bowler: 'B',
          runs: 0,
          extras: 0,
          extraType: ExtraType.NONE,
          wicket: false,
        }),
      ).toThrow();
    });
  });
});
