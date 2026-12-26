import { MatchStatus } from '@prisma/client';

export interface MatchDTO {
  id: string;
  name: string;
  status: MatchStatus;
  currentCycle: number;
  currentInnings: number;
  homeTeam: string;
  awayTeam: string;
  totalRuns: number;
  totalWickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  lastSeq: number;
  createdAt: string;
}
