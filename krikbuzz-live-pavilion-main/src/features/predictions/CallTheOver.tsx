import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  LoaderCircle,
  Lock,
  RefreshCw,
  Trophy,
  WifiOff,
} from "lucide-react";
import { useEffect, useState } from "react";

import { SkeletonLine } from "@/components/feedback/StatePanel";
import { BUCKETS, type Bucket, type Prediction } from "@/contracts/api.types";
import { queryKeys } from "@/features/matches/MatchRealtimeProvider";
import { useOnline } from "@/hooks/use-online";
import { BUCKET_LABEL, currentOverNumber } from "@/lib/cricket";
import { describeError, hasStatus, isApiError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { loadService } from "@/services";
import { useAuthStore } from "@/stores/auth.store";
import { useMatchStore } from "@/stores/match.store";
import { predictionKey, usePredictionsStore } from "@/stores/predictions.store";

function outcomeCopy(prediction: Prediction): { headline: string; tone: string } {
  if (prediction.outcome === "correct") {
    return { headline: `Correct call. +${prediction.points ?? 10} points.`, tone: "text-primary" };
  }
  if (prediction.outcome === "adjacent") {
    return { headline: `Close call. +${prediction.points ?? 3} points.`, tone: "text-info" };
  }
  return { headline: "Missed this over. 0 points.", tone: "text-muted-foreground" };
}

/**
 * Call the Over — skill-based prediction module for upcoming over totals.
 * Uses server-authoritative eligibility & scoring; never invents countdown deadlines
 * or marks a call successful prior to server confirmation.
 */
export function CallTheOver({
  matchId,
  onViewLeaderboard,
  className,
}: {
  matchId: string;
  onViewLeaderboard?: (() => void) | undefined;
  className?: string;
}) {
  const queryClient = useQueryClient();
  const online = useOnline();
  const user = useAuthStore((s) => s.user);
  const openPrompt = useAuthStore((s) => s.openPrompt);
  const score = useMatchStore((s) => s.score);
  const match = useMatchStore((s) => s.match);
  const remembered = usePredictionsStore((s) => s.byKey);
  const rememberPrediction = usePredictionsStore((s) => s.remember);
  const selectedBucket = usePredictionsStore((s) => s.selectedByMatch[matchId] ?? null);
  const setSelectedInStore = usePredictionsStore((s) => s.setSelected);
  const setSelectedBucket = (bucket: Bucket | null) => setSelectedInStore(matchId, bucket);

  const [feedback, setFeedback] = useState<{
    kind: "error" | "duplicate" | "expired" | "unknown";
    message: string;
  } | null>(null);

  const predictionQuery = useQuery({
    queryKey: queryKeys.predictionState(matchId),
    enabled: user?.role === "fan",
    queryFn: async ({ signal }) => {
      const service = await loadService();
      return service.getPredictionState(matchId, signal);
    },
    staleTime: 10_000,
  });

  // Derive target over: prefer authoritative server target; fall back only when backend does not expose eligibility read.
  const state = predictionQuery.data;
  const derivedOver = score !== null ? currentOverNumber(score.legalBalls) + 1 : null;
  const withinInnings =
    derivedOver !== null &&
    (match?.oversPerInnings === null ||
      match?.oversPerInnings === undefined ||
      derivedOver <= match.oversPerInnings);

  const target = state?.supported
    ? state.target
    : score && withinInnings && derivedOver !== null
      ? {
          cycle: score.cycle,
          innings: score.innings,
          over: derivedOver,
          status: "open" as const,
        }
      : null;

  // Determine whether the target over has already started based on live score.
  const liveOverStarted =
    target !== null &&
    score !== null &&
    score.cycle === target.cycle &&
    score.innings === target.innings &&
    currentOverNumber(score.legalBalls) >= target.over;

  const isLocked = target !== null && (target.status === "locked" || liveOverStarted);

  // Merge server predictions with confirmed predictions received in this session.
  const targetKey =
    user && target
      ? predictionKey(matchId, user.id, {
          cycle: target.cycle,
          innings: target.innings,
          over: target.over,
        })
      : null;

  const existingForTarget: Prediction | null = (() => {
    if (!target || !user) return null;
    const fromServer = state?.mine.find(
      (p) => p.cycle === target.cycle && p.innings === target.innings && p.over === target.over,
    );
    const fromSession = targetKey ? remembered[targetKey] : undefined;
    if (fromServer?.status === "scored") return fromServer;
    if (fromSession?.status === "scored") return fromSession;
    return fromServer ?? fromSession ?? null;
  })();

  // Most recent scored result for quick confirmation feedback (authenticated fan only).
  const latestScored: Prediction | null = (() => {
    if (!user) return null;
    const all: Prediction[] = [];
    if (state?.mine) all.push(...state.mine);
    const prefix = `${matchId}|${user.id}|`;
    for (const [k, p] of Object.entries(remembered)) {
      if (k.startsWith(prefix)) all.push(p);
    }
    const scored = all.filter((p) => p.status === "scored");
    if (scored.length === 0) return null;
    scored.sort((a, b) => b.cycle - a.cycle || b.innings - a.innings || b.over - a.over);
    return scored[0] ?? null;
  })();

  // Refresh predictions & leaderboard when the match cycle or active over rolls forward.
  const currentCycle = score?.cycle ?? 0;
  const activeOver = score !== null ? currentOverNumber(score.legalBalls) : 0;
  useEffect(() => {
    if (currentCycle > 0 && user?.role === "fan") {
      void queryClient.invalidateQueries({ queryKey: queryKeys.predictionState(matchId) });
    }
    if (currentCycle > 0 || activeOver > 0) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.leaderboard(matchId) });
    }
  }, [currentCycle, activeOver, matchId, queryClient, user?.role]);

  // Reset transient feedback when the eligible over rolls forward.
  const targetId = target ? `${target.cycle}:${target.innings}:${target.over}` : "none";
  useEffect(() => {
    setFeedback(null);
  }, [targetId]);

  const submitMutation = useMutation({
    retry: false, // Never retry a prediction POST automatically.
    mutationFn: async (input: { innings: number; over: number; bucket: Bucket }) => {
      const service = await loadService();
      return service.submitPrediction(matchId, input);
    },
    onSuccess: (confirmed) => {
      setFeedback(null);
      setSelectedBucket(null);
      if (user) {
        rememberPrediction(matchId, user.id, {
          ...confirmed,
          cycle: target?.cycle ?? confirmed.cycle,
        });
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.predictionState(matchId) });
    },
    onError: (error) => {
      if (hasStatus(error, 401)) {
        openPrompt("login", "Log in to call the next over.");
        return;
      }
      if (hasStatus(error, 403)) {
        setFeedback({
          kind: "error",
          message: "Only fan accounts can submit over predictions.",
        });
        return;
      }
      if (hasStatus(error, 409)) {
        const msg = isApiError(error) ? error.message.toLowerCase() : "";
        const isLockedConflict =
          msg.includes("started") ||
          msg.includes("completed") ||
          msg.includes("locked") ||
          msg.includes("in_progress");
        setFeedback(
          isLockedConflict
            ? { kind: "expired", message: "This over has already started and is locked." }
            : { kind: "duplicate", message: "You've already called this over." },
        );
        void queryClient.invalidateQueries({ queryKey: queryKeys.predictionState(matchId) });
        return;
      }
      if (hasStatus(error, 410)) {
        setFeedback({ kind: "expired", message: "This over has started." });
        void queryClient.invalidateQueries({ queryKey: queryKeys.predictionState(matchId) });
        return;
      }
      if (isApiError(error) && error.outcomeUnknown) {
        setFeedback({
          kind: "unknown",
          message:
            "We couldn't confirm if your call went through. Check status before trying again.",
        });
        return;
      }
      setFeedback({
        kind: "error",
        message: describeError(error, "Couldn't submit your prediction. Please try again."),
      });
    },
  });

  const handleConfirm = () => {
    if (!target || !selectedBucket || submitMutation.isPending || isLocked || !online) return;
    if (!user) {
      // Preserve selectedBucket through auth; do NOT auto-submit after login.
      openPrompt(
        "login",
        `Log in to confirm your ${BUCKET_LABEL[selectedBucket]} call for Over ${target.over}.`,
      );
      return;
    }
    setFeedback(null);
    submitMutation.mutate({ innings: target.innings, over: target.over, bucket: selectedBucket });
  };

  const handleRevalidate = async () => {
    setFeedback(null);
    await queryClient.invalidateQueries({ queryKey: queryKeys.predictionState(matchId) });
  };

  return (
    <section aria-labelledby="predict-heading" className={cn("space-y-4", className)}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="eyebrow text-primary">Call the next over</p>
          <h2
            id="predict-heading"
            className="mt-0.5 font-display text-[24px] font-bold uppercase leading-none text-pavilion"
          >
            {target ? `Over ${target.over}` : "Call the Over"}
            {target ? (
              <span className="ml-2 text-[16px] font-semibold text-muted-foreground">
                · Innings {target.innings}
              </span>
            ) : null}
          </h2>
        </div>

        {onViewLeaderboard ? (
          <button
            type="button"
            onClick={onViewLeaderboard}
            className="focus-ring inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-sm px-2 text-[12px] font-bold text-primary hover:bg-muted"
          >
            <Trophy className="size-3.5" aria-hidden="true" />
            Standings
          </button>
        ) : null}
      </div>

      {/* Body */}
      {user?.role === "fan" && predictionQuery.isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading prediction eligibility"
          className="space-y-3 py-2"
        >
          <SkeletonLine className="h-4 w-48" />
          <div className="grid grid-cols-3 gap-2">
            <SkeletonLine className="h-[68px] rounded-md" />
            <SkeletonLine className="h-[68px] rounded-md" />
            <SkeletonLine className="h-[68px] rounded-md" />
          </div>
          <SkeletonLine className="h-11 w-full rounded-md" />
        </div>
      ) : !target ? (
        <div className="border-y border-border py-4 text-[14px] text-muted-foreground">
          {match?.status === "completed"
            ? "This match is complete. No upcoming overs to call."
            : "Waiting for the next eligible over."}
        </div>
      ) : existingForTarget ? (
        <div className="animate-confirm rounded-md border border-primary/30 bg-four-soft/60 p-4">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-[14px] font-bold text-pavilion">
                {existingForTarget.status === "scored"
                  ? outcomeCopy(existingForTarget).headline
                  : "Prediction confirmed"}
              </p>
              <p className="tnum mt-0.5 text-[13px] text-foreground">
                Your call:{" "}
                <span className="font-bold">{BUCKET_LABEL[existingForTarget.bucket]} runs</span> in
                Over {existingForTarget.over}
                {existingForTarget.actualRuns !== null
                  ? ` · Actual: ${existingForTarget.actualRuns} runs`
                  : isLocked
                    ? " · Locked — over in progress"
                    : " · Scoring once the over ends"}
              </p>
            </div>
          </div>
        </div>
      ) : isLocked || feedback?.kind === "expired" ? (
        <div className="flex items-start gap-2.5 rounded-md border border-border bg-muted p-4 text-[14px] text-muted-foreground">
          <Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-bold text-foreground">This over has started.</p>
            <p className="mt-0.5 text-[13px]">
              Predictions lock before the first ball of the target over.
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {!online ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-md bg-warning-soft px-3 py-2 text-[13px] font-medium text-warning"
            >
              <WifiOff className="size-4 shrink-0" aria-hidden="true" />
              You're offline. Reconnect to submit your call.
            </div>
          ) : null}

          <p className="text-[13px] text-muted-foreground">
            How many total runs (including extras) will be scored in Over {target.over}?
          </p>

          <div
            role="radiogroup"
            aria-label={`Run total buckets for Over ${target.over}`}
            className="grid grid-cols-3 gap-2"
          >
            {BUCKETS.map((bucket) => {
              const selected = selectedBucket === bucket;
              return (
                <button
                  key={bucket}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={submitMutation.isPending}
                  onClick={() => {
                    setSelectedBucket(bucket);
                    if (feedback?.kind === "error") setFeedback(null);
                  }}
                  className={cn(
                    "focus-ring flex min-h-[70px] flex-col items-center justify-center rounded-md border px-2 py-2.5 transition-colors disabled:opacity-60",
                    selected
                      ? "border-pavilion bg-pavilion text-pavilion-foreground"
                      : "border-control bg-card text-foreground hover:bg-muted",
                  )}
                >
                  <span className="tnum font-display text-[26px] font-bold leading-none">
                    {BUCKET_LABEL[bucket]}
                  </span>
                  <span
                    className={cn(
                      "mt-1 text-[11px] font-semibold uppercase tracking-wide",
                      selected ? "text-lime" : "text-muted-foreground",
                    )}
                  >
                    runs
                  </span>
                </button>
              );
            })}
          </div>

          {feedback ? (
            <div
              role="alert"
              className={cn(
                "flex flex-col gap-2 rounded-md border px-3 py-2.5 text-[13px]",
                feedback.kind === "unknown"
                  ? "border-warning/40 bg-warning-soft text-warning"
                  : feedback.kind === "duplicate"
                    ? "border-info/30 bg-info-soft text-info"
                    : "border-wicket/30 bg-wicket-soft text-wicket",
              )}
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <p className="font-medium">{feedback.message}</p>
              </div>
              {feedback.kind === "unknown" ? (
                <button
                  type="button"
                  onClick={handleRevalidate}
                  className="focus-ring inline-flex min-h-[36px] w-fit items-center gap-1.5 rounded-sm border border-warning/40 bg-card px-3 text-xs font-bold text-foreground hover:bg-muted"
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  Check prediction status
                </button>
              ) : null}
            </div>
          ) : null}

          <button
            type="button"
            disabled={
              !selectedBucket || submitMutation.isPending || !online || feedback?.kind === "unknown"
            }
            onClick={handleConfirm}
            className="focus-ring inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-[14px] font-bold text-primary-foreground transition-opacity hover:opacity-95 disabled:opacity-50"
          >
            {submitMutation.isPending ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
            ) : null}
            {submitMutation.isPending
              ? "Confirming…"
              : !selectedBucket
                ? "Select a range"
                : !user
                  ? `Log in to call ${BUCKET_LABEL[selectedBucket]}`
                  : `Confirm ${BUCKET_LABEL[selectedBucket]} runs`}
          </button>

          {state && !state.supported ? (
            <p className="text-[12px] text-muted-foreground">
              Eligibility is verified by the server when you confirm.
            </p>
          ) : null}
        </div>
      )}

      {/* Most recent scored outcome */}
      {latestScored &&
      (!existingForTarget ||
        latestScored.over !== existingForTarget.over ||
        latestScored.innings !== existingForTarget.innings) ? (
        <div className="animate-points border-t border-border pt-3 text-[13px]">
          <p className="text-xs font-semibold text-muted-foreground">
            Last result · Innings {latestScored.innings}, Over {latestScored.over}
          </p>
          <p className={cn("tnum mt-0.5 font-bold", outcomeCopy(latestScored).tone)}>
            {outcomeCopy(latestScored).headline}
            {latestScored.actualRuns !== null ? (
              <span className="font-medium text-muted-foreground">
                {" "}
                ({latestScored.actualRuns} runs · called {BUCKET_LABEL[latestScored.bucket]})
              </span>
            ) : null}
          </p>
        </div>
      ) : null}

      {/* Scoring rules */}
      <p className="border-t border-border pt-3 text-[12px] text-muted-foreground">
        <span className="font-bold text-foreground">Scoring:</span> Exact range{" "}
        <span className="tnum font-bold text-primary">10 pts</span> · Adjacent range{" "}
        <span className="tnum font-bold text-foreground">3 pts</span> · Otherwise{" "}
        <span className="tnum">0 pts</span>. One call per over.
      </p>
    </section>
  );
}
