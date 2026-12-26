import type {
  Ball,
  ChatMessage,
  CommentaryStatus,
  InningsSummary,
  Prediction,
} from "./api.types";

/**
 * Realtime events after validation and mapping.
 * Only `ball` (with `type` and `seq`) is confirmed by the assessment brief; every other
 * event is a PROPOSED schema documented in BACKEND_INTEGRATION.md.
 */
export type RealtimeEvent =
  | { type: "ball"; ball: Ball }
  | { type: "commentary"; seq: number; text: string | null; status: CommentaryStatus }
  | { type: "replay_complete"; lastSeq: number | null }
  | { type: "chat"; message: ChatMessage }
  | { type: "leaderboard_updated" }
  | { type: "prediction_state" }
  | { type: "prediction_result"; userId: string | null; prediction: Prediction }
  | { type: "innings_summary"; summary: InningsSummary }
  | { type: "heartbeat" }
  | { type: "error"; code: string | null; message: string };

export type ConnectionStatus =
  | "connecting"
  | "live"
  | "reconnecting"
  | "catching_up"
  | "offline"
  | "unavailable";

/** Minimal socket surface shared by the native WebSocket adapter and the mock adapter. */
export interface MatchSocket {
  onopen: (() => void) | null;
  onmessage: ((data: unknown) => void) | null;
  onclose: ((code?: number) => void) | null;
  close(): void;
}
