import { NextFunction, Request, Response } from 'express';
import { SimulateMatchInput } from './simulator.schemas';
import { MatchSimulatorService } from './simulator.service';

export class SimulatorController {
  constructor(private readonly simulatorService: MatchSimulatorService) {}

  simulate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const matchId = String(req.params.id);
      const { count } = req.body as SimulateMatchInput;
      const balls = await this.simulatorService.simulateControlledTicks(matchId, count);
      res.status(200).json({
        matchId,
        simulatedCount: balls.length,
        balls,
      });
    } catch (error) {
      next(error);
    }
  };
}
