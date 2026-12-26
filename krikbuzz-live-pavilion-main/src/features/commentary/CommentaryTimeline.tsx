import { useQuery } from "@tanstack/react-query";
import { ArrowUp, LoaderCircle } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

import { SkeletonLine, StatePanel } from "@/components/feedback/StatePanel";
import { queryKeys, useRealtimeControls } from "@/features/matches/MatchRealtimeProvider";
import { DeliveryChip } from "@/features/scoreboard/DeliveryChip";
import { ballNotation, deliveryKind, deliveryLabel, summarizeOver } from "@/lib/cricket";
import { formatTime, pluralize } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { loadService } from "@/services";
import { useConnectionStore } from "@/stores/connection.store";
import { inningsKey, useMatchStore } from "@/stores/match.store";

const INITIAL_VISIBLE = 42;
const PAGE_STEP = 36;

interface OverGroup {
  key: string;
  cycle: number;
  innings: number;
  over: number;
  seqs: number[];
}

interface InningsGroup {
  key: string;
  cycle: number;
  innings: number;
  overs: OverGroup[];
  summary: string | null;
}

const DeliveryRow = memo(function DeliveryRow({
  seq,
  pulse,
  commentaryPaused,
}: {
  seq: number;
  pulse: boolean;
  commentaryPaused: boolean;
}) {
  const ball = useMatchStore((s) => s.balls[seq]);
  if (!ball) return null;

  const kind = deliveryKind(ball);
  const time = formatTime(ball.timestamp);
  const flashColor =
    kind === "wicket"
      ? "var(--wicket-soft)"
      : kind === "six" || kind === "four"
        ? "var(--four-soft)"
        : kind === "wide" || kind === "no-ball"
          ? "var(--warning-soft)"
          : "var(--muted)";

  return (
    <li
      data-seq={ball.seq}
      style={pulse ? ({ ["--flash-color"]: flashColor } as React.CSSProperties) : undefined}
      className={cn(
        "grid grid-cols-[44px_34px_minmax(0,1fr)] items-start gap-x-3 border-b border-border py-3.5 last:border-b-0 sm:grid-cols-[50px_38px_minmax(0,1fr)]",
        pulse && "animate-row-flash",
      )}
    >
      <div className="pt-0.5">
        <p className="tnum font-display text-[17px] font-bold leading-none text-foreground">
          {ballNotation(ball)}
        </p>
        {time ? (
          <p className="mt-1 text-[11px] leading-none text-muted-foreground">{time}</p>
        ) : null}
      </div>

      <div className="pt-0.5">
        <DeliveryChip ball={ball} tone="light" size="md" pulse={pulse} />
      </div>

      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span
            className={cn(
              "text-[14px] font-bold",
              kind === "wicket" && "text-wicket",
              kind === "six" && "text-primary",
              kind === "four" && "text-primary",
              (kind === "wide" || kind === "no-ball") && "text-warning",
              (kind === "dot" || kind === "run") && "text-foreground",
            )}
          >
            {deliveryLabel(ball)}
          </span>
          {ball.bowler && ball.batter ? (
            <span className="truncate text-[13px] text-muted-foreground">
              {ball.bowler} to {ball.batter}
            </span>
          ) : null}
        </div>

        {ball.wicket?.playerOut ? (
          <p className="mt-0.5 text-[13px] font-semibold text-wicket">
            {ball.wicket.playerOut}
            {ball.wicket.kind ? ` (${ball.wicket.kind})` : ""}
          </p>
        ) : null}

        {ball.commentaryStatus === "ready" && ball.commentary ? (
          <p className="mt-1 animate-fade-in text-[14px] leading-[1.5] text-foreground/90">
            {ball.commentary}
          </p>
        ) : ball.commentaryStatus === "pending" ? (
          <p className="mt-1 inline-flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
            {commentaryPaused ? (
              "AI commentary paused — daily free quota reset pending"
            ) : (
              <>
                <span className="inline-flex gap-0.5" aria-hidden="true">
                  <span className="size-1 animate-pending rounded-full bg-control" />
                  <span className="size-1 animate-pending rounded-full bg-control [animation-delay:180ms]" />
                  <span className="size-1 animate-pending rounded-full bg-control [animation-delay:360ms]" />
                </span>
                Commentary pending…
              </>
            )}
          </p>
        ) : null}
      </div>
    </li>
  );
});

const OverHeader = memo(function OverHeader({
  over,
  innings,
  seqs,
}: {
  over: number;
  innings: number;
  seqs: number[];
}) {
  const balls = useMatchStore(
    useShallow((s) =>
      seqs.map((seq) => s.balls[seq]).filter((b): b is NonNullable<typeof b> => b !== undefined),
    ),
  );
  const summary = useMemo(() => summarizeOver(balls), [balls]);
  const bowler = balls[0]?.bowler ?? null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-y border-border bg-muted/70 px-3 py-2">
      <div className="flex items-center gap-2">
        <span className="font-display text-[17px] font-bold uppercase tracking-wide text-pavilion">
          Over {over}
        </span>
        <span className="text-xs font-medium text-muted-foreground">
          {summary.complete ? `Innings ${innings}` : "In progress"}
          {bowler ? ` · ${bowler}` : ""}
        </span>
      </div>
      <div className="tnum flex items-center gap-2.5 text-[12px] font-bold text-foreground">
        <span>{pluralize(summary.runs, "run")}</span>
        {summary.wickets > 0 ? (
          <span className="text-wicket">{pluralize(summary.wickets, "wkt")}</span>
        ) : null}
      </div>
    </div>
  );
});

export function CommentarySkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading commentary" className="divide-y divide-border">
      {[0, 1, 2, 3, 4].map((row) => (
        <div key={row} className="grid grid-cols-[44px_34px_minmax(0,1fr)] gap-3 py-4">
          <SkeletonLine className="h-4 w-9" />
          <SkeletonLine className="h-8 w-8 rounded-sm" />
          <div className="space-y-2">
            <SkeletonLine className="h-4 w-44" />
            <SkeletonLine className="h-3.5 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Ball-by-ball commentary grouped by innings and over, newest delivery first.
 * Preserves scroll position when reading history and surfaces a floating jump control.
 */
export function CommentaryTimeline() {
  const controls = useRealtimeControls();
  const loadPhase = useMatchStore((s) => s.load.phase);
  const connectionStatus = useConnectionStore((s) => s.status);
  const seqs = useMatchStore((s) => s.seqs);
  const balls = useMatchStore((s) => s.balls);
  const pulseSeq = useMatchStore((s) => s.pulseSeq);
  const inningsSummaries = useMatchStore((s) => s.inningsSummaries);
  const hasEarlier = useMatchStore((s) => s.hasEarlier);
  const loadingEarlier = useMatchStore((s) => s.loadingEarlier);

  const aiStatusQuery = useQuery({
    queryKey: queryKeys.aiStatus,
    queryFn: async ({ signal }) => {
      const service = await loadService();
      return service.getAiStatus ? service.getAiStatus(signal) : null;
    },
    staleTime: 60_000,
    retry: false,
  });
  const commentaryQueueStatus = aiStatusQuery.data?.commentaryQueue?.status ?? null;
  const commentaryPaused =
    commentaryQueueStatus === "delayed_quota" ||
    commentaryQueueStatus === "delayed_circuit" ||
    aiStatusQuery.data?.circuitBreaker.state === "OPEN";

  const topAnchorRef = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE);
  const [readingHistory, setReadingHistory] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [earlierError, setEarlierError] = useState<string | null>(null);
  const newestSeenRef = useRef<number>(seqs[seqs.length - 1] ?? 0);
  const seqsRef = useRef<number[]>(seqs);
  seqsRef.current = seqs;

  // Track whether the user has scrolled away from the top of the commentary feed (bound once).
  useEffect(() => {
    const onScroll = () => {
      const el = topAnchorRef.current;
      if (!el) return;
      const scrolledDown = el.getBoundingClientRect().top < -160;
      setReadingHistory(scrolledDown);
      if (!scrolledDown) {
        setUnreadCount(0);
        const current = seqsRef.current;
        newestSeenRef.current = current[current.length - 1] ?? newestSeenRef.current;
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Increment unread badge instead of forcing scroll when reading older overs.
  useEffect(() => {
    const newest = seqs[seqs.length - 1] ?? 0;
    if (newest <= newestSeenRef.current) return;
    if (readingHistory && newestSeenRef.current > 0) {
      const delta = seqs.filter((s) => s > newestSeenRef.current).length;
      setUnreadCount((prev) => prev + delta);
    } else {
      setUnreadCount(0);
    }
    newestSeenRef.current = newest;
  }, [seqs, readingHistory]);

  const jumpToNewest = () => {
    setUnreadCount(0);
    topAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const handleLoadEarlier = async () => {
    setEarlierError(null);
    if (visibleCount < seqs.length) {
      setVisibleCount((prev) => prev + PAGE_STEP);
      return;
    }
    try {
      await controls.loadEarlier();
      setVisibleCount((prev) => prev + PAGE_STEP);
    } catch {
      setEarlierError("Couldn't load earlier deliveries. Try again.");
    }
  };

  // Build newest-first innings → over → ball sequence groups within the bounded window.
  const groups = useMemo<InningsGroup[]>(() => {
    const slice = seqs.slice(-visibleCount).reverse();
    const result: InningsGroup[] = [];

    for (const seq of slice) {
      const ball = balls[seq];
      if (!ball) continue;
      const iKey = inningsKey(ball.cycle, ball.innings);
      let inningsGroup = result[result.length - 1];
      if (!inningsGroup || inningsGroup.key !== iKey) {
        inningsGroup = {
          key: iKey,
          cycle: ball.cycle,
          innings: ball.innings,
          overs: [],
          summary: inningsSummaries[iKey] ?? null,
        };
        result.push(inningsGroup);
      }
      const oKey = `${iKey}:${ball.over}`;
      let overGroup = inningsGroup.overs[inningsGroup.overs.length - 1];
      if (!overGroup || overGroup.key !== oKey) {
        overGroup = {
          key: oKey,
          cycle: ball.cycle,
          innings: ball.innings,
          over: ball.over,
          seqs: [],
        };
        inningsGroup.overs.push(overGroup);
      }
      overGroup.seqs.push(seq);
    }
    return result;
  }, [seqs, balls, visibleCount, inningsSummaries]);

  const stillBootstrapping =
    seqs.length === 0 &&
    (loadPhase === "loading" ||
      connectionStatus === "connecting" ||
      connectionStatus === "catching_up");

  if (stillBootstrapping) {
    return (
      <section aria-labelledby="commentary-heading">
        <h2
          id="commentary-heading"
          className="font-display text-[22px] font-bold uppercase tracking-tight text-pavilion"
        >
          Ball-by-ball
        </h2>
        <div className="mt-3">
          <CommentarySkeleton />
        </div>
      </section>
    );
  }

  const canLoadMore = visibleCount < seqs.length || hasEarlier;

  return (
    <section aria-labelledby="commentary-heading" className="relative">
      <div ref={topAnchorRef} className="scroll-mt-[68px]" />

      <div className="flex items-baseline justify-between gap-3 pb-3">
        <h2
          id="commentary-heading"
          className="font-display text-[22px] font-bold uppercase tracking-tight text-pavilion"
        >
          Ball-by-ball
        </h2>
        {seqs.length > 0 ? (
          <span className="tnum text-xs font-medium text-muted-foreground">
            Showing {Math.min(visibleCount, seqs.length)} of {seqs.length} deliveries
          </span>
        ) : null}
      </div>

      {commentaryPaused ? (
        <div
          role="status"
          className="mb-3 rounded-md border border-border bg-muted/80 px-3 py-2 text-[12px] font-medium text-muted-foreground"
        >
          Live scoring is active. New AI commentary is paused until the daily free quota resets;
          previously generated commentary remains visible below.
        </div>
      ) : null}

      {unreadCount > 0 ? (
        <div className="sticky top-[56px] z-20 mb-2 flex justify-center lg:top-[58px]">
          <button
            type="button"
            onClick={jumpToNewest}
            className="focus-ring inline-flex min-h-[40px] items-center gap-1.5 rounded-md bg-pavilion px-4 text-[13px] font-bold text-lime shadow-float transition-transform hover:scale-[1.02]"
          >
            <ArrowUp className="size-3.5" aria-hidden="true" />
            {pluralize(unreadCount, "new delivery", "new deliveries")}
          </button>
        </div>
      ) : null}

      {seqs.length === 0 ? (
        <StatePanel title="No deliveries yet" className="border-t border-border">
          Play-by-play commentary will appear here as soon as the first ball is bowled.
        </StatePanel>
      ) : (
        <div className="space-y-5">
          {groups.map((inningsGroup, idx) => (
            <div key={inningsGroup.key}>
              {idx > 0 || inningsGroup.innings > 1 || inningsGroup.cycle > 0 ? (
                <div className="mb-3 border-l-2 border-primary bg-muted/60 px-3 py-2">
                  <p className="eyebrow text-primary">
                    Innings {inningsGroup.innings}
                    {inningsGroup.cycle > 0 ? ` · Cycle ${inningsGroup.cycle}` : ""}
                  </p>
                  {inningsGroup.summary ? (
                    <p className="mt-1 text-[13px] font-medium text-foreground">
                      {inningsGroup.summary}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="divide-y divide-border overflow-hidden border-y border-border bg-card">
                {inningsGroup.overs.map((overGroup) => (
                  <div key={overGroup.key}>
                    <OverHeader
                      over={overGroup.over}
                      innings={overGroup.innings}
                      seqs={overGroup.seqs}
                    />
                    <ul aria-label={`Over ${overGroup.over} deliveries`} className="px-3 sm:px-4">
                      {overGroup.seqs.map((seq) => (
                        <DeliveryRow
                          key={seq}
                          seq={seq}
                          pulse={pulseSeq === seq}
                          commentaryPaused={commentaryPaused}
                        />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          ))}

          {canLoadMore ? (
            <div className="flex flex-col items-center gap-2 pt-2">
              {earlierError ? (
                <p role="alert" className="text-[13px] font-medium text-wicket">
                  {earlierError}
                </p>
              ) : null}
              <button
                type="button"
                onClick={handleLoadEarlier}
                disabled={loadingEarlier}
                className="focus-ring inline-flex min-h-[44px] items-center gap-2 rounded-md border border-control bg-card px-5 text-[13px] font-bold text-foreground transition-colors hover:bg-muted disabled:opacity-60"
              >
                {loadingEarlier ? (
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                ) : null}
                {loadingEarlier ? "Loading earlier deliveries…" : "Load earlier deliveries"}
              </button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
