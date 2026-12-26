import { NextFunction, Request, Response } from 'express';
import { BadRequestError } from '../../shared/errors';
import { parseNonNegativeInt } from '../../shared/types';
import { LeaderboardService } from './leaderboard.service';

export class LeaderboardController {
  constructor(private readonly service: LeaderboardService) {}

  getLeaderboard = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const matchId = String(req.params.id);
      let cycle: number | undefined;

      if (req.query.cycle !== undefined) {
        const parsed = parseNonNegativeInt(req.query.cycle);
        if (parsed === null || parsed < 1) {
          throw new BadRequestError('Query parameter "cycle" must be a positive integer');
        }
        cycle = parsed;
      }

      const leaderboard = await this.service.getMatchLeaderboard(matchId, cycle);
      res.status(200).json({
        matchId,
        ...(cycle !== undefined ? { cycle } : {}),
        leaderboard,
      });
    } catch (error) {
      next(error);
    }
  };
}
