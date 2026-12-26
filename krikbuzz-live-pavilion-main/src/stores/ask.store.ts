import { create } from "zustand";

import type { AskAnswer } from "@/contracts/api.types";

export interface AskTurn {
  id: string;
  question: string;
  result: AskAnswer | null;
  error: string | null;
}

const MAX_TURNS = 20;

/**
 * Session-local conversation history for Ask the Match, keyed by matchId so
 * switching between tabs preserves the user's Q&A without implying server memory.
 */
interface AskState {
  turnsByMatch: Record<string, AskTurn[]>;
  appendTurn: (matchId: string, turn: AskTurn) => void;
}

export const useAskStore = create<AskState>((set) => ({
  turnsByMatch: {},
  appendTurn: (matchId, turn) =>
    set((state) => {
      const existing = state.turnsByMatch[matchId] ?? [];
      const next = [...existing, turn].slice(-MAX_TURNS);
      return { turnsByMatch: { ...state.turnsByMatch, [matchId]: next } };
    }),
}));
