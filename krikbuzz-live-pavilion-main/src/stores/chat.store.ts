import { create } from "zustand";

import type { ChatMessage } from "@/contracts/api.types";

const MAX_MESSAGES = 300;

interface ChatState {
  messages: Record<string, ChatMessage>;
  /** Message ids, oldest first. */
  ids: string[];
  /** Unsent composer draft, preserved across tab switches and auth prompts. */
  draft: string;
  setDraft: (draft: string) => void;
  add: (incoming: readonly ChatMessage[]) => void;
  reset: () => void;
}

function byTime(a: ChatMessage, b: ChatMessage): number {
  if (a.timestamp && b.timestamp)
    return a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0;
  return 0;
}

/** Accepted chat messages only, deduplicated by the server's message id. */
export const useChatStore = create<ChatState>((set) => ({
  messages: {},
  ids: [],
  draft: "",
  setDraft: (draft) => set({ draft }),
  add: (incoming) =>
    set((state) => {
      const fresh = incoming.filter((message) => !(message.id in state.messages));
      if (fresh.length === 0) return state;
      const messages = { ...state.messages };
      for (const message of fresh) messages[message.id] = message;
      // Live events arrive in order; history merges are sorted by server timestamp.
      const needsSort = fresh.length > 1 || state.ids.length === 0;
      let ids = [...state.ids, ...fresh.map((m) => m.id)];
      if (needsSort) {
        ids = ids
          .map((id) => messages[id])
          .filter((m): m is ChatMessage => m !== undefined)
          .sort(byTime)
          .map((m) => m.id);
      }
      if (ids.length > MAX_MESSAGES) {
        for (const id of ids.slice(0, ids.length - MAX_MESSAGES)) delete messages[id];
        ids = ids.slice(ids.length - MAX_MESSAGES);
      }
      return { messages, ids };
    }),
  reset: () => set({ messages: {}, ids: [], draft: "" }),
}));
