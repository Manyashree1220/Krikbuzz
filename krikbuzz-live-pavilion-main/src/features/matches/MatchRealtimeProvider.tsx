import { useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";

import { describeError } from "@/lib/errors";
import { loadService } from "@/services";
import { RealtimeManager, type InvalidationTopic } from "@/services/realtime/realtime-manager";
import { createStoreSink } from "@/services/realtime/store-sink";
import { useConnectionStore } from "@/stores/connection.store";
import { useMatchStore } from "@/stores/match.store";

export const queryKeys = {
  matches: ["matches"] as const,
  aiStatus: ["ai-status"] as const,
  predictionState: (matchId: string) => ["prediction-state", matchId] as const,
  leaderboard: (matchId: string) => ["leaderboard", matchId] as const,
  chatHistory: (matchId: string) => ["chat-history", matchId] as const,
};

const TOPIC_KEYS: Record<InvalidationTopic, (matchId: string) => readonly unknown[]> = {
  predictions: queryKeys.predictionState,
  leaderboard: queryKeys.leaderboard,
  chat: queryKeys.chatHistory,
};

interface RealtimeControls {
  loadEarlier: () => Promise<void>;
  retry: () => void;
}

const RealtimeContext = createContext<RealtimeControls | null>(null);

/**
 * Owns the single realtime connection for the active match. Mounted once by the match
 * route, above the tabs, so switching tabs never opens another socket.
 */
export function MatchRealtimeProvider({
  matchId,
  children,
}: {
  matchId: string;
  children: ReactNode;
}) {
  const queryClient = useQueryClient();
  const managerRef = useRef<RealtimeManager | null>(null);

  useEffect(() => {
    let cancelled = false;
    let manager: RealtimeManager | null = null;
    useMatchStore.getState().reset(matchId);
    useConnectionStore.getState().reset(null);

    loadService()
      .then((service) => {
        if (cancelled) return;
        const sink = createStoreSink((id, topic) => {
          void queryClient.invalidateQueries({ queryKey: TOPIC_KEYS[topic](id) });
        });
        manager = new RealtimeManager(service, sink);
        managerRef.current = manager;
        manager.start(matchId);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        useMatchStore.getState().setLoad({ phase: "error", message: describeError(error) });
        useConnectionStore.getState().patch({ status: "unavailable" });
      });

    return () => {
      cancelled = true;
      manager?.stop();
      managerRef.current = null;
    };
  }, [matchId, queryClient]);

  const controls = useMemo<RealtimeControls>(
    () => ({
      loadEarlier: () => managerRef.current?.loadEarlier() ?? Promise.resolve(),
      retry: () => managerRef.current?.retry(),
    }),
    [],
  );

  return <RealtimeContext.Provider value={controls}>{children}</RealtimeContext.Provider>;
}

export function useRealtimeControls(): RealtimeControls {
  const controls = useContext(RealtimeContext);
  if (!controls) throw new Error("useRealtimeControls must be used inside MatchRealtimeProvider");
  return controls;
}
