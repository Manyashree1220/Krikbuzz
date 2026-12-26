import { NextFunction, Request, Response } from 'express';
import { BadRequestError } from '../../shared/errors';
import { parseNonNegativeInt } from '../../shared/types';
import { BallsService } from './balls.service';

export class BallsController {
  constructor(private readonly service: BallsService) {}

  getBalls = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const matchId = req.params.id;
      const rawSince = req.validatedQuery?.since ?? req.query.since ?? '0';
      const since = parseNonNegativeInt(rawSince);

      if (since === null) {
        throw new BadRequestError('Query parameter "since" must be a non-negative integer');
      }

      const balls = await this.service.getBallsSince(String(matchId), since);
      res.status(200).json({ balls });
    } catch (error) {
      next(error);
    }
  };
}
