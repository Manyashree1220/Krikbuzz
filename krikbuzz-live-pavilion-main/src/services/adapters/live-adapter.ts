import type { MatchSocket } from "@/contracts/events.types";
import { wireAiStatusSchema, wireHealthSchema } from "@/contracts/schemas";
import { ApiError } from "@/lib/errors";
import type { ApiClient } from "@/services/api/client";
import type { MatchService } from "@/services/match-service";

import { PROPOSED_ENDPOINTS, WS_AUTH } from "./contract-capabilities";
import {
  parseAsk,
  parseAuth,
  parseBalls,
  parseChatHistory,
  parseChatPostResponse,
  parseLeaderboard,
  parseMatch,
  parseMatches,
  parsePredictionResponse,
  parsePredictionState,
  parseUserResponse,
} from "./wire-mappers";

export interface LiveAdapterOptions {
  client: ApiClient;
  wsBaseUrl: string;
  getToken: () => string | null;
  /** Injectable for tests. */
  createWebSocket?: (url: string) => WebSocket;
}

const matchPath = (matchId: string, suffix = "") => `/api/matches/${encodeURIComponent(matchId)}${suffix}`;

/** Production adapter: the Antigravity backend over REST + one native WebSocket per match. */
export function createLiveAdapter(options: LiveAdapterOptions): MatchService {
  const { client } = options;
  const createWebSocket = options.createWebSocket ?? ((url: string) => new WebSocket(url));

  const service: MatchService = {
    mode: "live",
    transport: "WebSocket",

    health: (signal) =>
      client.request({
        path: "/api/health",
        auth: "none",
        signal,
        parse: (payload) => {
          const parsed = wireHealthSchema.safeParse(payload);
          if (!parsed.success) throw new ApiError({ kind: "validation", message: "Unexpected health payload." });
          return parsed.data;
        },
      }),

    getAiStatus: (signal) =>
      client.request({
        path: "/api/ai/status",
        auth: "none",
        signal,
        parse: (payload) => {
          const parsed = wireAiStatusSchema.safeParse(payload);
          if (!parsed.success) throw new ApiError({ kind: "validation", message: "Unexpected AI status payload." });
          return parsed.data;
        },
      }),

    signup: (input) =>
      client.request({ method: "POST", path: "/api/auth/signup", auth: "none", body: input, parse: parseAuth }),

    login: (input) =>
      client.request({ method: "POST", path: "/api/auth/login", auth: "none", body: input, parse: parseAuth }),

    me: (signal) =>
      client.request({ method: "GET", path: "/api/auth/me", auth: "required", signal, parse: parseUserResponse }),

    listMatches: (signal) => client.request({ path: "/api/matches", signal, parse: parseMatches }),

    getMatch: (matchId, signal) =>
      client.request({ path: matchPath(matchId), signal, parse: parseMatch }),

    getBalls: (matchId, since, signal) =>
      client.request({
        path: matchPath(matchId, "/balls"),
        query: { since },
        signal,
        parse: (payload) => parseBalls(payload, "history"),
      }),

    openSocket(matchId, since) {
      const url = new URL(`${options.wsBaseUrl}/ws`);
      url.searchParams.set("matchId", matchId);
      url.searchParams.set("since", String(since));
      const token = options.getToken();
      if (WS_AUTH === "query-token" && token) url.searchParams.set("token", token);

      const ws = createWebSocket(url.toString());
      const socket: MatchSocket = {
        onopen: null,
        onmessage: null,
        onclose: null,
        close() {
          ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
          try {
            ws.close();
          } catch {
            // Closing a socket that never opened can throw in some browsers; nothing to recover.
          }
        },
      };
      ws.onopen = () => socket.onopen?.();
      ws.onmessage = (event: MessageEvent) => socket.onmessage?.(event.data);
      // An `error` is always followed by `close`; reconnect logic keys off close code.
      ws.onclose = (event: CloseEvent) => socket.onclose?.(event?.code);
      return socket;
    },

    async getPredictionState(matchId, signal) {
      if (!PROPOSED_ENDPOINTS.predictionState || !options.getToken()) {
        return { supported: false, target: null, mine: [] };
      }
      return client.request({
        path: matchPath(matchId, "/predictions"),
        auth: "required",
        signal,
        parse: (payload) => parsePredictionState(payload, true),
      });
    },

    submitPrediction: (matchId, input) =>
      client.request({
        method: "POST",
        path: matchPath(matchId, "/predictions"),
        auth: "required",
        // Backend over numbering is 0-based (Over 1 -> 0).
        body: { innings: input.innings, over: input.over - 1, bucket: input.bucket },
        parse: (payload) => parsePredictionResponse(payload, input, true),
      }),

    getLeaderboard: (matchId, signal, cycle) =>
      client.request({
        path: matchPath(matchId, "/leaderboard"),
        ...(cycle !== undefined && cycle > 0 ? { query: { cycle } } : {}),
        signal,
        parse: parseLeaderboard,
      }),

    async getChatHistory(matchId, signal) {
      if (!PROPOSED_ENDPOINTS.chatHistory) return { supported: false, messages: [] };
      const messages = await client.request({
        path: matchPath(matchId, "/chat"),
        query: { limit: 50 },
        signal,
        parse: parseChatHistory,
      });
      return { supported: true, messages };
    },

    postChat: (matchId, text) =>
      client.request({
        method: "POST",
        path: matchPath(matchId, "/chat"),
        auth: "required",
        body: { text },
        timeoutMs: 20_000,
        parse: parseChatPostResponse,
      }),

    ask: (matchId, question, signal) =>
      client.request({
        method: "POST",
        path: matchPath(matchId, "/ask"),
        body: { question },
        signal,
        timeoutMs: 30_000,
        parse: parseAsk,
      }),

    simulate: (matchId) =>
      client.request({
        method: "POST",
        path: matchPath(matchId, "/simulate"),
        auth: "required",
        parse: () => undefined,
      }),
  };

  return service;
}
