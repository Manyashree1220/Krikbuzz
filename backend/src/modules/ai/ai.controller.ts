import { NextFunction, Request, Response } from 'express';
import { AskMatchService } from './ask.service';

export class AiController {
  constructor(private readonly askService: AskMatchService) {}

  ask = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const matchId = String(req.params.id);
      const { question } = req.body as { question: string };
      const result = await this.askService.answerQuestion(matchId, question);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };
}
