import { create } from "zustand";

import type { Bucket, Prediction } from "@/contracts/api.types";

/**
 * Server-confirmed predictions seen during this session (POST confirmations and
 * `prediction_result` events). Used when the backend offers no "my predictions" read, and
 * to show a result the moment it is pushed. Also keeps the user's selected bucket so
 * tab switching does not lose an in-progress choice. Cleared on logout.
 */
interface PredictionsState {
  byKey: Record<string, Prediction>;
  selectedByMatch: Record<string, Bucket | null>;
  remember: (matchId: string, userId: string, prediction: Prediction) => void;
  setSelected: (matchId: string, bucket: Bucket | null) => void;
  clear: () => void;
}

export const predictionKey = (
  matchId: string,
  userId: string,
  p: Pick<Prediction, "cycle" | "innings" | "over">,
) => `${matchId}|${userId}|${p.cycle}|${p.innings}|${p.over}`;

export const usePredictionsStore = create<PredictionsState>((set) => ({
  byKey: {},
  selectedByMatch: {},
  remember: (matchId, userId, prediction) =>
    set((state) => {
      const key = predictionKey(matchId, userId, prediction);
      const existing = state.byKey[key];
      // A scored record is final; a later "confirmed" echo must not undo it.
      if (existing?.status === "scored" && prediction.status !== "scored") return state;
      return { byKey: { ...state.byKey, [key]: prediction } };
    }),
  setSelected: (matchId, bucket) =>
    set((state) => ({
      selectedByMatch: { ...state.selectedByMatch, [matchId]: bucket },
    })),
  clear: () => set({ byKey: {}, selectedByMatch: {} }),
}));
