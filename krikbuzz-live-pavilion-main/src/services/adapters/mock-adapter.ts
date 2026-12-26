import { ApiError, hasStatus } from "@/lib/errors";
import type { MatchService } from "@/services/match-service";
import { getAuthToken, useAuthStore } from "@/stores/auth.store";

import { MockBackend } from "./mock/mock-backend";
import {
  parseAsk,
  parseAuth,
  parseBalls,
  parseChatHistory,
  parseChatPostResponse,
  parseLeaderboard,
  parseMatches,
  parsePredictionResponse,
  parsePredictionState,
} from "./wire-mappers";

/**
 * DEVELOPMENT PREVIEW ADAPTER.
 *
 * Implements the same `MatchService` interface as the live adapter, backed by an
 * in-browser simulator. It is only ever imported behind `import.meta.env.DEV`
 * (see `services/index.ts`), so it is absent from production bundles.
 */

let backend: MockBackend | null = null;
const getBackend = (): MockBackend => (backend ??= new MockBackend());

/** Controls used by the Development preview panel to demonstrate recovery behaviour. */
export const mockControls = {
  dropConnection: (ms: number) => getBackend().dropConnection(ms),
  skipNextDelivery: () => getBackend().skipNextDelivery(),
};

/** Same central 401 behaviour as the real API client. */
async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (hasStatus(error, 401) && getAuthToken()) useAuthStore.getState().expireSession();
    throw error;
  }
}

export function createMockAdapter(): MatchService {
  const mock = getBackend();

  const service: MatchService = {
    mode: "mock",
    transport: "Development simulator (in-browser)",

    health: async () => ({ status: "ok" }),

    signup: async (input) => parseAuth(await mock.signup(input)),
    login: async (input) => parseAuth(await mock.login(input)),

    listMatches: async () => parseMatches(await mock.matches()),
    async getMatch(matchId) {
      const match = (await service.listMatches()).find((m) => m.id === matchId);
      if (!match) {
        throw new ApiError({ kind: "http", status: 404, message: "Match not found." });
      }
      return match;
    },
    getBalls: async (_matchId, since) => parseBalls(await mock.ballsSince(since), "history"),
    openSocket: (_matchId, since) => mock.openSocket(since),

    getPredictionState: async () => parsePredictionState(await mock.predictionState(getAuthToken())),
    submitPrediction: (_matchId, input) =>
      guarded(async () => parsePredictionResponse(await mock.predict(getAuthToken(), input), input)),

    getLeaderboard: async () => parseLeaderboard(await mock.leaderboard(getAuthToken())),

    getChatHistory: async () => ({ supported: true, messages: parseChatHistory(await mock.chatHistory()) }),
    postChat: (_matchId, text) => guarded(async () => parseChatPostResponse(await mock.postChat(getAuthToken(), text))),

    ask: async (_matchId, question) => parseAsk(await mock.ask(question)),

    simulate: () => guarded(() => mock.simulate(getAuthToken())),
  };
  return service;
}
