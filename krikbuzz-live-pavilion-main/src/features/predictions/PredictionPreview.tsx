import { ChevronRight, Target } from "lucide-react";

import { currentOverNumber } from "@/lib/cricket";
import { useMatchStore } from "@/stores/match.store";

/**
 * Compact mobile Call the Over prompt shown above the commentary timeline on the Live tab.
 * Opens the full Predict tab when tapped.
 */
export function PredictionPreview({ onOpenPredict }: { onOpenPredict: () => void }) {
  const score = useMatchStore((s) => s.score);
  const match = useMatchStore((s) => s.match);

  const nextOver = score ? currentOverNumber(score.legalBalls) + 1 : null;
  const available =
    nextOver !== null &&
    (match?.oversPerInnings === null ||
      match?.oversPerInnings === undefined ||
      nextOver <= match.oversPerInnings);

  return (
    <button
      type="button"
      onClick={onOpenPredict}
      className="focus-ring flex w-full items-center justify-between gap-3 border-y border-border bg-card px-4 py-3 text-left transition-colors hover:bg-muted/60 lg:hidden"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-four-soft text-primary">
          <Target className="size-[18px]" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-[13px] font-bold text-pavilion">
            {available ? `Call Over ${nextOver}` : "Call the Over"}
          </p>
          <p className="truncate text-[12px] text-muted-foreground">
            0–5, 6–10 or 11+ runs · 10 pts exact
          </p>
        </div>
      </div>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  );
}
