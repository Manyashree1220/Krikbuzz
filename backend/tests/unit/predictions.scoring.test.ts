import { PredictionBucket } from '@prisma/client';
import {
  bucketFromRuns,
  POINTS_ADJACENT_MATCH,
  POINTS_EXACT_MATCH,
  POINTS_NO_MATCH,
  scorePrediction,
} from '../../src/modules/predictions/predictions.scoring';

describe('Prediction Scoring — Unit Tests', () => {
  it('maps total runs (including extras) to the correct bucket', () => {
    expect(bucketFromRuns(0)).toBe(PredictionBucket.RANGE_0_5);
    expect(bucketFromRuns(5)).toBe(PredictionBucket.RANGE_0_5);
    expect(bucketFromRuns(6)).toBe(PredictionBucket.RANGE_6_10);
    expect(bucketFromRuns(10)).toBe(PredictionBucket.RANGE_6_10);
    expect(bucketFromRuns(11)).toBe(PredictionBucket.RANGE_11_PLUS);
    expect(bucketFromRuns(24)).toBe(PredictionBucket.RANGE_11_PLUS);
  });

  it('awards 10 points for exact bucket match', () => {
    expect(scorePrediction(PredictionBucket.RANGE_0_5, 4)).toEqual({
      points: POINTS_EXACT_MATCH,
      actualBucket: PredictionBucket.RANGE_0_5,
      isCorrect: true,
    });
    expect(scorePrediction(PredictionBucket.RANGE_6_10, 10)).toEqual({
      points: POINTS_EXACT_MATCH,
      actualBucket: PredictionBucket.RANGE_6_10,
      isCorrect: true,
    });
    expect(scorePrediction(PredictionBucket.RANGE_11_PLUS, 14)).toEqual({
      points: POINTS_EXACT_MATCH,
      actualBucket: PredictionBucket.RANGE_11_PLUS,
      isCorrect: true,
    });
  });

  it('awards 3 points for immediately adjacent bucket match', () => {
    expect(scorePrediction(PredictionBucket.RANGE_0_5, 6)).toEqual({
      points: POINTS_ADJACENT_MATCH,
      actualBucket: PredictionBucket.RANGE_6_10,
      isCorrect: false,
    });
    expect(scorePrediction(PredictionBucket.RANGE_6_10, 5)).toEqual({
      points: POINTS_ADJACENT_MATCH,
      actualBucket: PredictionBucket.RANGE_0_5,
      isCorrect: false,
    });
    expect(scorePrediction(PredictionBucket.RANGE_6_10, 12)).toEqual({
      points: POINTS_ADJACENT_MATCH,
      actualBucket: PredictionBucket.RANGE_11_PLUS,
      isCorrect: false,
    });
    expect(scorePrediction(PredictionBucket.RANGE_11_PLUS, 8)).toEqual({
      points: POINTS_ADJACENT_MATCH,
      actualBucket: PredictionBucket.RANGE_6_10,
      isCorrect: false,
    });
  });

  it('awards 0 points for non-adjacent buckets', () => {
    expect(scorePrediction(PredictionBucket.RANGE_0_5, 11)).toEqual({
      points: POINTS_NO_MATCH,
      actualBucket: PredictionBucket.RANGE_11_PLUS,
      isCorrect: false,
    });
    expect(scorePrediction(PredictionBucket.RANGE_11_PLUS, 3)).toEqual({
      points: POINTS_NO_MATCH,
      actualBucket: PredictionBucket.RANGE_0_5,
      isCorrect: false,
    });
  });
});
