import { formatOvers } from "@/lib/cricket";
import { cn } from "@/lib/utils";
import { useMatchStore } from "@/stores/match.store";

import { ConnectionLabel } from "./ConnectionStatus";
import { battingTeams } from "./Scoreboard";

/**
 * 48px score strip: team, runs/wickets, overs and the real connection state.
 * `floating` slides in from the top once the main scoreboard has scrolled away;
 * `inline` sits in the page flow on the mobile Predict, Chat and Ask tabs.
 */
export function CompactScore({
  variant,
  visible = true,
  className,
}: {
  variant: "floating" | "inline";
  visible?: boolean;
  className?: string;
}) {
  const match = useMatchStore((s) => s.match);
  const score = useMatchStore((s) => s.score);
  const { batting } = battingTeams(match, score);
  const hidden = variant === "floating" && !visible;

  return (
    <div
      aria-hidden={hidden || undefined}
      className={cn(
        "z-30 bg-pavilion text-pavilion-foreground",
        variant === "floating" &&
          "fixed inset-x-0 top-0 pt-(--safe-top) shadow-float transition-transform duration-(--motion-connection)",
        hidden && "pointer-events-none -translate-y-full",
        variant === "inline" && "sticky top-0",
        className,
      )}
    >
      <div
        role="group"
        aria-label="Current score"
        className="mx-auto flex h-(--compact-score-h) max-w-[1320px] items-center justify-between gap-3 px-4 lg:px-8"
      >
        {score ? (
          <p className="flex min-w-0 items-baseline gap-2">
            <span className="text-[13px] font-bold">{batting?.shortName ?? "Score"}</span>
            <span className="tnum font-display text-[28px] font-bold leading-none">
              {score.runs}/{score.wickets}
            </span>
            <span className="tnum font-display text-[18px] font-semibold leading-none text-pavilion-muted">
              {formatOvers(score.legalBalls)} ov
            </span>
          </p>
        ) : (
          <p className="truncate text-[13px] font-bold">{match ? match.title : "Loading match…"}</p>
        )}
        <ConnectionLabel className="shrink-0" />
      </div>
    </div>
  );
}
