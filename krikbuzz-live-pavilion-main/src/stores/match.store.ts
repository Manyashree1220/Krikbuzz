import { create } from "zustand";

import type {
  Ball,
  CommentaryStatus,
  InningsSummary,
  Match,
  ScoreSnapshot,
} from "@/contracts/api.types";

/** Upper bound on deliveries kept in memory for one match. */
export const MAX_STORED_BALLS = 720;
/** Upper bound on commentary events buffered before their ball arrives. */
export const MAX_PENDING_COMMENTARY = 100;

interface PendingCommentary {
  text: string | null;
  status: CommentaryStatus;
}

export type MatchLoadState =
  | { phase: "loading" }
  | { phase: "ready" }
  | { phase: "not_found" }
  | { phase: "error"; message: string };

export interface MatchState {
  matchId: string | null;
  load: MatchLoadState;
  match: Match | null;
  /** The one copy of the score. Only ever replaced by a snapshot with a higher sequence. */
  score: ScoreSnapshot | null;
  /** Ball entities keyed by sequence. */
  balls: Record<number, Ball>;
  /** Commentary that arrived slightly ahead of its ball, keyed by sequence. */
  pendingCommentary: Record<number, PendingCommentary>;
  /** Sequences in ascending order. Changes only when a delivery is added or dropped. */
  seqs: number[];
  /** Sequence of the delivery to emphasise (Delivery Pulse). Never set by replayed history. */
  pulseSeq: number | null;
  inningsSummaries: Record<string, string>;
  /** False once a history request has returned nothing older. */
  hasEarlier: boolean;
  loadingEarlier: boolean;
}

interface MatchActions {
  reset: (matchId: string | null) => void;
  setMatch: (match: Match) => void;
  setLoad: (load: MatchLoadState) => void;
  applyBalls: (balls: readonly Ball[], options: { live: boolean }) => void;
  applyCommentary: (seq: number, text: string | null, status: CommentaryStatus) => void;
  addInningsSummary: (summary: InningsSummary) => void;
  setEarlier: (patch: { hasEarlier?: boolean; loadingEarlier?: boolean }) => void;
}

const empty = (matchId: string | null): MatchState => ({
  matchId,
  load: { phase: "loading" },
  match: null,
  score: null,
  balls: {},
  pendingCommentary: {},
  seqs: [],
  pulseSeq: null,
  inningsSummaries: {},
  hasEarlier: true,
  loadingEarlier: false,
});

export const inningsKey = (cycle: number, innings: number) => `${cycle}:${innings}`;

/**
 * Score after `ball`. Prefers the backend's post-delivery snapshot; otherwise adds the
 * delivery's own facts to the previous score, which is only valid when `ball` is the
 * very next sequence.
 */
function scoreAfter(previous: ScoreSnapshot | null, ball: Ball): ScoreSnapshot | null {
  if (ball.score) {
    return {
      ...ball.score,
      batter: ball.score.batter ?? ball.batter,
      bowler: ball.score.bowler ?? ball.bowler,
      battingTeamId: ball.score.battingTeamId ?? previous?.battingTeamId ?? null,
      target:
        ball.score.target ??
        (previous && previous.innings === ball.innings && previous.cycle === ball.cycle
          ? previous.target
          : null),
    };
  }
  const effectiveCycle =
    ball.cycle > 0
      ? ball.cycle
      : previous
        ? ball.innings === 1 && previous.innings === 2
          ? previous.cycle + 1
          : previous.cycle
        : 0;
  const sameInnings =
    previous !== null &&
    previous.innings === ball.innings &&
    (previous.cycle === effectiveCycle || ball.cycle === 0);
  if (previous !== null && previous.seq !== ball.seq - 1) return null;
  const startsInnings = ball.over <= 1 && ball.ball <= 1;
  if (!sameInnings && !startsInnings) return null;
  const base =
    sameInnings && previous
      ? previous
      : { runs: 0, wickets: 0, legalBalls: 0, battingTeamId: null, target: null };
  return {
    seq: ball.seq,
    cycle: effectiveCycle,
    innings: ball.innings,
    battingTeamId:
      sameInnings
        ? base.battingTeamId
        : ball.innings === 2
          ? "away"
          : "home",
    runs: base.runs + ball.runs,
    wickets: base.wickets + (ball.wicket ? 1 : 0),
    legalBalls: base.legalBalls + (ball.legal ? 1 : 0),
    batter: ball.batter,
    bowler: ball.bowler,
    target: base.target,
  };
}

export const useMatchStore = create<MatchState & MatchActions>((set) => ({
  ...empty(null),

  reset: (matchId) => set(empty(matchId)),

  setMatch: (match) =>
    set((state) => ({
      match,
      load: { phase: "ready" },
      // A REST snapshot never replaces a newer score that realtime has already applied.
      score:
        match.snapshot && (state.score === null || match.snapshot.seq > state.score.seq)
          ? match.snapshot
          : state.score,
    })),

  setLoad: (load) => set({ load }),

  applyBalls: (incoming, { live }) =>
    set((state) => {
      if (incoming.length === 0) return state;
      const balls = { ...state.balls };
      const pendingCommentary = { ...state.pendingCommentary };
      let pendingChanged = false;
      let score = state.score;
      let added = false;
      let newest: Ball | null = null;

      for (const ball of [...incoming].sort((a, b) => a.seq - b.seq)) {
        const existing = balls[ball.seq];
        if (existing) {
          // Same delivery seen again: keep the row, only fill in commentary it was missing.
          if (existing.commentaryStatus !== "ready" && ball.commentaryStatus === "ready") {
            balls[ball.seq] = {
              ...existing,
              commentary: ball.commentary,
              commentaryStatus: "ready",
            };
          }
          continue;
        }
        const buffered = pendingCommentary[ball.seq];
        if (buffered) {
          delete pendingCommentary[ball.seq];
          pendingChanged = true;
          balls[ball.seq] =
            ball.commentaryStatus === "ready"
              ? ball
              : {
                  ...ball,
                  commentary: buffered.text ?? ball.commentary,
                  commentaryStatus: buffered.status,
                };
        } else {
          balls[ball.seq] = ball;
        }
        added = true;
        if (score === null || ball.seq > score.seq) {
          const next = scoreAfter(score, ball);
          if (next) score = next;
          newest = ball;
        }
      }

      let seqs = state.seqs;
      if (added) {
        seqs = Object.keys(balls)
          .map(Number)
          .sort((a, b) => a - b);
        if (seqs.length > MAX_STORED_BALLS) {
          const dropped = seqs.slice(0, seqs.length - MAX_STORED_BALLS);
          for (const seq of dropped) delete balls[seq];
          seqs = seqs.slice(dropped.length);
        }
      }

      return {
        balls,
        pendingCommentary: pendingChanged ? pendingCommentary : state.pendingCommentary,
        seqs,
        score,
        pulseSeq: live && newest ? newest.seq : state.pulseSeq,
      };
    }),

  applyCommentary: (seq, text, status) =>
    set((state) => {
      const existing = state.balls[seq];
      if (!existing) {
        // Commentary arrived before its ball: buffer briefly (bounded) so it attaches when the ball lands.
        // Never creates a ghost delivery row.
        const current = state.pendingCommentary[seq];
        if (current?.status === "ready" && status !== "ready") return state;
        const pendingCommentary = { ...state.pendingCommentary, [seq]: { text, status } };
        const keys = Object.keys(pendingCommentary);
        if (keys.length > MAX_PENDING_COMMENTARY) {
          const oldest = keys.map(Number).sort((a, b) => a - b)[0];
          if (oldest !== undefined) delete pendingCommentary[oldest];
        }
        return { pendingCommentary };
      }
      if (existing.commentaryStatus === "ready" && status !== "ready") return state;
      return {
        balls: {
          ...state.balls,
          [seq]: { ...existing, commentary: text ?? existing.commentary, commentaryStatus: status },
        },
      };
    }),

  addInningsSummary: (summary) =>
    set((state) => ({
      inningsSummaries: {
        ...state.inningsSummaries,
        [inningsKey(summary.cycle, summary.innings)]: summary.text,
      },
    })),

  setEarlier: (patch) => set(patch),
}));
