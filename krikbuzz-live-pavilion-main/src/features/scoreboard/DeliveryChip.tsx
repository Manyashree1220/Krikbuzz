import { memo } from "react";

import type { Ball } from "@/contracts/api.types";
import { deliveryKind, deliveryLabel, deliveryToken, type DeliveryKind } from "@/lib/cricket";
import { cn } from "@/lib/utils";

type Facts = Pick<Ball, "runs" | "batterRuns" | "extra" | "wicket">;

const LIGHT: Record<DeliveryKind, string> = {
  dot: "bg-muted text-muted-foreground",
  run: "border border-control bg-card text-foreground",
  four: "bg-four-soft text-primary border border-primary/30",
  six: "bg-six text-primary-foreground",
  wicket: "bg-wicket text-destructive-foreground",
  wide: "bg-warning-soft text-warning border border-warning/40",
  "no-ball": "bg-warning-soft text-warning border border-warning/40",
};

const DARK: Record<DeliveryKind, string> = {
  dot: "bg-pavilion-raised text-pavilion-muted",
  run: "border border-pavilion-muted/60 text-pavilion-foreground",
  four: "bg-four-soft text-pavilion",
  six: "bg-lime text-lime-foreground",
  wicket: "bg-wicket text-destructive-foreground",
  wide: "bg-warning-soft text-warning",
  "no-ball": "bg-warning-soft text-warning",
};

const PULSE: Record<DeliveryKind, string> = {
  dot: "animate-pulse-dot",
  run: "animate-pulse-dot",
  four: "animate-pulse-four",
  six: "animate-pulse-six",
  wicket: "animate-pulse-wicket",
  wide: "animate-pulse-dot",
  "no-ball": "animate-pulse-dot",
};

/**
 * Scorebook token for one delivery. The token text ("W", "Wd", "4") carries the meaning;
 * colour only reinforces it, and the full label is exposed to assistive technology.
 */
export const DeliveryChip = memo(function DeliveryChip({
  ball,
  tone = "light",
  size = "md",
  pulse = false,
  className,
}: {
  ball: Facts;
  tone?: "light" | "dark";
  size?: "sm" | "md" | "lg";
  pulse?: boolean;
  className?: string;
}) {
  const kind = deliveryKind(ball);
  return (
    <span
      role="img"
      aria-label={deliveryLabel(ball)}
      className={cn(
        "tnum inline-flex shrink-0 items-center justify-center rounded-sm font-display font-bold leading-none",
        size === "sm" && "h-6 min-w-6 px-1 text-[14px]",
        size === "md" && "h-8 min-w-8 px-1.5 text-[17px]",
        size === "lg" && "h-10 min-w-10 px-2 text-[22px]",
        (tone === "dark" ? DARK : LIGHT)[kind],
        pulse && PULSE[kind],
        className,
      )}
    >
      {deliveryToken(ball)}
    </span>
  );
});
