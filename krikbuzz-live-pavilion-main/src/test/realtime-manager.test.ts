import { describe, expect, it, vi } from "vitest";

import type { Ball, Match } from "@/contracts/api.types";
import type { MatchSocket } from "@/contracts/events.types";
import { backoffDelay, BACKOFF_CAP_MS } from "@/services/realtime/backoff";
import {
  GAP_GRACE_MS,
  RealtimeManager,
  type RealtimeEnvironment,
  type RealtimeSink,
} from "@/services/realtime/realtime-manager";
import { useMatchStore } from "@/stores/match.store";

function makeBall(seq: number, overrides: Partial<Ball> = {}): Ball {
  return {
    seq,
    cycle: 0,
    innings: 1,
    over: Math.floor((seq - 1) / 6) + 1,
    ball: ((seq - 1) % 6) + 1,
    batter: "A. Venkat",
    bowler: "B. Rawat",
    runs: 1,
    batterRuns: 1,
    extra: null,
    legal: true,
    wicket: null,
    commentary: null,
    commentaryStatus: "pending",
    timestamp: `2026-12-26T12:00:${String(seq % 60).padStart(2, "0")}.000Z`,
    score: {
      seq,
      cycle: 0,
      innings: 1,
      battingTeamId: "t1",
      runs: seq,
      wickets: 0,
      legalBalls: seq,
      batter: "A. Venkat",
      bowler: "B. Rawat",
      target: null,
    },
    ...overrides,
  };
}

function makeMatch(seq: number): Match {
  return {
    id: "demo",
    title: "Coastal Chargers v Highland Hawks",
    status: "live",
    isDemo: true,
    format: "T20",
    venue: "Pavilion Oval",
    oversPerInnings: 20,
    teams: [
      { id: "t1", name: "Coastal Chargers", shortName: "CCH" },
      { id: "t2", name: "Highland Hawks", shortName: "HHK" },
    ],
    snapshot: {
      seq,
      cycle: 0,
      innings: 1,
      battingTeamId: "t1",
      runs: seq,
      wickets: 0,
      legalBalls: seq,
      batter: "A. Venkat",
      bowler: "B. Rawat",
      target: null,
    },
  };
}

function createFakeEnv() {
  let nextId = 1;
  const timers = new Map<number, { fn: () => void; at: number }>();
  let now = 0;
  let online = true;
  let handlers: { online: () => void; offline: () => void; visible: () => void } | null = null;
  const env: RealtimeEnvironment = {
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimeout: (handle) => {
      timers.delete(handle as number);
    },
    random: () => 0.5,
    now: () => now,
    isOnline: () => online,
    subscribe: (h) => {
      handlers = h;
      return () => {
        handlers = null;
      };
    },
  };
  const advance = async (ms: number) => {
    now += ms;
    const ready = [...timers.entries()].filter(([, t]) => t.at <= now);
    for (const [id, t] of ready) {
      timers.delete(id);
      t.fn();
    }
    await Promise.resolve();
    await Promise.resolve();
  };
  const setOnline = (next: boolean) => {
    online = next;
    if (next) handlers?.online();
    else handlers?.offline();
  };
  return { env, advance, setOnline };
}

function createMockSink(): RealtimeSink & {
  appliedSeqs: number[];
  commentaries: Array<{ seq: number; text: string | null }>;
  statuses: string[];
  closedCount: number;
} {
  const sink = {
    appliedSeqs: [] as number[],
    commentaries: [] as Array<{ seq: number; text: string | null }>,
    statuses: [] as string[],
    closedCount: 0,
    reset: vi.fn(),
    setMatch: vi.fn(),
    setMatchFailure: vi.fn(),
    applyBalls: vi.fn((balls: readonly Ball[]) => {
      for (const b of balls) sink.appliedSeqs.push(b.seq);
    }),
    applyCommentary: vi.fn((seq: number, text: string | null) => {
      sink.commentaries.push({ seq, text });
    }),
    setConnection: vi.fn((patch: { status?: string }) => {
      if (patch.status) sink.statuses.push(patch.status);
    }),
    addChat: vi.fn(),
    addInningsSummary: vi.fn(),
    predictionResult: vi.fn(),
    invalidate: vi.fn(),
    setEarlier: vi.fn(),
    oldestSeq: () => (sink.appliedSeqs.length ? Math.min(...sink.appliedSeqs) : null),
  };
  return sink;
}

describe("RealtimeManager", () => {
  it("deduplicates deliveries, buffers out-of-order balls, and recovers gaps via REST", async () => {
    const { env, advance } = createFakeEnv();
    const sink = createMockSink();
    let activeSocket: MatchSocket | null = null;

    const getBalls = vi.fn(async (_matchId: string, since: number) => {
      if (since === 104) return [makeBall(105)];
      return [];
    });

    const manager = new RealtimeManager(
      {
        transport: "WebSocket",
        getMatch: async () => makeMatch(104),
        getBalls,
        openSocket: () => {
          const s: MatchSocket = {
            onopen: null,
            onmessage: null,
            onclose: null,
            close: () => {
              sink.closedCount += 1;
            },
          };
          activeSocket = s;
          return s;
        },
      },
      sink,
      env,
    );

    manager.start("demo");
    await Promise.resolve();
    await Promise.resolve();

    activeSocket!.onopen?.();
    activeSocket!.onmessage?.(JSON.stringify({ type: "replay_complete", lastSeq: 104 }));
    expect(manager.lastContiguousSeq).toBe(104);

    // Duplicate ball 104 ignored
    activeSocket!.onmessage?.(JSON.stringify({ type: "ball", ...makeBall(104) }));
    expect(sink.appliedSeqs).toEqual([]);

    // Out-of-order ball 106 arrives before 105: cursor must stay at 104
    activeSocket!.onmessage?.(JSON.stringify({ type: "ball", ...makeBall(106) }));
    expect(manager.lastContiguousSeq).toBe(104);

    // After grace period, REST fetches missing 105, then drains 106
    await advance(GAP_GRACE_MS + 10);
    expect(getBalls).toHaveBeenCalledWith("demo", 104, expect.anything());
    expect(sink.appliedSeqs).toEqual([105, 106]);
    expect(manager.lastContiguousSeq).toBe(106);

    // Non-ball events must NOT advance cursor
    activeSocket!.onmessage?.(
      JSON.stringify({ type: "commentary", seq: 106, commentary: "Driven for one." }),
    );
    activeSocket!.onmessage?.(
      JSON.stringify({ type: "chat", message: { id: "c1", name: "Fan", text: "Nice!" } }),
    );
    activeSocket!.onmessage?.(JSON.stringify({ type: "leaderboard_updated" }));
    activeSocket!.onmessage?.(JSON.stringify({ type: "heartbeat" }));
    expect(manager.lastContiguousSeq).toBe(106);
    expect(sink.commentaries).toEqual([{ seq: 106, text: "Driven for one." }]);

    // Switching match closes previous socket cleanly
    manager.start("other");
    expect(sink.closedCount).toBe(1);
    manager.stop();
  });

  it("merges commentary into an existing ball row without creating a second row", () => {
    const store = useMatchStore.getState();
    store.reset("demo");
    store.applyBalls([makeBall(10, { commentary: null, commentaryStatus: "pending" })], {
      live: true,
    });
    expect(useMatchStore.getState().seqs).toEqual([10]);
    expect(useMatchStore.getState().balls[10]?.commentaryStatus).toBe("pending");

    store.applyCommentary(10, "Whipped through midwicket for one.", "ready");
    expect(useMatchStore.getState().seqs).toEqual([10]);
    expect(useMatchStore.getState().balls[10]?.commentary).toBe(
      "Whipped through midwicket for one.",
    );
    expect(useMatchStore.getState().balls[10]?.commentaryStatus).toBe("ready");

    // Commentary for unknown seq never creates a row
    store.applyCommentary(999, "Ghost ball.", "ready");
    expect(useMatchStore.getState().seqs).toEqual([10]);
  });

  it("buffers commentary arriving before its ball and attaches it without ghost rows", () => {
    const store = useMatchStore.getState();
    store.reset("demo");

    // Commentary arrives before ball 22
    store.applyCommentary(22, "Sliced over backward point for four.", "ready");
    expect(useMatchStore.getState().seqs).toEqual([]);

    // Ball 22 lands with pending commentary
    store.applyBalls([makeBall(22, { runs: 4, batterRuns: 4, commentaryStatus: "pending" })], {
      live: true,
    });
    expect(useMatchStore.getState().seqs).toEqual([22]);
    expect(useMatchStore.getState().balls[22]?.commentary).toBe(
      "Sliced over backward point for four.",
    );
    expect(useMatchStore.getState().balls[22]?.commentaryStatus).toBe("ready");
  });

  it("prevents score regression from stale REST snapshots or historical balls", () => {
    const store = useMatchStore.getState();
    store.reset("demo");
    store.setMatch(makeMatch(100));
    expect(useMatchStore.getState().score?.seq).toBe(100);

    // Older REST snapshot (seq 95) must NOT overwrite live score (seq 100)
    store.setMatch(makeMatch(95));
    expect(useMatchStore.getState().score?.seq).toBe(100);

    // Older replayed ball (seq 99) must NOT regress score or trigger pulseSeq
    store.applyBalls([makeBall(99)], { live: false });
    expect(useMatchStore.getState().score?.seq).toBe(100);
    expect(useMatchStore.getState().pulseSeq).toBeNull();
  });

  it("recovers multiple simultaneous sequence gaps in strict order", async () => {
    const { env, advance } = createFakeEnv();
    const sink = createMockSink();
    let activeSocket: MatchSocket | null = null;

    const getBalls = vi.fn(async (_matchId: string, since: number) => {
      if (since === 10) return [makeBall(11), makeBall(12), makeBall(13), makeBall(14)];
      return [];
    });

    const manager = new RealtimeManager(
      {
        transport: "WebSocket",
        getMatch: async () => makeMatch(10),
        getBalls,
        openSocket: () => {
          const s: MatchSocket = {
            onopen: null,
            onmessage: null,
            onclose: null,
            close: () => {
              sink.closedCount += 1;
            },
          };
          activeSocket = s;
          return s;
        },
      },
      sink,
      env,
    );

    manager.start("demo");
    await Promise.resolve();
    await Promise.resolve();
    activeSocket!.onopen?.();
    activeSocket!.onmessage?.(JSON.stringify({ type: "replay_complete", lastSeq: 10 }));

    // Jump straight to 12 and 14 (missing 11 and 13)
    activeSocket!.onmessage?.(JSON.stringify({ type: "ball", ...makeBall(12) }));
    activeSocket!.onmessage?.(JSON.stringify({ type: "ball", ...makeBall(14) }));
    expect(manager.lastContiguousSeq).toBe(10);

    await advance(GAP_GRACE_MS + 10);
    expect(sink.appliedSeqs).toEqual([11, 12, 13, 14]);
    expect(manager.lastContiguousSeq).toBe(14);
    manager.stop();
  });

  it("ignores stale socket events and handles offline/online transitions cleanly", async () => {
    const { env, setOnline } = createFakeEnv();
    const sink = createMockSink();
    const sockets: MatchSocket[] = [];

    const manager = new RealtimeManager(
      {
        transport: "WebSocket",
        getMatch: async () => makeMatch(50),
        getBalls: async () => [],
        openSocket: () => {
          const s: MatchSocket = {
            onopen: null,
            onmessage: null,
            onclose: null,
            close: () => {
              sink.closedCount += 1;
            },
          };
          sockets.push(s);
          return s;
        },
      },
      sink,
      env,
    );

    // Simulate Strict Mode double mount
    manager.start("demo");
    manager.start("demo");
    await Promise.resolve();
    await Promise.resolve();

    expect(sockets).toHaveLength(1);
    const staleSocket = sockets[0]!;
    staleSocket.onopen?.();
    staleSocket.onmessage?.(JSON.stringify({ type: "replay_complete", lastSeq: 50 }));
    expect(sink.statuses).toContain("live");

    // Go offline -> closes socket and sets status offline
    setOnline(false);
    expect(sink.statuses.at(-1)).toBe("offline");

    // Late message on closed socket must be ignored
    staleSocket.onmessage?.(JSON.stringify({ type: "ball", ...makeBall(51) }));
    expect(manager.lastContiguousSeq).toBe(50);

    // Come back online -> opens fresh socket
    setOnline(true);
    expect(sockets).toHaveLength(2);
    manager.stop();
  });

  it("computes bounded exponential backoff with jitter", () => {
    expect(backoffDelay(0, () => 0.5)).toBe(500);
    expect(backoffDelay(1, () => 0.5)).toBe(1000);
    expect(backoffDelay(2, () => 0.5)).toBe(2000);
    expect(backoffDelay(3, () => 0.5)).toBe(4000);
    expect(backoffDelay(4, () => 0.5)).toBe(8000);
    expect(backoffDelay(10, () => 1)).toBeLessThanOrEqual(BACKOFF_CAP_MS);
    expect(backoffDelay(0, () => 0)).toBe(400); // -20% jitter
    expect(backoffDelay(0, () => 1)).toBe(600); // +20% jitter
  });
});
