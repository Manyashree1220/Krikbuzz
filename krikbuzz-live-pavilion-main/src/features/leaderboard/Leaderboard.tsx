import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Trophy } from "lucide-react";

import { SkeletonLine, StatePanel } from "@/components/feedback/StatePanel";
import type { LeaderboardEntry, PredictionOutcome } from "@/contracts/api.types";
import { queryKeys } from "@/features/matches/MatchRealtimeProvider";
import { describeError } from "@/lib/errors";
import { initials, ordinal } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { loadService } from "@/services";
import { useAuthStore } from "@/stores/auth.store";

function OutcomeMark({ outcome }: { outcome: PredictionOutcome }) {
  const label =
    outcome === "correct" ? "Exact (+10)" : outcome === "adjacent" ? "Close (+3)" : "Miss (0)";
  const text = outcome === "correct" ? "✓" : outcome === "adjacent" ? "~" : "×";
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-5 items-center justify-center rounded-sm text-[11px] font-bold leading-none",
        outcome === "correct" && "bg-four-soft text-primary",
        outcome === "adjacent" && "bg-info-soft text-info",
        outcome === "incorrect" && "bg-muted text-muted-foreground",
      )}
    >
      {text}
    </span>
  );
}

function Podium({ entries }: { entries: [LeaderboardEntry, LeaderboardEntry, LeaderboardEntry] }) {
  const order: [LeaderboardEntry, LeaderboardEntry, LeaderboardEntry] = [
    entries[1],
    entries[0],
    entries[2],
  ];
  return (
    <div
      className="grid grid-cols-3 items-end gap-2 border-b border-border pb-4 pt-2"
      aria-label="Top three fans"
    >
      {order.map((entry) => {
        const isFirst = entry.rank === 1;
        return (
          <div
            key={entry.userId}
            className={cn(
              "flex flex-col items-center rounded-md border px-2 py-3 text-center",
              isFirst
                ? "border-pavilion bg-pavilion text-pavilion-foreground"
                : "border-border bg-card text-foreground",
            )}
          >
            <span
              className={cn(
                "tnum text-[11px] font-bold uppercase tracking-wider",
                isFirst ? "text-lime" : "text-muted-foreground",
              )}
            >
              {ordinal(entry.rank)}
            </span>
            <span
              aria-hidden="true"
              className={cn(
                "mt-2 inline-flex size-8 items-center justify-center rounded-full text-xs font-bold",
                isFirst ? "bg-pavilion-raised text-lime" : "bg-muted text-pavilion",
              )}
            >
              {initials(entry.name)}
            </span>
            <p className="mt-1.5 w-full truncate text-[12px] font-bold">{entry.name}</p>
            <p
              className={cn(
                "tnum font-display text-[22px] font-bold leading-tight",
                isFirst ? "text-lime" : "text-primary",
              )}
            >
              {entry.points}
              <span
                className={cn(
                  "ml-0.5 text-[11px] font-sans font-semibold",
                  isFirst ? "text-pavilion-muted" : "text-muted-foreground",
                )}
              >
                pts
              </span>
            </p>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Competitive fan leaderboard backed strictly by real server entries.
 * Never fabricates users to fill empty slots or podiums.
 */
export function Leaderboard({
  matchId,
  compact = false,
  className,
}: {
  matchId: string;
  compact?: boolean;
  className?: string;
}) {
  const user = useAuthStore((s) => s.user);

  const query = useQuery({
    queryKey: queryKeys.leaderboard(matchId),
    queryFn: async ({ signal }) => {
      const service = await loadService();
      return service.getLeaderboard(matchId, signal);
    },
    staleTime: 15_000,
  });

  if (query.isLoading) {
    return (
      <section aria-labelledby="leaderboard-heading" className={className}>
        <h2
          id="leaderboard-heading"
          className="font-display text-[20px] font-bold uppercase tracking-tight text-pavilion"
        >
          Leaderboard
        </h2>
        <div aria-busy="true" className="mt-3 space-y-2.5">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center justify-between gap-3 py-1">
              <SkeletonLine className="h-4 w-36" />
              <SkeletonLine className="h-4 w-12" />
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (query.isError) {
    return (
      <section aria-labelledby="leaderboard-heading" className={className}>
        <h2
          id="leaderboard-heading"
          className="font-display text-[20px] font-bold uppercase tracking-tight text-pavilion"
        >
          Leaderboard
        </h2>
        <StatePanel
          tone="error"
          title="Couldn't load leaderboard"
          action={
            <button
              type="button"
              onClick={() => void query.refetch()}
              className="focus-ring inline-flex min-h-[40px] items-center gap-1.5 rounded-md border border-control bg-card px-4 text-[13px] font-bold text-foreground hover:bg-muted"
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              Retry
            </button>
          }
        >
          {describeError(query.error)}
        </StatePanel>
      </section>
    );
  }

  const data = query.data;
  const entries = data?.entries ?? [];
  const visible = compact ? entries.slice(0, 5) : entries;
  const showPodium = !compact && entries.length >= 3 && entries[0] && entries[1] && entries[2];

  return (
    <section aria-labelledby="leaderboard-heading" className={cn("space-y-3", className)}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Trophy className="size-4 text-primary" aria-hidden="true" />
          <h2
            id="leaderboard-heading"
            className="font-display text-[20px] font-bold uppercase tracking-tight text-pavilion"
          >
            Leaderboard
          </h2>
        </div>
        {user && data?.me ? (
          <span className="tnum text-xs font-bold text-primary">
            You: #{data.me.rank} · {data.me.points} pts
          </span>
        ) : null}
      </div>

      {entries.length === 0 ? (
        <StatePanel title="No rankings yet" className="border-t border-border py-5">
          Make your first prediction to join the leaderboard.
        </StatePanel>
      ) : (
        <>
          {showPodium ? <Podium entries={[entries[0]!, entries[1]!, entries[2]!]} /> : null}

          <div className="overflow-x-auto border-y border-border bg-card">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="border-b border-border bg-muted/60 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th scope="col" className="w-11 py-2 pl-3 pr-1">
                    #
                  </th>
                  <th scope="col" className="py-2 pr-2">
                    Fan
                  </th>
                  {!compact ? (
                    <th scope="col" className="hidden py-2 pr-2 sm:table-cell">
                      Recent
                    </th>
                  ) : null}
                  {!compact ? (
                    <th scope="col" className="py-2 pr-2 text-right">
                      Exact / Total
                    </th>
                  ) : null}
                  <th scope="col" className="py-2 pl-2 pr-3 text-right">
                    Pts
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visible.map((entry) => {
                  const isMe = user !== null && entry.userId === user.id;
                  return (
                    <tr key={entry.userId} className={cn(isMe && "bg-four-soft/50 font-semibold")}>
                      <td className="tnum py-2.5 pl-3 pr-1 font-bold text-muted-foreground">
                        {entry.rank}
                      </td>
                      <td className="max-w-[160px] py-2.5 pr-2">
                        <div className="flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            className={cn(
                              "hidden size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-bold sm:inline-flex",
                              isMe ? "bg-pavilion text-lime" : "bg-muted text-pavilion",
                            )}
                          >
                            {initials(entry.name)}
                          </span>
                          <span className="truncate font-semibold text-foreground">
                            {entry.name}
                            {isMe ? (
                              <span className="ml-1.5 text-[11px] font-bold text-primary">
                                (You)
                              </span>
                            ) : null}
                          </span>
                        </div>
                      </td>
                      {!compact ? (
                        <td className="hidden py-2.5 pr-2 sm:table-cell">
                          {entry.recent && entry.recent.length > 0 ? (
                            <div className="flex items-center gap-1">
                              {entry.recent.slice(-5).map((outcome, i) => (
                                <OutcomeMark key={i} outcome={outcome} />
                              ))}
                            </div>
                          ) : (
                            <span className="text-muted-foreground">–</span>
                          )}
                        </td>
                      ) : null}
                      {!compact ? (
                        <td className="tnum py-2.5 pr-2 text-right text-muted-foreground">
                          {entry.correct !== null
                            ? entry.totalPredictions !== null &&
                              entry.totalPredictions !== undefined
                              ? `${entry.correct}/${entry.totalPredictions}`
                              : entry.correct
                            : "–"}
                        </td>
                      ) : null}
                      <td className="tnum py-2.5 pl-2 pr-3 text-right font-display text-[18px] font-bold leading-none text-pavilion">
                        {entry.points}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
