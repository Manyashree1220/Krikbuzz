import { Link } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { useRef, useState } from "react";

import { StatePanel } from "@/components/feedback/StatePanel";
import { MobileBottomNav, type MatchTab } from "@/components/layout/MobileBottomNav";
import { TopNav } from "@/components/layout/TopNav";
import { AskTheMatch } from "@/features/ask/AskTheMatch";
import { StandChat } from "@/features/chat/StandChat";
import { CommentaryTimeline } from "@/features/commentary/CommentaryTimeline";
import { Leaderboard } from "@/features/leaderboard/Leaderboard";
import { CallTheOver } from "@/features/predictions/CallTheOver";
import { PredictionPreview } from "@/features/predictions/PredictionPreview";
import { CompactScore } from "@/features/scoreboard/CompactScore";
import { ConnectionBanner } from "@/features/scoreboard/ConnectionStatus";
import { Scoreboard } from "@/features/scoreboard/Scoreboard";
import { useScrolledPast } from "@/hooks/use-offscreen";
import { cn } from "@/lib/utils";
import { useMatchStore } from "@/stores/match.store";

import { MatchRealtimeProvider, useRealtimeControls } from "./MatchRealtimeProvider";

type DesktopRightTab = "chat" | "ask" | "leaderboard";

function MatchBody({
  matchId,
  activeTab,
  onTabChange,
}: {
  matchId: string;
  activeTab: MatchTab;
  onTabChange: (tab: MatchTab) => void;
}) {
  const controls = useRealtimeControls();
  const load = useMatchStore((s) => s.load);
  const scoreboardRef = useRef<HTMLDivElement>(null);
  const scrolledPast = useScrolledPast(scoreboardRef);
  const [desktopSideTab, setDesktopSideTab] = useState<DesktopRightTab>("chat");

  const effectiveDesktopTab: DesktopRightTab =
    activeTab === "leaderboard"
      ? "leaderboard"
      : activeTab === "ask"
        ? "ask"
        : activeTab === "chat"
          ? "chat"
          : desktopSideTab;

  const selectDesktopSide = (tab: DesktopRightTab) => {
    setDesktopSideTab(tab);
    onTabChange(tab);
  };

  if (load.phase === "not_found") {
    return (
      <div className="min-h-dvh bg-background">
        <TopNav />
        <main className="mx-auto max-w-[680px] px-4 py-12">
          <StatePanel
            title="Match not found"
            action={
              <Link
                to="/matches"
                className="focus-ring inline-flex min-h-[44px] items-center rounded-md bg-pavilion px-5 text-[13px] font-bold text-lime"
              >
                Browse matches
              </Link>
            }
          >
            We couldn't find match &ldquo;{matchId}&rdquo; on the match server.
          </StatePanel>
        </main>
      </div>
    );
  }

  if (load.phase === "error") {
    return (
      <div className="min-h-dvh bg-background">
        <TopNav />
        <main className="mx-auto max-w-[680px] px-4 py-12">
          <StatePanel
            tone="error"
            title="Can't reach the match server"
            action={
              <button
                type="button"
                onClick={controls.retry}
                className="focus-ring inline-flex min-h-[44px] items-center gap-2 rounded-md border border-control bg-card px-5 text-[13px] font-bold text-foreground hover:bg-muted"
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                Try again
              </button>
            }
          >
            {load.message}
          </StatePanel>
        </main>
      </div>
    );
  }

  const isMobileLive = activeTab === "live";

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <TopNav />

      {/* Compact sticky score strip: floating on scroll (Live / desktop), inline on mobile secondary tabs */}
      {isMobileLive ? (
        <CompactScore variant="floating" visible={scrolledPast} />
      ) : (
        <>
          <CompactScore variant="inline" className="lg:hidden" />
          <CompactScore variant="floating" visible={scrolledPast} className="hidden lg:block" />
        </>
      )}

      {/* Main immersive Pavilion Green scoreboard */}
      <div ref={scoreboardRef} className={cn(!isMobileLive && "hidden lg:block")}>
        <Scoreboard />
      </div>

      {/* Honest connection status line */}
      <ConnectionBanner />

      {/* Mobile prediction preview banner (only on Live tab) */}
      {isMobileLive ? <PredictionPreview onOpenPredict={() => onTabChange("predict")} /> : null}

      {/* Match workspace */}
      <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 pb-[calc(var(--bottom-nav-h)+var(--safe-bottom)+24px)] pt-5 lg:px-8 lg:pb-12 lg:pt-7">
        {/* Desktop 65 / 35 editorial layout — always mounted to keep realtime & drafts alive */}
        <div className="hidden gap-10 lg:grid lg:grid-cols-[minmax(0,65%)_minmax(0,35%)] lg:items-start">
          {/* LEFT: Ball-by-ball commentary */}
          <div className="min-w-0">
            <CommentaryTimeline />
          </div>

          {/* RIGHT: Call the Over + Leaderboard preview + Chat / Ask / Leaderboard tabs */}
          <aside
            aria-label="Match participation"
            className="min-w-0 space-y-8 border-l border-border pl-8"
          >
            <CallTheOver
              matchId={matchId}
              onViewLeaderboard={() => selectDesktopSide("leaderboard")}
            />

            <div className="border-t border-border pt-6">
              <div
                role="tablist"
                aria-label="Interactive panels"
                className="mb-4 grid grid-cols-3 border-b border-border"
              >
                {(
                  [
                    { id: "chat", label: "The Stands" },
                    { id: "ask", label: "Ask" },
                    { id: "leaderboard", label: "Standings" },
                  ] as const
                ).map(({ id, label }) => {
                  const active = effectiveDesktopTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => selectDesktopSide(id)}
                      className={cn(
                        "focus-ring -mb-px min-h-[44px] border-b-2 text-[13px] font-bold transition-colors",
                        active
                          ? "border-primary text-pavilion"
                          : "border-transparent text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {effectiveDesktopTab === "chat" ? (
                <StandChat matchId={matchId} />
              ) : effectiveDesktopTab === "ask" ? (
                <AskTheMatch matchId={matchId} />
              ) : (
                <Leaderboard matchId={matchId} />
              )}
            </div>

            {effectiveDesktopTab !== "leaderboard" ? (
              <div className="border-t border-border pt-6">
                <Leaderboard matchId={matchId} compact />
              </div>
            ) : null}
          </aside>
        </div>

        {/* Mobile single-column tabbed experience */}
        <div className="lg:hidden">
          {activeTab === "live" ? <CommentaryTimeline /> : null}

          {activeTab === "predict" || activeTab === "leaderboard" ? (
            <div className="space-y-6">
              <div
                role="tablist"
                aria-label="Predict and standings"
                className="grid grid-cols-2 border-b border-border"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "predict"}
                  onClick={() => onTabChange("predict")}
                  className={cn(
                    "focus-ring -mb-px min-h-[44px] border-b-2 text-[13px] font-bold",
                    activeTab === "predict"
                      ? "border-primary text-pavilion"
                      : "border-transparent text-muted-foreground",
                  )}
                >
                  Call the Over
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "leaderboard"}
                  onClick={() => onTabChange("leaderboard")}
                  className={cn(
                    "focus-ring -mb-px min-h-[44px] border-b-2 text-[13px] font-bold",
                    activeTab === "leaderboard"
                      ? "border-primary text-pavilion"
                      : "border-transparent text-muted-foreground",
                  )}
                >
                  Leaderboard
                </button>
              </div>

              {activeTab === "predict" ? (
                <CallTheOver
                  matchId={matchId}
                  onViewLeaderboard={() => onTabChange("leaderboard")}
                />
              ) : (
                <Leaderboard matchId={matchId} />
              )}
            </div>
          ) : null}

          {activeTab === "chat" ? (
            <StandChat
              matchId={matchId}
              heightClass="h-[calc(100dvh-360px)] min-h-[180px] max-h-[520px]"
            />
          ) : null}

          {activeTab === "ask" ? <AskTheMatch matchId={matchId} /> : null}
        </div>
      </main>

      <MobileBottomNav activeTab={activeTab} onSelect={(tab) => onTabChange(tab)} />
    </div>
  );
}

/**
 * Full live match centre.
 * Mounts MatchRealtimeProvider above the tabs so switching between Live, Predict,
 * Leaderboard, Chat and Ask never opens an additional WebSocket connection.
 */
export function MatchCentrePage({
  matchId,
  activeTab,
  onTabChange,
}: {
  matchId: string;
  activeTab: MatchTab;
  onTabChange: (tab: MatchTab) => void;
}) {
  return (
    <MatchRealtimeProvider matchId={matchId}>
      <MatchBody matchId={matchId} activeTab={activeTab} onTabChange={onTabChange} />
    </MatchRealtimeProvider>
  );
}
