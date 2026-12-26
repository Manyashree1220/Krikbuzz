import { create } from "zustand";

import type { ConnectionStatus } from "@/contracts/events.types";

export interface ConnectionState {
  status: ConnectionStatus;
  /** True while the client is recovering from a connection it previously had. */
  recovering: boolean;
  /** Highest ball sequence applied with no gaps before it. */
  lastContiguousSeq: number;
  /** Timestamp carried by the newest applied delivery, when the backend sends one. */
  lastDeliveryAt: string | null;
  /** Deliveries restored through replay or REST recovery since this match was opened. */
  recoveredTotal: number;
  /** Set when a recovery finishes; the count is the number of replay events actually applied. */
  lastRecovery: { count: number; at: number } | null;
  reconnectAttempt: number;
  transport: string | null;
}

const initial: ConnectionState = {
  status: "connecting",
  recovering: false,
  lastContiguousSeq: 0,
  lastDeliveryAt: null,
  recoveredTotal: 0,
  lastRecovery: null,
  reconnectAttempt: 0,
  transport: null,
};

interface ConnectionActions {
  patch: (patch: Partial<ConnectionState>) => void;
  reset: (transport: string | null) => void;
}

export const useConnectionStore = create<ConnectionState & ConnectionActions>((set) => ({
  ...initial,
  patch: (patch) => set(patch),
  reset: (transport) => set({ ...initial, transport }),
}));
