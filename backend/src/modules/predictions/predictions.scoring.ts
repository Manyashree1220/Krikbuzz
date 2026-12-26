import { PredictionBucket } from '@prisma/client';
import { ExternalPredictionBucket } from './predictions.types';

const BUCKET_ORDER: PredictionBucket[] = [
  PredictionBucket.RANGE_0_5,
  PredictionBucket.RANGE_6_10,
  PredictionBucket.RANGE_11_PLUS,
];

export const POINTS_EXACT_MATCH = 10;
export const POINTS_ADJACENT_MATCH = 3;
export const POINTS_NO_MATCH = 0;

export function toPrismaBucket(bucket: ExternalPredictionBucket): PredictionBucket {
  switch (bucket) {
    case '0-5':
      return PredictionBucket.RANGE_0_5;
    case '6-10':
      return PredictionBucket.RANGE_6_10;
    case '11+':
      return PredictionBucket.RANGE_11_PLUS;
  }
}

export function toExternalBucket(bucket: PredictionBucket): ExternalPredictionBucket {
  switch (bucket) {
    case PredictionBucket.RANGE_0_5:
      return '0-5';
    case PredictionBucket.RANGE_6_10:
      return '6-10';
    case PredictionBucket.RANGE_11_PLUS:
      return '11+';
  }
}

/**
 * Classifies total runs scored in an over (including extras) into a prediction bucket.
 */
export function bucketFromRuns(totalRuns: number): PredictionBucket {
  if (totalRuns <= 5) {
    return PredictionBucket.RANGE_0_5;
  }
  if (totalRuns <= 10) {
    return PredictionBucket.RANGE_6_10;
  }
  return PredictionBucket.RANGE_11_PLUS;
}

/**
 * Scores a prediction against actual over runs (including extras):
 * - Exact bucket match: 10 points
 * - Immediately adjacent bucket: 3 points
 * - Otherwise: 0 points
 */
export function scorePrediction(
  predicted: PredictionBucket,
  actualTotalRuns: number,
): { points: number; actualBucket: PredictionBucket; isCorrect: boolean } {
  const actualBucket = bucketFromRuns(actualTotalRuns);
  const predictedIdx = BUCKET_ORDER.indexOf(predicted);
  const actualIdx = BUCKET_ORDER.indexOf(actualBucket);
  const distance = Math.abs(predictedIdx - actualIdx);

  if (distance === 0) {
    return { points: POINTS_EXACT_MATCH, actualBucket, isCorrect: true };
  }
  if (distance === 1) {
    return { points: POINTS_ADJACENT_MATCH, actualBucket, isCorrect: false };
  }
  return { points: POINTS_NO_MATCH, actualBucket, isCorrect: false };
}
