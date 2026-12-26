import type {
  AiStatus,
  AskAnswer,
  AuthSession,
  Ball,
  ChatHistory,
  ChatMessage,
  DataMode,
  Leaderboard,
  Match,
  Prediction,
  PredictionInput,
  PredictionState,
} from "@/contracts/api.types";
import type { MatchSocket } from "@/contracts/events.types";

/**
 * The single seam between the UI and any data source.
 *
 * `live-adapter.ts` implements it against the Antigravity backend; `mock-adapter.ts`
 * implements it for the development preview. Components, hooks and the realtime manager
 * only ever see this interface.
 */
export interface MatchService {
  readonly mode: DataMode;
  /** Human-readable transport name for the connection details popover. */
  readonly transport: string;

  health(signal?: AbortSignal): Promise<{ status: string }>;
  getAiStatus?(signal?: AbortSignal): Promise<AiStatus>;

  signup(input: { email: string; password: string; name: string }): Promise<AuthSession>;
  login(input: { email: string; password: string }): Promise<AuthSession>;
  me?(signal?: AbortSignal): Promise<{ id: string; name: string; email: string | null; role: "fan" | "admin" }>;

  listMatches(signal?: AbortSignal): Promise<Match[]>;
  /** Resolves the match (and its score snapshot, when supplied). Rejects with a 404 ApiError when unknown. */
  getMatch(matchId: string, signal?: AbortSignal): Promise<Match>;
  /** Balls with `seq > since`, ascending. */
  getBalls(matchId: string, since: number, signal?: AbortSignal): Promise<Ball[]>;
  openSocket(matchId: string, since: number): MatchSocket;

  getPredictionState(matchId: string, signal?: AbortSignal): Promise<PredictionState>;
  /** Resolves with the server-confirmed prediction. Never retried automatically. */
  submitPrediction(matchId: string, input: PredictionInput): Promise<Prediction>;

  getLeaderboard(matchId: string, signal?: AbortSignal, cycle?: number): Promise<Leaderboard>;

  getChatHistory(matchId: string, signal?: AbortSignal): Promise<ChatHistory>;
  /** Resolves with the accepted message when the server echoes it, otherwise null. */
  postChat(matchId: string, text: string): Promise<ChatMessage | null>;

  ask(matchId: string, question: string, signal?: AbortSignal): Promise<AskAnswer>;

  /** Admin only; the server enforces the role. */
  simulate(matchId: string): Promise<void>;
}
