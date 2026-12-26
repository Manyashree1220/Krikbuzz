import { DEFAULT_MAX_OVERS_PER_INNINGS, BALLS_PER_OVER } from '../balls/scoring.service';
import { PredictionsRepository, toPredictionDTO } from './predictions.repository';
import { CreatePredictionInput } from './predictions.schemas';
import { PredictionDTO, PredictionStateDTO } from './predictions.types';

export class PredictionsService {
  constructor(private readonly repository: PredictionsRepository) {}

  async getPredictionState(matchId: string, userId: string): Promise<PredictionStateDTO> {
    const { match, predictions } = await this.repository.getMatchAndUserPredictions(
      matchId,
      userId,
    );
    const currentOverZeroBased = Math.floor(match.legalBalls / BALLS_PER_OVER);
    const nextOverZeroBased = currentOverZeroBased + 1;
    const isCompleted = match.status === 'COMPLETED';
    const target =
      !isCompleted && nextOverZeroBased < DEFAULT_MAX_OVERS_PER_INNINGS
        ? {
            cycle: match.currentCycle,
            innings: match.currentInnings,
            over: nextOverZeroBased,
            status: 'open' as const,
          }
        : null;

    return {
      target,
      mine: predictions.map(toPredictionDTO),
    };
  }

  async submitPrediction(
    matchId: string,
    userId: string,
    input: CreatePredictionInput,
  ): Promise<PredictionDTO> {
    const prediction = await this.repository.createPredictionAtomic({
      matchId,
      userId,
      cycle: input.cycle,
      innings: input.innings,
      overNumber: input.over,
      bucket: input.bucket,
    });
    return toPredictionDTO(prediction);
  }
}
