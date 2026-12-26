/**
 * Domain model used by every UI component, store and hook.
 *
 * These types are the frontend's own vocabulary. Wire payloads from the backend are
 * validated in `schemas.ts` and translated here by `services/adapters/wire-mappers.ts`,
 * so an unconfirmed backend field name is changed in exactly one place.
 */

export type DataMode = "live" | "mock";

export type Bucket = "0-5" | "6-10" | "11+";
export const BUCKETS: readonly Bucket[] = ["0-5", "6-10", "11+"] as const;

export type ExtraType = "wide" | "no-ball" | "bye" | "leg-bye";

export interface User {
  id: string;
  name: string;
  email: string | null;
  role: "fan" | "admin";
}

export interface AuthSession {
  token: string;
  user: User;
}

export interface Team {
  id: string;
  name: string;
  shortName: string;
}

/** Authoritative score after a given ball sequence. */
export interface ScoreSnapshot {
  /** Ball sequence this snapshot is valid for. */
  seq: number;
  /** Simulator loop counter; 0 when the backend does not loop. */
  cycle: number;
  innings: number;
  battingTeamId: string | null;
  runs: number;
  wickets: number;
  /** Legal deliveries bowled in this innings (wides and no-balls excluded). */
  legalBalls: number;
  batter: string | null;
  bowler: string | null;
  /** Runs required to win, when the backend supplies a chase target. */
  target: number | null;
}

export type MatchStatus = "live" | "upcoming" | "completed" | "unknown";

export interface Match {
  id: string;
  title: string;
  status: MatchStatus;
  isDemo: boolean;
  format: string | null;
  venue: string | null;
  teams: Team[];
  oversPerInnings: number | null;
  snapshot: ScoreSnapshot | null;
}

export type CommentaryStatus = "pending" | "ready" | "unavailable";

export interface Wicket {
  kind: string | null;
  playerOut: string | null;
}

export interface Ball {
  /** Unique, gapless, per-match sequence. The only identity used for keys and dedupe. */
  seq: number;
  cycle: number;
  innings: number;
  /** 1-based over number (the 16th over is `16`, shown as 15.x). */
  over: number;
  /** Legal ball number within the over (1–6). An extra carries the number of the ball being re-bowled. */
  ball: number;
  batter: string | null;
  bowler: string | null;
  /** Total runs added to the team by this delivery, extras included. */
  runs: number;
  /** Runs credited to the batter. */
  batterRuns: number;
  extra: ExtraType | null;
  /** False for wides and no-balls. */
  legal: boolean;
  wicket: Wicket | null;
  commentary: string | null;
  commentaryStatus: CommentaryStatus;
  timestamp: string | null;
  /** Post-delivery score, when the backend attaches one. */
  score: ScoreSnapshot | null;
}

export type PredictionOutcome = "correct" | "adjacent" | "incorrect";

export interface Prediction {
  cycle: number;
  innings: number;
  over: number;
  bucket: Bucket;
  status: "confirmed" | "scored";
  actualRuns: number | null;
  points: number | null;
  outcome: PredictionOutcome | null;
}

export interface PredictionTarget {
  cycle: number;
  innings: number;
  over: number;
  /** open → accepting calls, locked → over has started. */
  status: "open" | "locked";
}

export interface PredictionState {
  /**
   * False when the backend offers no way to read eligibility. The UI then derives the
   * upcoming over from the live score and lets the server accept or reject the call.
   */
  supported: boolean;
  target: PredictionTarget | null;
  mine: Prediction[];
}

export interface PredictionInput {
  innings: number;
  over: number;
  bucket: Bucket;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  correct: number | null;
  totalPredictions?: number | null;
  recent: PredictionOutcome[] | null;
}

export interface Leaderboard {
  entries: LeaderboardEntry[];
  me: { rank: number; points: number } | null;
}

export interface ChatMessage {
  id: string;
  userId: string | null;
  name: string;
  text: string;
  timestamp: string | null;
}

export interface ChatHistory {
  /** False when the backend offers no chat history read; the room then starts from live events. */
  supported: boolean;
  messages: ChatMessage[];
}

export interface AskAnswer {
  answer: string;
  /** False when the backend flags the question as outside the match data. Null when not stated. */
  supported: boolean | null;
  /** Ball sequence the answer was computed against, when supplied. */
  snapshotSeq: number | null;
  intent?: string | null;
  provider?: string | null;
}

export interface InningsSummary {
  cycle: number;
  innings: number;
  text: string;
}

export interface AiStatus {
  provider: string;
  model: string | null;
  configured: boolean;
  circuitBreaker: {
    state: "CLOSED" | "OPEN";
    reason: string | null;
    openUntil: string | null;
  };
  commentaryQueue: {
    pending: number;
    status: "healthy" | "delayed_quota" | "delayed_circuit" | "delayed_backlog" | "unconfigured";
    expectedDelaySeconds: number | null;
  } | null;
}
