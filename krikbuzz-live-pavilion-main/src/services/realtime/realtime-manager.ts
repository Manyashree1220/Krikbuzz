import type { Ball, ChatMessage, CommentaryStatus, InningsSummary, Match, Prediction } from "@/contracts/api.types";
import type { ConnectionStatus, MatchSocket, RealtimeEvent } from "@/contracts/events.types";
import { hasStatus, isApiError } from "@/lib/errors";
import { parseRealtimeEvent } from "@/services/adapters/wire-mappers";
import type { MatchService } from "@/services/match-service";

import { backoffDelay } from "./backoff";

/** Deliveries fetched behind the snapshot so the timeline opens with recent context. */
export const HISTORY_WINDOW = 90;
/** Out-of-order deliveries held while the missing ones are recovered. */
export const MAX_PENDING_BALLS = 200;
/** How long a sequence gap may stay open before REST recovery starts. */
export const GAP_GRACE_MS = 400;
/**
 * Fallback for backends without a `replay_complete` event: the replay is treated as
 * finished once the open socket has been quiet for this long. PROPOSED — see
 * BACKEND_INTEGRATION.md "Replay completion signal".
 */
export const REPLAY_QUIET_MS = 800;
/** Failed attempts after which the status reads "Connection unavailable" (retries continue). */
export const UNAVAILABLE_AFTER_ATTEMPTS = 5;

export type InvalidationTopic = "predictions" | "leaderboard" | "chat";

/** Where the manager writes. Implemented by the Zustand stores; tests may pass their own. */
export interface RealtimeSink {
  reset(matchId: string, transport: string): void;
  setMatch(match: Match): void;
  setMatchFailure(failure: { kind: "not_found" } | { kind: "error"; message: string }): void;
  applyBalls(balls: readonly Ball[], options: { live: boolean }): void;
  applyCommentary(seq: number, text: string | null, status: CommentaryStatus): void;
  setConnection(patch: {
    status?: ConnectionStatus;
    recovering?: boolean;
    lastContiguousSeq?: number;
    lastDeliveryAt?: string | null;
    recoveredTotal?: number;
    lastRecovery?: { count: number; at: number } | null;
    reconnectAttempt?: number;
  }): void;
  addChat(message: ChatMessage): void;
  addInningsSummary(summary: InningsSummary): void;
  predictionResult(userId: string | null, prediction: Prediction): void;
  invalidate(topic: InvalidationTopic): void;
  setEarlier(patch: { hasEarlier?: boolean; loadingEarlier?: boolean }): void;
  oldestSeq(): number | null;
}

export interface RealtimeEnvironment {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  random: () => number;
  now: () => number;
  isOnline: () => boolean;
  /** Subscribes to browser connectivity/visibility; returns an unsubscribe function. */
  subscribe: (handlers: { online: () => void; offline: () => void; visible: () => void }) => () => void;
}

export const browserEnvironment: RealtimeEnvironment = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
  random: Math.random,
  now: Date.now,
  isOnline: () => (typeof navigator === "undefined" ? true : navigator.onLine),
  subscribe: ({ online, offline, visible }) => {
    if (typeof window === "undefined") return () => {};
    const onVisibility = () => {
      if (document.visibilityState === "visible") visible();
    };
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  },
};

type Phase = "idle" | "bootstrapping" | "socket_opening" | "replaying" | "live" | "waiting";

/**
 * One realtime connection for the active match.
 *
 * Responsibilities: initial snapshot + bounded history, a single socket, ordered and
 * de-duplicated application of ball events, gap detection with REST recovery, reconnect
 * with backoff, and honest connection status. It owns no UI and no React.
 *
 * Every asynchronous continuation is tagged with a generation number; anything that
 * resolves after `stop()` or a newer `start()` is discarded. That is what makes it safe
 * under React Strict Mode's double-mount and under rapid match switching.
 */
export class RealtimeManager {
  private matchId: string | null = null;
  private generation = 0;
  private phase: Phase = "idle";
  private socket: MatchSocket | null = null;
  private bootstrapped = false;
  /** True once this match has reached Live at least once. */
  private everSynced = false;
  /** Highest contiguous applied ball sequence. Only ball events move it. */
  private cursor = 0;
  private pending = new Map<number, Ball>();
  private attempt = 0;
  private restoredThisRecovery = 0;
  private recoveredTotal = 0;
  private gapRecoveryRunning = false;
  private reconnectTimer: unknown = null;
  private gapTimer: unknown = null;
  private quietTimer: unknown = null;
  private abort: AbortController | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly service: Pick<MatchService, "getMatch" | "getBalls" | "openSocket" | "transport">,
    private readonly sink: RealtimeSink,
    private readonly env: RealtimeEnvironment = browserEnvironment,
  ) {}

  get activeMatchId(): string | null {
    return this.matchId;
  }

  get lastContiguousSeq(): number {
    return this.cursor;
  }

  /** Starts (or restarts) realtime for a match. Any previous match is fully torn down first. */
  start(matchId: string): void {
    this.stop();
    this.generation += 1;
    this.matchId = matchId;
    this.abort = new AbortController();
    this.sink.reset(matchId, this.service.transport);
    this.unsubscribe = this.env.subscribe({
      online: () => this.handleOnline(),
      offline: () => this.handleOffline(),
      visible: () => this.handleVisible(),
    });
    void this.bootstrap(this.generation);
  }

  /** Closes the socket, cancels timers and in-flight requests, and ignores late events. */
  stop(): void {
    this.generation += 1;
    this.clearTimers();
    this.abort?.abort();
    this.abort = null;
    this.closeSocket();
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.matchId = null;
    this.phase = "idle";
    this.bootstrapped = false;
    this.everSynced = false;
    this.cursor = 0;
    this.pending.clear();
    this.attempt = 0;
    this.restoredThisRecovery = 0;
    this.recoveredTotal = 0;
    this.gapRecoveryRunning = false;
  }

  /** User-initiated retry from an error state. */
  retry(): void {
    if (!this.matchId) return;
    this.clearTimer("reconnect");
    if (!this.bootstrapped) void this.bootstrap(this.generation);
    else if (!this.socket) this.connect(this.generation);
  }

  /** Loads one more page of older deliveries for the timeline. */
  async loadEarlier(): Promise<void> {
    const matchId = this.matchId;
    const oldest = this.sink.oldestSeq();
    const generation = this.generation;
    if (!matchId || oldest === null || oldest <= 1) {
      this.sink.setEarlier({ hasEarlier: false });
      return;
    }
    this.sink.setEarlier({ loadingEarlier: true });
    try {
      const since = Math.max(0, oldest - HISTORY_WINDOW - 1);
      const balls = await this.service.getBalls(matchId, since, this.abort?.signal);
      if (generation !== this.generation) return;
      const older = balls.filter((ball) => ball.seq < oldest);
      this.sink.applyBalls(older, { live: false });
      this.sink.setEarlier({ loadingEarlier: false, hasEarlier: older.length > 0 && since > 0 });
    } catch (error) {
      if (generation !== this.generation) return;
      this.sink.setEarlier({ loadingEarlier: false });
      throw error;
    }
  }

  // ───────────────────────────── bootstrap ─────────────────────────────

  private async bootstrap(generation: number): Promise<void> {
    const matchId = this.matchId;
    if (!matchId) return;
    this.phase = "bootstrapping";

    if (!this.env.isOnline()) {
      this.sink.setConnection({ status: "offline" });
      this.phase = "waiting";
      return;
    }
    this.sink.setConnection({ status: this.attempt > 0 ? "reconnecting" : "connecting" });

    try {
      // 1. Authoritative snapshot (carried by the match record when the backend provides one).
      const match = await this.service.getMatch(matchId, this.abort?.signal);
      if (generation !== this.generation) return;
      this.sink.setMatch(match);

      // 2. Bounded recent history behind the snapshot; full history only when there is no snapshot.
      const snapshotSeq = match.snapshot?.seq ?? null;
      const since = snapshotSeq === null ? 0 : Math.max(0, snapshotSeq - HISTORY_WINDOW);
      const history = await this.service.getBalls(matchId, since, this.abort?.signal);
      if (generation !== this.generation) return;

      this.sink.applyBalls(history, { live: false });
      this.sink.setEarlier({ hasEarlier: since > 0 });

      // The cursor starts at the snapshot and advances over history that is contiguous with it.
      let cursor = snapshotSeq ?? since;
      for (const ball of history) {
        if (ball.seq === cursor + 1) cursor = ball.seq;
        else if (ball.seq > cursor + 1) break;
      }
      this.setCursor(cursor, history.length > 0 ? (history[history.length - 1]?.timestamp ?? null) : null);
      this.bootstrapped = true;

      // 3. Open the socket from the confirmed sequence.
      this.connect(generation);
    } catch (error) {
      if (generation !== this.generation) return;
      if (isApiError(error) && error.kind === "aborted") return;
      if (hasStatus(error, 404)) {
        this.phase = "waiting";
        this.sink.setMatchFailure({ kind: "not_found" });
        this.sink.setConnection({ status: "unavailable" });
        return;
      }
      this.sink.setMatchFailure({
        kind: "error",
        message: isApiError(error) && error.kind === "config" ? error.message : "The match server can't be reached right now.",
      });
      this.scheduleReconnect(generation);
    }
  }

  // ───────────────────────────── socket ─────────────────────────────

  private connect(generation: number): void {
    const matchId = this.matchId;
    if (!matchId || generation !== this.generation) return;
    this.closeSocket();

    if (!this.env.isOnline()) {
      this.phase = "waiting";
      this.sink.setConnection({ status: "offline" });
      return;
    }

    this.phase = "socket_opening";
    this.sink.setConnection({
      status: this.everSynced || this.attempt > 0 ? "reconnecting" : "connecting",
      recovering: this.everSynced,
    });

    let socket: MatchSocket;
    try {
      socket = this.service.openSocket(matchId, this.cursor);
    } catch {
      this.scheduleReconnect(generation);
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      if (generation !== this.generation || this.socket !== socket) return;
      // An open socket is not a synchronised client: replay has to finish first.
      this.phase = "replaying";
      this.restoredThisRecovery = 0;
      this.sink.setConnection({ status: "catching_up" });
      this.armQuietTimer(generation);
    };
    socket.onmessage = (data) => {
      if (generation !== this.generation || this.socket !== socket) return;
      const event = parseRealtimeEvent(data);
      if (event) this.handleEvent(event, generation);
    };
    socket.onclose = (code) => {
      if (generation !== this.generation || this.socket !== socket) return;
      this.socket = null;
      this.clearTimer("quiet");
      // Fatal client/match errors from backend close codes should not retry infinitely.
      if (code === 4000 || code === 4001 || code === 4004) {
        this.phase = "waiting";
        if (code === 4004) this.sink.setMatchFailure({ kind: "not_found" });
        this.sink.setConnection({ status: "unavailable" });
        return;
      }
      this.scheduleReconnect(generation);
    };
  }

  private handleEvent(event: RealtimeEvent, generation: number): void {
    switch (event.type) {
      case "ball":
        this.ingest(event.ball, generation);
        if (this.phase === "replaying") this.armQuietTimer(generation);
        return;
      case "replay_complete":
        this.clearTimer("quiet");
        this.finishSync(generation);
        return;
      // Everything below leaves the ball cursor untouched.
      case "commentary":
        this.sink.applyCommentary(event.seq, event.text, event.status);
        return;
      case "chat":
        this.sink.addChat(event.message);
        return;
      case "leaderboard_updated":
        this.sink.invalidate("leaderboard");
        return;
      case "prediction_state":
        this.sink.invalidate("predictions");
        return;
      case "prediction_result":
        this.sink.predictionResult(event.userId, event.prediction);
        this.sink.invalidate("predictions");
        this.sink.invalidate("leaderboard");
        return;
      case "innings_summary":
        this.sink.addInningsSummary(event.summary);
        return;
      case "heartbeat":
        return;
      case "error":
        if (event.code === "MATCH_NOT_FOUND" || event.code === "MISSING_MATCH_ID" || event.code === "INVALID_SINCE") {
          this.clearTimer("quiet");
          this.closeSocket();
          this.phase = "waiting";
          if (event.code === "MATCH_NOT_FOUND") this.sink.setMatchFailure({ kind: "not_found" });
          this.sink.setConnection({ status: "unavailable" });
        }
        return;
    }
  }

  // ───────────────────────────── sequencing ─────────────────────────────

  /** Applies a ball if it is the next in sequence; buffers it if it is ahead; drops duplicates. */
  private ingest(ball: Ball, generation: number): void {
    if (ball.seq <= this.cursor || this.pending.has(ball.seq)) return; // duplicate

    if (ball.seq === this.cursor + 1) {
      this.applyContiguous(ball);
      this.drainPending();
      if (this.pending.size === 0) this.clearTimer("gap");
      return;
    }

    // Out of order: hold it, and recover whatever is missing in between.
    if (this.pending.size >= MAX_PENDING_BALLS) {
      // The buffer is a safety net, not a queue. Past the bound, recover from REST now;
      // the deliveries dropped here are inside the range that request returns.
      this.pending.clear();
      this.clearTimer("gap");
      void this.recoverGap(generation);
      return;
    }
    this.pending.set(ball.seq, ball);
    if (this.gapTimer === null && !this.gapRecoveryRunning) {
      this.gapTimer = this.env.setTimeout(() => {
        this.gapTimer = null;
        void this.recoverGap(generation);
      }, GAP_GRACE_MS);
    }
  }

  private applyContiguous(ball: Ball): void {
    const live = this.phase === "live" && !this.gapRecoveryRunning;
    this.sink.applyBalls([ball], { live });
    if (!live) this.restoredThisRecovery += 1;
    this.setCursor(ball.seq, ball.timestamp);
  }

  private drainPending(): void {
    let next = this.pending.get(this.cursor + 1);
    while (next) {
      this.pending.delete(next.seq);
      this.applyContiguous(next);
      next = this.pending.get(this.cursor + 1);
    }
    // Anything at or below the cursor is now a duplicate.
    for (const seq of this.pending.keys()) if (seq <= this.cursor) this.pending.delete(seq);
  }

  private async recoverGap(generation: number): Promise<void> {
    const matchId = this.matchId;
    if (!matchId || generation !== this.generation || this.gapRecoveryRunning) return;
    this.gapRecoveryRunning = true;
    if (this.phase === "live") this.sink.setConnection({ status: "catching_up", recovering: true });

    try {
      const balls = await this.service.getBalls(matchId, this.cursor, this.abort?.signal);
      if (generation !== this.generation) return;
      for (const ball of balls) {
        if (ball.seq <= this.cursor) continue;
        if (ball.seq === this.cursor + 1) this.applyContiguous(ball);
        else if (this.pending.size < MAX_PENDING_BALLS) this.pending.set(ball.seq, ball);
      }
      this.drainPending();
    } catch (error) {
      if (generation !== this.generation) return;
      if (isApiError(error) && error.kind === "aborted") return;
    } finally {
      if (generation === this.generation) this.gapRecoveryRunning = false;
    }
    if (generation !== this.generation) return;

    if (this.pending.size > 0) {
      // Still a hole (the server has not produced it yet, or the request failed): try again shortly.
      this.clearTimer("gap");
      this.gapTimer = this.env.setTimeout(() => {
        this.gapTimer = null;
        void this.recoverGap(generation);
      }, backoffDelay(1, this.env.random));
      return;
    }
    // In the replay phase the quiet timer / replay_complete finishes the sync instead.
    if (this.phase === "live" && this.socket) this.finishSync(generation);
  }

  private armQuietTimer(generation: number): void {
    this.clearTimer("quiet");
    this.quietTimer = this.env.setTimeout(() => {
      this.quietTimer = null;
      this.finishSync(generation);
    }, REPLAY_QUIET_MS);
  }

  /** Enters Live — only with an open socket and no unresolved gap. */
  private finishSync(generation: number): void {
    if (generation !== this.generation || !this.socket) return;
    if (this.pending.size > 0 || this.gapRecoveryRunning) {
      // Replay ended with a hole in it; recovery will call back in here when it is closed.
      if (this.gapTimer === null && !this.gapRecoveryRunning) void this.recoverGap(generation);
      this.phase = "live";
      return;
    }

    const wasRecovery = this.everSynced;
    const restored = this.restoredThisRecovery;
    this.restoredThisRecovery = 0;
    this.phase = "live";
    this.everSynced = true;
    this.attempt = 0; // reset only after a successful synchronisation
    if (wasRecovery) this.recoveredTotal += restored;

    this.sink.setConnection({
      status: "live",
      recovering: false,
      reconnectAttempt: 0,
      recoveredTotal: this.recoveredTotal,
      ...(wasRecovery ? { lastRecovery: { count: restored, at: this.env.now() } } : {}),
    });

    if (wasRecovery) {
      // State that is not carried by ball events is re-read after every recovery.
      this.sink.invalidate("predictions");
      this.sink.invalidate("leaderboard");
      this.sink.invalidate("chat");
    }
  }

  private setCursor(seq: number, timestamp: string | null): void {
    this.cursor = seq;
    this.sink.setConnection({
      lastContiguousSeq: seq,
      ...(timestamp !== null ? { lastDeliveryAt: timestamp } : {}),
    });
  }

  // ───────────────────────────── reconnect ─────────────────────────────

  private scheduleReconnect(generation: number): void {
    if (generation !== this.generation) return;
    this.clearTimer("reconnect");
    this.phase = "waiting";

    if (!this.env.isOnline()) {
      this.sink.setConnection({ status: "offline", recovering: this.everSynced });
      return; // the `online` event restarts the attempt
    }

    const delay = backoffDelay(this.attempt, this.env.random);
    this.attempt += 1;
    this.sink.setConnection({
      status: this.attempt > UNAVAILABLE_AFTER_ATTEMPTS ? "unavailable" : "reconnecting",
      recovering: this.everSynced,
      reconnectAttempt: this.attempt,
    });
    this.reconnectTimer = this.env.setTimeout(() => {
      this.reconnectTimer = null;
      if (generation !== this.generation) return;
      if (this.bootstrapped) this.connect(generation);
      else void this.bootstrap(generation);
    }, delay);
  }

  private reconnectNow(): void {
    if (!this.matchId || this.socket || this.phase === "bootstrapping" || this.phase === "socket_opening") return;
    this.clearTimer("reconnect");
    if (this.bootstrapped) this.connect(this.generation);
    else void this.bootstrap(this.generation);
  }

  private handleOnline(): void {
    this.reconnectNow();
  }

  private handleOffline(): void {
    if (!this.matchId) return;
    this.clearTimer("reconnect");
    this.clearTimer("quiet");
    this.closeSocket();
    this.phase = "waiting";
    this.sink.setConnection({ status: "offline", recovering: this.everSynced });
  }

  private handleVisible(): void {
    // Returning to the tab: do not sit out the rest of a long backoff.
    if (this.phase === "waiting" && this.env.isOnline()) this.reconnectNow();
  }

  // ───────────────────────────── cleanup ─────────────────────────────

  private closeSocket(): void {
    const socket = this.socket;
    if (!socket) return;
    this.socket = null;
    socket.onopen = socket.onmessage = socket.onclose = null;
    socket.close();
  }

  private clearTimer(which: "reconnect" | "gap" | "quiet"): void {
    const key = `${which}Timer` as const;
    if (this[key] !== null) {
      this.env.clearTimeout(this[key]);
      this[key] = null;
    }
  }

  private clearTimers(): void {
    this.clearTimer("reconnect");
    this.clearTimer("gap");
    this.clearTimer("quiet");
  }
}
