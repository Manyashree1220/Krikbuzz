import { useAuthStore } from "@/stores/auth.store";
import { useChatStore } from "@/stores/chat.store";
import { useConnectionStore } from "@/stores/connection.store";
import { useMatchStore } from "@/stores/match.store";
import { predictionKey, usePredictionsStore } from "@/stores/predictions.store";

import type { InvalidationTopic, RealtimeSink } from "./realtime-manager";

/** Connects the realtime manager to the Zustand stores. `invalidate` is supplied by the React layer. */
export function createStoreSink(invalidate: (matchId: string, topic: InvalidationTopic) => void): RealtimeSink {
  let activeMatchId = "";
  return {
    reset(matchId, transport) {
      activeMatchId = matchId;
      useMatchStore.getState().reset(matchId);
      useConnectionStore.getState().reset(transport);
      useChatStore.getState().reset();
    },
    setMatch: (match) => useMatchStore.getState().setMatch(match),
    setMatchFailure(failure) {
      const store = useMatchStore.getState();
      // Keep showing a match that already loaded; the connection status carries the problem.
      if (store.match) return;
      store.setLoad(failure.kind === "not_found" ? { phase: "not_found" } : { phase: "error", message: failure.message });
    },
    applyBalls: (balls, options) => useMatchStore.getState().applyBalls(balls, options),
    applyCommentary: (seq, text, status) => useMatchStore.getState().applyCommentary(seq, text, status),
    setConnection: (patch) => useConnectionStore.getState().patch(patch),
    addChat: (message) => useChatStore.getState().add([message]),
    addInningsSummary: (summary) => useMatchStore.getState().addInningsSummary(summary),
    predictionResult(userId, prediction) {
      const me = useAuthStore.getState().user;
      // Results are per fan. Without a user id on the event it is only trusted as "mine"
      // if this fan actually holds a confirmed call for that over.
      if (!me) return;
      if (userId !== null && userId !== me.id) return;
      const store = usePredictionsStore.getState();
      if (userId === null && !(predictionKey(activeMatchId, me.id, prediction) in store.byKey)) return;
      usePredictionsStore.getState().remember(activeMatchId, me.id, prediction);
    },
    invalidate: (topic) => invalidate(activeMatchId, topic),
    setEarlier: (patch) => useMatchStore.getState().setEarlier(patch),
    oldestSeq: () => useMatchStore.getState().seqs[0] ?? null,
  };
}
