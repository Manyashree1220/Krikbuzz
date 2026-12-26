import WebSocket from 'ws';
import { CommentaryEvent } from '../ai/ai.types';
import { BroadcastBallEvent } from '../balls/balls.types';
import { BroadcastChatEvent } from '../chat/chat.types';

export type ClientMode = 'REPLAY' | 'LIVE';

export interface WsClientState {
  id: string;
  ws: WebSocket;
  matchId: string;
  mode: ClientMode;
  lastSentSeq: number;
  replayBuffer: BroadcastBallEvent[];
  isAlive: boolean;
  closed: boolean;
}

export interface WsErrorMessage {
  type: 'error';
  code: string;
  message: string;
}

export type WsOutboundPayload =
  | BroadcastBallEvent
  | BroadcastChatEvent
  | CommentaryEvent
  | WsErrorMessage;

export interface WsHubConfig {
  heartbeatIntervalMs: number;
  maxReplayBuffer: number;
  maxBufferedAmountBytes: number;
}
