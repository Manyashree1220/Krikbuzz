import { ExtraType } from '@prisma/client';

export interface ScoreboardState {
  innings: number;
  totalRuns: number;
  totalWickets: number;
  legalBalls: number;
}

export interface DeliveryInput {
  batter: string;
  bowler: string;
  runs: number;
  extras: number;
  extraType: ExtraType;
  wicket: boolean;
  commentary?: string | null;
}

export interface ComputedDelivery {
  innings: number;
  overNumber: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runs: number;
  extras: number;
  totalRuns: number;
  extraType: ExtraType;
  wicket: boolean;
  legal: boolean;
  commentary: string | null;
  nextState: ScoreboardState;
  inningsComplete: boolean;
}

export interface BallDTO {
  id: string;
  matchId: string;
  seq: number;
  cycle: number;
  innings: number;
  over: number;
  overNumber: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runs: number;
  extras: number;
  totalRuns: number;
  extraType: ExtraType;
  wicket: boolean;
  legal: boolean;
  commentary: string | null;
  createdAt: string;
}

export interface BroadcastBallEvent {
  type: 'ball';
  seq: number;
  cycle: number;
  matchId: string;
  innings: number;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runs: number;
  extras: number;
  totalRuns: number;
  wicket: boolean;
  legal: boolean;
  commentary: string | null;
}
