import { useShallow } from "zustand/react/shallow";

import type { Match, ScoreSnapshot } from "@/contracts/api.types";
import {
  ballNotation,
  deliveryKind,
  deliveryLabel,
  formatOvers,
  formatRunRate,
  runRate,
} from "@/lib/cricket";
import { pluralize } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { useMatchStore } from "@/stores/match.store";

import { ConnectionStatus } from "./ConnectionStatus";
import { DeliveryChip } from "./DeliveryChip";

export function battingTeams(match: Match | null, score: ScoreSnapshot | null) {
  const teams = match?.teams ?? [];
  const batting = score?.battingTeamId
    ? teams.find((team) => team.id === score.battingTeamId)
    : undefined;
  const bowling = batting ? teams.find((team) => team.id !== batting.id) : undefined;
  return { batting: batting ?? null, bowling: bowling ?? null };
}

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs text-pavilion-muted">{label}</dt>
      <dd className="tnum truncate text-[15px] font-bold text-pavilion-foreground">{value}</dd>
    </div>
  );
}

function RecentChip({ seq, pulse }: { seq: number; pulse: boolean }) {
  const ball = useMatchStore((s) => s.balls[seq]);
  if (!ball) return null;
  return (
    <>
      <DeliveryChip ball={ball} tone="dark" size="sm" pulse={pulse} className="sm:hidden" />
      <DeliveryChip
        ball={ball}
        tone="dark"
        size="md"
        pulse={pulse}
        className="hidden sm:inline-flex"
      />
    </>
  );
}

/** Latest delivery and the run of recent deliveries — the Delivery Pulse. */
function DeliveryPulse() {
  const recent = useMatchStore(
    useShallow((s) => {
      const innings = s.score?.innings;
      const cycle = s.score?.cycle;
      return s.seqs.slice(-8).filter((seq) => {
        const ball = s.balls[seq];
        return (
          ball !== undefined &&
          (innings === undefined ||
            (ball.innings === innings && (ball.cycle === cycle || ball.cycle === 0)))
        );
      });
    }),
  );
  const latestSeq = recent[recent.length - 1];
  const latest = useMatchStore((s) => (latestSeq === undefined ? undefined : s.balls[latestSeq]));
  const pulseSeq = useMatchStore((s) => s.pulseSeq);

  if (!latest) {
    return (
      <div className="border-t border-pavilion-line pt-3 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
        <p className="eyebrow text-pavilion-muted">Latest delivery</p>
        <p className="mt-2 text-[15px] text-pavilion-muted">Waiting for the first delivery.</p>
      </div>
    );
  }

  const kind = deliveryKind(latest);
  const pulsing = pulseSeq === latest.seq;
  return (
    <div className="min-w-0 border-t border-pavilion-line pt-3 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
      <p className="eyebrow text-pavilion-muted">
        Latest delivery <span className="tnum">· {ballNotation(latest)}</span>
      </p>
      {/* Keyed by sequence so each new delivery replaces the last without animating between them. */}
      <div
        key={latest.seq}
        className={cn("mt-1.5 flex items-center gap-3", pulsing && "animate-pulse-dot")}
      >
        <p
          className={cn(
            "font-display text-[32px] font-bold uppercase leading-none lg:text-[36px]",
            kind === "four" || kind === "six" ? "text-lime" : "text-pavilion-foreground",
            kind === "wicket" && "rounded-sm bg-wicket px-2 py-0.5 text-destructive-foreground",
          )}
        >
          {deliveryLabel(latest)}
        </p>
      </div>
      {latest.bowler && latest.batter ? (
        <p className="mt-1 truncate text-[13px] text-pavilion-muted">
          {latest.bowler} to {latest.batter}
        </p>
      ) : null}
      <div
        className="mt-3 flex min-w-0 flex-wrap items-center gap-1.5"
        aria-label="Recent deliveries, oldest first"
      >
        <span className="mr-1 shrink-0 text-xs text-pavilion-muted">Recent</span>
        {recent.map((seq) => (
          <RecentChip key={seq} seq={seq} pulse={pulseSeq === seq} />
        ))}
      </div>
    </div>
  );
}

function StatusMeta({ match }: { match: Match }) {
  const statusLabel =
    match.status === "live"
      ? "Live"
      : match.status === "upcoming"
        ? "Upcoming"
        : match.status === "completed"
          ? "Completed"
          : null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold">
      {statusLabel ? (
        <span className="inline-flex items-center gap-1.5 uppercase tracking-[0.08em] text-lime">
          {match.status === "live" ? (
            <span aria-hidden="true" className="size-2 rounded-full bg-lime" />
          ) : null}
          {statusLabel}
        </span>
      ) : null}
      {match.isDemo ? (
        <span className="rounded-sm border border-pavilion-muted/60 px-1.5 py-0.5 text-pavilion-foreground">
          Demo · live simulation
        </span>
      ) : null}
      {match.format || match.venue ? (
        <span className="hidden font-medium text-pavilion-muted sm:inline">
          {[match.format, match.venue].filter(Boolean).join(" · ")}
        </span>
      ) : null}
    </div>
  );
}

export function ScoreboardSkeleton() {
  return (
    <section aria-label="Loading scoreboard" aria-busy="true" className="bg-pavilion">
      <div className="mx-auto max-w-[1320px] px-4 pb-5 pt-3 lg:px-8 lg:pb-7 lg:pt-4">
        <div className="h-5 w-40 animate-pulse rounded-sm bg-pavilion-raised" />
        <div className="mt-4 h-4 w-48 animate-pulse rounded-sm bg-pavilion-raised" />
        <div className="mt-2 h-[52px] w-44 animate-pulse rounded-sm bg-pavilion-raised lg:h-[76px] lg:w-64" />
        <div className="mt-4 h-[88px] animate-pulse rounded-sm bg-pavilion-raised lg:hidden" />
      </div>
    </section>
  );
}

export function Scoreboard() {
  const match = useMatchStore((s) => s.match);
  const score = useMatchStore((s) => s.score);
  const pulseSeq = useMatchStore((s) => s.pulseSeq);
  const latestBall = useMatchStore((s) => {
    const seq = s.seqs[s.seqs.length - 1];
    return seq !== undefined ? s.balls[seq] : undefined;
  });

  if (!match) return <ScoreboardSkeleton />;

  const { batting, bowling } = battingTeams(match, score);
  const onStrike = score?.batter ?? (latestBall?.innings === score?.innings ? latestBall?.batter : null) ?? null;
  const currentBowler = score?.bowler ?? (latestBall?.innings === score?.innings ? latestBall?.bowler : null) ?? null;
  const rate = score ? runRate(score.runs, score.legalBalls) : null;
  const totalBalls = match.oversPerInnings ? match.oversPerInnings * 6 : null;
  const needed = score?.target ? score.target - score.runs : null;
  const ballsLeft = score && totalBalls ? totalBalls - score.legalBalls : null;

  return (
    <section aria-label="Live scoreboard" className="bg-pavilion text-pavilion-foreground">
      <div className="mx-auto max-w-[1320px] px-4 pb-5 pt-3 lg:px-8 lg:pb-7 lg:pt-4">
        <div className="flex items-center justify-between gap-3">
          <StatusMeta match={match} />
          <ConnectionStatus />
        </div>

        <h1 className="sr-only">{match.title} — live score</h1>

        <div className="mt-3 grid gap-4 lg:mt-4 lg:grid-cols-[auto_minmax(0,1fr)_minmax(0,400px)] lg:items-center lg:gap-10">
          {/* Score */}
          <div className="min-w-0">
            <p className="truncate text-[15px] font-bold">
              {batting
                ? batting.name
                : match.teams.map((team) => team.shortName).join(" v ") || match.title}
              {score ? (
                <span className="font-medium text-pavilion-muted"> · Innings {score.innings}</span>
              ) : null}
            </p>
            {score ? (
              <div className="mt-1 flex items-baseline gap-3">
                <p
                  key={pulseSeq === score.seq ? score.seq : "static"}
                  className={cn(
                    "tnum font-display text-[52px] font-bold leading-[0.95] lg:text-[76px]",
                    pulseSeq === score.seq && "animate-score",
                  )}
                  aria-label={`${score.runs} for ${score.wickets}`}
                >
                  {score.runs}
                  <span className="text-pavilion-muted">/</span>
                  {score.wickets}
                </p>
                <p className="tnum font-display text-[24px] font-semibold leading-none text-pavilion-muted lg:text-[30px]">
                  <span className="sr-only">after </span>
                  {formatOvers(score.legalBalls)}
                  <span className="ml-1 text-[16px] lg:text-[18px]">ov</span>
                </p>
              </div>
            ) : (
              <p className="mt-2 font-display text-[30px] font-bold leading-none">
                Waiting for the first delivery
              </p>
            )}
            {bowling ? (
              <p className="mt-1 text-[13px] text-pavilion-muted">v {bowling.name}</p>
            ) : null}
          </div>

          {/* Supporting facts: only what the backend actually supplied. */}
          {score ? (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 border-t border-pavilion-line pt-3 sm:grid-cols-4 lg:grid-cols-2 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0 xl:grid-cols-2">
              <Stat label="Run rate" value={formatRunRate(rate)} />
              {score.target ? (
                <Stat label="Target" value={String(score.target)} />
              ) : match.oversPerInnings ? (
                <Stat label="Overs" value={`${match.oversPerInnings} per side`} />
              ) : null}
              {onStrike ? <Stat label="On strike" value={onStrike} /> : null}
              {currentBowler ? <Stat label="Bowling" value={currentBowler} /> : null}
              {needed !== null && needed > 0 && ballsLeft !== null && ballsLeft > 0 ? (
                <p className="col-span-2 text-[13px] font-bold text-lime sm:col-span-4 lg:col-span-2">
                  Need {pluralize(needed, "run")} from {pluralize(ballsLeft, "ball")}
                </p>
              ) : null}
            </dl>
          ) : (
            <div className="hidden lg:block" />
          )}

          <DeliveryPulse />
        </div>
      </div>
    </section>
  );
}
