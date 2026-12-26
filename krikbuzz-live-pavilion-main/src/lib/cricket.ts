import type { Ball, Bucket, PredictionOutcome } from "@/contracts/api.types";

export const BALLS_PER_OVER = 6;

/** 92 legal deliveries → "15.2". Wides and no-balls never reach this function's input. */
export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safe / BALLS_PER_OVER)}.${safe % BALLS_PER_OVER}`;
}

/** Runs per over from the true legal-ball count, never from decimal over notation. */
export function runRate(runs: number, legalBalls: number): number | null {
  if (legalBalls <= 0) return null;
  return (runs * BALLS_PER_OVER) / legalBalls;
}

export function formatRunRate(rate: number | null): string {
  return rate === null ? "–" : rate.toFixed(2);
}

/** A wide or a no-ball must be re-bowled, so it does not count towards the over. */
export function isLegalDelivery(extra: Ball["extra"]): boolean {
  return extra !== "wide" && extra !== "no-ball";
}

/** 1-based over number currently in progress (or about to start) for a legal-ball count. */
export function currentOverNumber(legalBalls: number): number {
  return Math.floor(Math.max(0, legalBalls) / BALLS_PER_OVER) + 1;
}

/** "15.2" for the 2nd legal ball of the 16th over. */
export function ballNotation(ball: Pick<Ball, "over" | "ball">): string {
  return `${Math.max(0, ball.over - 1)}.${ball.ball}`;
}

export type DeliveryKind = "dot" | "run" | "four" | "six" | "wicket" | "wide" | "no-ball";

type DeliveryFacts = Pick<Ball, "runs" | "batterRuns" | "extra" | "wicket">;

export function deliveryKind(ball: DeliveryFacts): DeliveryKind {
  if (ball.wicket) return "wicket";
  if (ball.extra === "wide") return "wide";
  if (ball.extra === "no-ball") return "no-ball";
  if (ball.batterRuns === 6) return "six";
  if (ball.batterRuns === 4) return "four";
  if (ball.runs === 0) return "dot";
  return "run";
}

/** Compact scorebook token: "•", "1", "4", "6", "W", "Wd", "2Nb", "1lb". */
export function deliveryToken(ball: DeliveryFacts): string {
  if (ball.wicket) return "W";
  switch (ball.extra) {
    case "wide":
      return ball.runs > 1 ? `${ball.runs}Wd` : "Wd";
    case "no-ball":
      return ball.runs > 1 ? `${ball.runs}Nb` : "Nb";
    case "bye":
      return `${ball.runs}b`;
    case "leg-bye":
      return `${ball.runs}lb`;
    default:
      return ball.runs === 0 ? "•" : String(ball.runs);
  }
}

/** Spoken/label form, used next to every indicator so colour is never the only signal. */
export function deliveryLabel(ball: DeliveryFacts): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (ball.wicket) {
    const extraRuns = ball.runs > 0 ? ` + ${plural(ball.runs, "run")}` : "";
    return `Wicket${extraRuns}`;
  }
  switch (ball.extra) {
    case "wide":
      return ball.runs > 1 ? `Wide + ${plural(ball.runs - 1, "run")}` : "Wide";
    case "no-ball":
      return ball.runs > 1 ? `No-ball + ${plural(ball.runs - 1, "run")}` : "No-ball";
    case "bye":
      return plural(ball.runs, "bye");
    case "leg-bye":
      return plural(ball.runs, "leg bye");
    default:
      break;
  }
  if (ball.batterRuns === 6) return "Six";
  if (ball.batterRuns === 4) return "Four";
  if (ball.runs === 0) return "No run";
  return plural(ball.runs, "run");
}

export interface OverSummary {
  runs: number;
  wickets: number;
  legalBalls: number;
  /** True only when all six legal deliveries of the over are present. */
  complete: boolean;
}

export function summarizeOver(balls: readonly Pick<Ball, "runs" | "legal" | "wicket">[]): OverSummary {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  for (const ball of balls) {
    runs += ball.runs;
    if (ball.wicket) wickets += 1;
    if (ball.legal) legalBalls += 1;
  }
  return { runs, wickets, legalBalls, complete: legalBalls >= BALLS_PER_OVER };
}

export function bucketForRuns(runs: number): Bucket {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

const BUCKET_ORDER: Record<Bucket, number> = { "0-5": 0, "6-10": 1, "11+": 2 };

/**
 * Call the Over scoring rule (10 / 3 / 0). The server is authoritative; this helper exists
 * for the development adapter and for explaining a result the server has already scored.
 */
export function scoreCall(bucket: Bucket, actualRuns: number): { points: number; outcome: PredictionOutcome } {
  const distance = Math.abs(BUCKET_ORDER[bucket] - BUCKET_ORDER[bucketForRuns(actualRuns)]);
  if (distance === 0) return { points: 10, outcome: "correct" };
  if (distance === 1) return { points: 3, outcome: "adjacent" };
  return { points: 0, outcome: "incorrect" };
}

export const BUCKET_LABEL: Record<Bucket, string> = {
  "0-5": "0–5",
  "6-10": "6–10",
  "11+": "11+",
};
