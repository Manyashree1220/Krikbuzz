import { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../../shared/errors';
import { CreatePredictionInput } from './predictions.schemas';
import { PredictionsService } from './predictions.service';

export class PredictionsController {
  constructor(private readonly service: PredictionsService) {}

  getState = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError('Authentication required');
      }
      const matchId = String(req.params.id);
      const state = await this.service.getPredictionState(matchId, req.user.id);
      res.status(200).json(state);
    } catch (error) {
      next(error);
    }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError('Authentication required');
      }
      const matchId = String(req.params.id);
      const prediction = await this.service.submitPrediction(
        matchId,
        req.user.id,
        req.body as CreatePredictionInput,
      );
      res.status(201).json({ prediction });
    } catch (error) {
      next(error);
    }
  };
}
