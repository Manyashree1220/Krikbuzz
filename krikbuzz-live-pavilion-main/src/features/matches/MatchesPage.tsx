import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, RefreshCw } from "lucide-react";

import { SkeletonLine, StatePanel } from "@/components/feedback/StatePanel";
import { TopNav } from "@/components/layout/TopNav";
import type { Match } from "@/contracts/api.types";
import { queryKeys } from "@/features/matches/MatchRealtimeProvider";
import { formatOvers, formatRunRate, runRate } from "@/lib/cricket";
import { describeError } from "@/lib/errors";
import { loadService } from "@/services";

function MatchRow({ match }: { match: Match }) {
  const snapshot = match.snapshot;
  const batting = snapshot?.battingTeamId
    ? match.teams.find((t) => t.id === snapshot.battingTeamId)
    : undefined;
  const rate = snapshot ? runRate(snapshot.runs, snapshot.legalBalls) : null;

  return (
    <Link
      to="/match/$matchId"
      params={{ matchId: match.id }}
      className="focus-ring group block rounded-lg border border-border bg-card p-5 transition-colors hover:border-control"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          {match.status === "live" ? (
            <span className="inline-flex items-center gap-1.5 uppercase tracking-[0.08em] text-primary">
              <span aria-hidden="true" className="size-2 rounded-full bg-primary" />
              Live
            </span>
          ) : (
            <span className="uppercase tracking-[0.08em] text-muted-foreground">
              {match.status}
            </span>
          )}
          {match.isDemo ? (
            <span className="rounded-sm border border-border bg-muted px-1.5 py-0.5 text-foreground">
              Demo · live simulation
            </span>
          ) : null}
          {match.format ? (
            <span className="font-medium text-muted-foreground">{match.format}</span>
          ) : null}
        </div>
        {match.venue ? <span className="text-xs text-muted-foreground">{match.venue}</span> : null}
      </div>

      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h2 className="font-display text-[26px] font-bold uppercase leading-tight text-pavilion">
            {match.title}
          </h2>
          {snapshot ? (
            <p className="tnum mt-1 flex flex-wrap items-baseline gap-2.5 text-[15px] text-foreground">
              <span className="font-bold">
                {batting?.shortName ?? `Innings ${snapshot.innings}`}
              </span>
              <span className="font-display text-[28px] font-bold leading-none text-pavilion">
                {snapshot.runs}/{snapshot.wickets}
              </span>
              <span className="text-sm font-semibold text-muted-foreground">
                ({formatOvers(snapshot.legalBalls)} ov · CRR {formatRunRate(rate)})
              </span>
            </p>
          ) : (
            <p className="mt-1 text-sm text-muted-foreground">Waiting for the first delivery.</p>
          )}
        </div>

        <span className="inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-pavilion px-4 text-[13px] font-bold text-lime transition-opacity group-hover:opacity-90">
          Open match centre
          <ArrowRight className="size-4" aria-hidden="true" />
        </span>
      </div>
    </Link>
  );
}

export function MatchesPage() {
  const query = useQuery({
    queryKey: queryKeys.matches,
    queryFn: async ({ signal }) => {
      const service = await loadService();
      return service.listMatches(signal);
    },
    staleTime: 10_000,
  });

  return (
    <div className="min-h-dvh bg-background">
      <TopNav />
      <main className="mx-auto max-w-[1320px] px-4 py-6 lg:px-8 lg:py-10">
        <header className="border-b border-border pb-4">
          <p className="eyebrow text-primary">Every ball. Every moment.</p>
          <h1 className="mt-1 font-display text-[32px] font-bold uppercase leading-none text-pavilion lg:text-[38px]">
            Matches
          </h1>
        </header>

        <div className="mt-6 space-y-4">
          {query.isLoading ? (
            <div aria-busy="true" className="space-y-4">
              {[0, 1].map((i) => (
                <div key={i} className="rounded-lg border border-border bg-card p-5 space-y-3">
                  <SkeletonLine className="h-4 w-32" />
                  <SkeletonLine className="h-7 w-72" />
                  <SkeletonLine className="h-5 w-48" />
                </div>
              ))}
            </div>
          ) : query.isError ? (
            <StatePanel
              tone="error"
              title="Couldn't load matches"
              action={
                <button
                  type="button"
                  onClick={() => void query.refetch()}
                  className="focus-ring inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-control bg-card px-4 text-[13px] font-bold text-foreground hover:bg-muted"
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  Retry
                </button>
              }
            >
              {describeError(query.error)}
            </StatePanel>
          ) : !query.data || query.data.length === 0 ? (
            <StatePanel title="No matches available right now">
              Check back shortly for live fixtures from the match server.
            </StatePanel>
          ) : (
            query.data.map((match) => <MatchRow key={match.id} match={match} />)
          )}
        </div>
      </main>
    </div>
  );
}
