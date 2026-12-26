import { describe, expect, it } from "vitest";

import {
  ballNotation,
  bucketForRuns,
  currentOverNumber,
  deliveryKind,
  deliveryLabel,
  deliveryToken,
  formatOvers,
  formatRunRate,
  isLegalDelivery,
  runRate,
  scoreCall,
  summarizeOver,
} from "@/lib/cricket";

describe("cricket helpers", () => {
  it("formats legal deliveries as overs correctly", () => {
    expect(formatOvers(0)).toBe("0.0");
    expect(formatOvers(5)).toBe("0.5");
    expect(formatOvers(6)).toBe("1.0");
    expect(formatOvers(92)).toBe("15.2");
    expect(formatOvers(-3)).toBe("0.0");
  });

  it("calculates run rate from actual legal-ball count, never decimal notation", () => {
    expect(runRate(0, 0)).toBeNull();
    expect(formatRunRate(null)).toBe("–");
    // 100 runs off 15.2 overs (92 legal balls) = 600 / 92 ≈ 6.5217, NOT 100 / 15.2 ≈ 6.58
    const rate = runRate(100, 92);
    expect(rate).toBeCloseTo(6.5217, 3);
    expect(formatRunRate(rate)).toBe("6.52");
  });

  it("treats wides and no-balls as illegal deliveries", () => {
    expect(isLegalDelivery(null)).toBe(true);
    expect(isLegalDelivery("bye")).toBe(true);
    expect(isLegalDelivery("leg-bye")).toBe(true);
    expect(isLegalDelivery("wide")).toBe(false);
    expect(isLegalDelivery("no-ball")).toBe(false);
  });

  it("formats over.ball notation and current over number", () => {
    expect(currentOverNumber(0)).toBe(1);
    expect(currentOverNumber(5)).toBe(1);
    expect(currentOverNumber(6)).toBe(2);
    expect(ballNotation({ over: 16, ball: 2 })).toBe("15.2");
  });

  it("classifies, tokenizes, and labels deliveries including extras and wickets", () => {
    expect(deliveryKind({ runs: 0, batterRuns: 0, extra: null, wicket: null })).toBe("dot");
    expect(deliveryToken({ runs: 0, batterRuns: 0, extra: null, wicket: null })).toBe("•");
    expect(deliveryLabel({ runs: 0, batterRuns: 0, extra: null, wicket: null })).toBe("No run");

    expect(deliveryKind({ runs: 4, batterRuns: 4, extra: null, wicket: null })).toBe("four");
    expect(deliveryToken({ runs: 4, batterRuns: 4, extra: null, wicket: null })).toBe("4");
    expect(deliveryLabel({ runs: 4, batterRuns: 4, extra: null, wicket: null })).toBe("Four");

    expect(deliveryKind({ runs: 6, batterRuns: 6, extra: null, wicket: null })).toBe("six");
    expect(deliveryLabel({ runs: 6, batterRuns: 6, extra: null, wicket: null })).toBe("Six");

    expect(
      deliveryKind({
        runs: 0,
        batterRuns: 0,
        extra: null,
        wicket: { kind: "caught", playerOut: "A. Batter" },
      }),
    ).toBe("wicket");
    expect(
      deliveryToken({
        runs: 0,
        batterRuns: 0,
        extra: null,
        wicket: { kind: "bowled", playerOut: "A" },
      }),
    ).toBe("W");
    expect(
      deliveryLabel({
        runs: 1,
        batterRuns: 1,
        extra: null,
        wicket: { kind: "run out", playerOut: "A" },
      }),
    ).toBe("Wicket + 1 run");

    expect(deliveryKind({ runs: 1, batterRuns: 0, extra: "wide", wicket: null })).toBe("wide");
    expect(deliveryToken({ runs: 2, batterRuns: 0, extra: "wide", wicket: null })).toBe("2Wd");
    expect(deliveryLabel({ runs: 2, batterRuns: 0, extra: "wide", wicket: null })).toBe(
      "Wide + 1 run",
    );

    expect(deliveryKind({ runs: 5, batterRuns: 4, extra: "no-ball", wicket: null })).toBe(
      "no-ball",
    );
    expect(deliveryToken({ runs: 5, batterRuns: 4, extra: "no-ball", wicket: null })).toBe("5Nb");
  });

  it("summarizes overs ignoring illegal deliveries for completion count", () => {
    const balls = [
      { runs: 1, legal: false, wicket: null }, // wide
      { runs: 0, legal: true, wicket: null },
      { runs: 4, legal: true, wicket: null },
      { runs: 1, legal: true, wicket: null },
      { runs: 0, legal: true, wicket: { kind: "lbw", playerOut: "X" } },
      { runs: 2, legal: true, wicket: null },
    ];
    expect(summarizeOver(balls)).toEqual({ runs: 8, wickets: 1, legalBalls: 5, complete: false });
    expect(summarizeOver([...balls, { runs: 1, legal: true, wicket: null }])).toEqual({
      runs: 9,
      wickets: 1,
      legalBalls: 6,
      complete: true,
    });
  });

  it("scores Call the Over buckets using 10 / 3 / 0 rules", () => {
    expect(bucketForRuns(0)).toBe("0-5");
    expect(bucketForRuns(5)).toBe("0-5");
    expect(bucketForRuns(6)).toBe("6-10");
    expect(bucketForRuns(10)).toBe("6-10");
    expect(bucketForRuns(11)).toBe("11+");

    expect(scoreCall("0-5", 4)).toEqual({ points: 10, outcome: "correct" });
    expect(scoreCall("0-5", 8)).toEqual({ points: 3, outcome: "adjacent" });
    expect(scoreCall("0-5", 14)).toEqual({ points: 0, outcome: "incorrect" });
    expect(scoreCall("6-10", 12)).toEqual({ points: 3, outcome: "adjacent" });
    expect(scoreCall("11+", 18)).toEqual({ points: 10, outcome: "correct" });
  });
});
