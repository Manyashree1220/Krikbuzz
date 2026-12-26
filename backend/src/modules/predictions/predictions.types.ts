export type ExternalPredictionBucket = '0-5' | '6-10' | '11+';

export interface PredictionDTO {
  id: string;
  matchId: string;
  userId: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: ExternalPredictionBucket;
  pointsAwarded: number | null;
  actualRuns: number | null;
  actualBucket: ExternalPredictionBucket | null;
  isCorrect: boolean | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface PredictionTargetDTO {
  cycle: number;
  innings: number;
  over: number;
  status: 'open' | 'locked';
}

export interface PredictionStateDTO {
  target: PredictionTargetDTO | null;
  mine: PredictionDTO[];
}
