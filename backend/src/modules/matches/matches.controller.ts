import { NextFunction, Request, Response } from 'express';
import { MatchesService } from './matches.service';
import { CreateMatchInput } from './matches.schemas';

export class MatchesController {
  constructor(private readonly service: MatchesService) {}

  listMatches = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const matches = await this.service.listMatches();
      res.status(200).json({ matches });
    } catch (error) {
      next(error);
    }
  };

  getMatch = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const match = await this.service.getMatchById(String(req.params.id));
      res.status(200).json({ match });
    } catch (error) {
      next(error);
    }
  };

  createMatch = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const match = await this.service.createMatch(req.body as CreateMatchInput);
      res.status(201).json({ match });
    } catch (error) {
      next(error);
    }
  };
}
