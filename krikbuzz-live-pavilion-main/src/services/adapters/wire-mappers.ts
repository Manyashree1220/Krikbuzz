import type {
  AskAnswer,
  AuthSession,
  Ball,
  ChatMessage,
  CommentaryStatus,
  ExtraType,
  Leaderboard,
  LeaderboardEntry,
  Match,
  MatchStatus,
  Prediction,
  PredictionOutcome,
  PredictionState,
  ScoreSnapshot,
  User,
} from "@/contracts/api.types";
import type { RealtimeEvent } from "@/contracts/events.types";
import {
  wireAskSchema,
  wireAuthSchema,
  wireBallSchema,
  wireBallsSchema,
  wireChatEventSchema,
  wireChatHistorySchema,
  wireChatMessageSchema,
  wireCommentaryEventSchema,
  wireErrorEventSchema,
  wireEventEnvelopeSchema,
  wireInningsSummaryEventSchema,
  wireLeaderboardSchema,
  wireMatchesSchema,
  wirePredictionResultEventSchema,
  wirePredictionSchema,
  wirePredictionStateSchema,
  wireReplayCompleteSchema,
  wireSingleMatchSchema,
  wireUserSchema,
  type WireBall,
  type WireChatMessage,
  type WireMatch,
  type WirePrediction,
  type WireScore,
  type WireUser,
} from "@/contracts/schemas";
import { isLegalDelivery } from "@/lib/cricket";
import { ApiError } from "@/lib/errors";

/**
 * Wire → domain translation. Every assumption about an unconfirmed backend field lives
 * in this file (and in `schemas.ts`); nothing else in the app reads raw payloads.
 */

function toIso(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function invalid(what: string): ApiError {
  return new ApiError({ kind: "validation", message: `Unexpected ${what} payload from the match server.` });
}

export function mapUser(wire: WireUser): User {
  return {
    id: String(wire.id),
    name: wire.name?.trim() || wire.email?.split("@")[0] || "Fan",
    email: wire.email ?? null,
    // The role is display-only. Authorisation is always enforced by the server.
    role: wire.role === "admin" ? "admin" : "fan",
  };
}

export function parseUserResponse(payload: unknown): User {
  const candidate =
    payload && typeof payload === "object" && "user" in payload
      ? (payload as { user: unknown }).user
      : payload;
  const parsed = wireUserSchema.safeParse(candidate);
  if (!parsed.success) throw invalid("user");
  return mapUser(parsed.data);
}

export function parseAuth(payload: unknown): AuthSession {
  const parsed = wireAuthSchema.safeParse(payload);
  if (!parsed.success) throw invalid("authentication");
  return { token: parsed.data.token, user: mapUser(parsed.data.user) };
}

function mapScore(wire: WireScore, fallback: { seq: number; cycle: number; innings: number }): ScoreSnapshot {
  return {
    seq: wire.seq ?? fallback.seq,
    cycle: wire.cycle ?? fallback.cycle,
    innings: wire.innings ?? fallback.innings,
    battingTeamId: wire.battingTeamId === null || wire.battingTeamId === undefined ? null : String(wire.battingTeamId),
    runs: wire.runs,
    wickets: wire.wickets,
    legalBalls: wire.legalBalls,
    batter: wire.batter ?? null,
    bowler: wire.bowler ?? null,
    target: wire.target ?? null,
  };
}

function mapStatus(status: string | undefined): MatchStatus {
  switch (status?.toLowerCase()) {
    case "live":
    case "in_progress":
      return "live";
    case "upcoming":
    case "scheduled":
      return "upcoming";
    case "completed":
    case "finished":
      return "completed";
    default:
      return "unknown";
  }
}

function shortNameFor(name: string): string {
  const words = name.trim().split(/\s+/);
  const letters = words.length > 1 ? words.map((w) => w[0] ?? "").join("") : name.slice(0, 3);
  return letters.toUpperCase().slice(0, 4);
}

export function mapMatch(wire: WireMatch): Match {
  const id = String(wire.id);
  const teams =
    wire.teams && wire.teams.length > 0
      ? wire.teams.map((team) => ({
          id: String(team.id),
          name: team.name,
          shortName: team.shortName?.trim() || shortNameFor(team.name),
        }))
      : [
          ...(wire.homeTeam
            ? [{ id: "home", name: wire.homeTeam, shortName: shortNameFor(wire.homeTeam) }]
            : []),
          ...(wire.awayTeam
            ? [{ id: "away", name: wire.awayTeam, shortName: shortNameFor(wire.awayTeam) }]
            : []),
        ];
  const title =
    wire.title ??
    wire.name ??
    (teams.length === 2 ? teams.map((t) => t.name).join(" v ") : `Match ${id}`);

  const hasFlatSnapshot =
    wire.totalRuns !== undefined &&
    wire.totalWickets !== undefined &&
    wire.legalBalls !== undefined;

  const snapshot: ScoreSnapshot | null = wire.snapshot
    ? mapScore(wire.snapshot, {
        seq: wire.lastSeq ?? 0,
        cycle: wire.currentCycle ?? 0,
        innings: wire.currentInnings ?? 1,
      })
    : hasFlatSnapshot
      ? {
          seq: wire.lastSeq ?? 0,
          cycle: wire.currentCycle ?? 1,
          innings: wire.currentInnings ?? 1,
          battingTeamId:
            teams.length === 2 ? ((wire.currentInnings ?? 1) === 2 ? teams[1]!.id : teams[0]!.id) : null,
          runs: wire.totalRuns!,
          wickets: wire.totalWickets!,
          legalBalls: wire.legalBalls!,
          batter: null,
          bowler: null,
          target: null,
        }
      : null;

  return {
    id,
    title,
    status: mapStatus(wire.status),
    isDemo: wire.isDemo ?? id === "demo",
    format: wire.format ?? (hasFlatSnapshot ? "T20" : null),
    venue: wire.venue ?? null,
    teams,
    oversPerInnings: wire.oversPerInnings ?? (hasFlatSnapshot ? 20 : null),
    snapshot,
  };
}

export function parseMatch(payload: unknown): Match {
  const parsed = wireSingleMatchSchema.safeParse(payload);
  if (!parsed.success) throw invalid("match");
  const data = "match" in parsed.data ? parsed.data.match : parsed.data;
  return mapMatch(data);
}

export function parseMatches(payload: unknown): Match[] {
  const parsed = wireMatchesSchema.safeParse(payload);
  if (!parsed.success) throw invalid("matches");
  const list = Array.isArray(parsed.data) ? parsed.data : parsed.data.matches;
  return list.map(mapMatch);
}

function mapExtra(extra: string | null | undefined): ExtraType | null {
  switch (extra?.toLowerCase().replace(/[\s_]/g, "-")) {
    case "wide":
    case "wd":
      return "wide";
    case "no-ball":
    case "noball":
    case "nb":
      return "no-ball";
    case "bye":
    case "b":
      return "bye";
    case "leg-bye":
    case "legbye":
    case "lb":
      return "leg-bye";
    default:
      return null;
  }
}

export function mapCommentaryStatus(
  text: string | null | undefined,
  status: string | undefined,
  origin: "live" | "history",
): CommentaryStatus {
  if (text && text.trim() !== "") return "ready";
  if (status === "pending") return "pending";
  if (status === "failed" || status === "unavailable") return "unavailable";
  // A delivery that just happened is still waiting for its commentary; an old delivery
  // without text will not receive any.
  return origin === "live" ? "pending" : "unavailable";
}

export function mapBall(wire: WireBall, origin: "live" | "history"): Ball {
  const isBackendShape =
    wire.ballInOver !== undefined ||
    wire.overNumber !== undefined ||
    wire.extraType !== undefined ||
    wire.totalRuns !== undefined;

  const extra = mapExtra(wire.extra ?? (wire.extraType === "NONE" ? null : wire.extraType));
  const cycle = wire.cycle ?? wire.score?.cycle ?? 0;
  const innings = wire.innings ?? wire.score?.innings ?? 1;

  // Backend uses 0-based `over` (0..19). Frontend domain model uses 1-based `over` (1..20).
  const rawOver = wire.over ?? wire.overNumber ?? 0;
  const over = isBackendShape ? rawOver + 1 : rawOver;
  const ballNumber = wire.ballInOver ?? wire.ball ?? 0;

  // Backend `runs` is bat runs, `totalRuns` is total team runs incl. extras.
  const totalRuns = wire.totalRuns ?? wire.runs;
  const batterRuns =
    wire.batterRuns ??
    (wire.totalRuns !== undefined
      ? wire.runs
      : extra === null
        ? wire.runs
        : extra === "no-ball"
          ? Math.max(0, wire.runs - 1)
          : 0);

  const wicket =
    wire.wicket === true
      ? { kind: null, playerOut: null }
      : wire.wicket && typeof wire.wicket === "object"
        ? { kind: wire.wicket.kind ?? null, playerOut: wire.wicket.playerOut ?? null }
        : null;
  const commentary = wire.commentary?.trim() ? wire.commentary.trim() : null;
  return {
    seq: wire.seq,
    cycle,
    innings,
    over,
    ball: ballNumber,
    batter: wire.batter ?? wire.score?.batter ?? null,
    bowler: wire.bowler ?? wire.score?.bowler ?? null,
    runs: totalRuns,
    batterRuns,
    extra,
    legal: wire.legal ?? isLegalDelivery(extra),
    wicket,
    commentary,
    commentaryStatus: mapCommentaryStatus(commentary, wire.commentaryStatus, origin),
    timestamp: toIso(wire.createdAt ?? wire.timestamp),
    score: wire.score ? mapScore(wire.score, { seq: wire.seq, cycle, innings }) : null,
  };
}

/** Invalid individual balls are dropped (and reported) rather than failing the whole page of history. */
export function parseBalls(payload: unknown, origin: "live" | "history"): Ball[] {
  const parsed = wireBallsSchema.safeParse(payload);
  if (!parsed.success) throw invalid("ball history");
  const balls: Ball[] = [];
  for (const raw of parsed.data.balls) {
    const ball = wireBallSchema.safeParse(raw);
    if (ball.success) balls.push(mapBall(ball.data, origin));
    else if (import.meta.env.DEV) console.warn("[krikbuzz] dropped invalid ball", ball.error.issues);
  }
  return balls.sort((a, b) => a.seq - b.seq);
}

function mapOutcome(outcome: string | null | undefined): PredictionOutcome | null {
  return outcome === "correct" || outcome === "adjacent" || outcome === "incorrect" ? outcome : null;
}

export function mapPrediction(wire: WirePrediction, zeroBasedOver = false): Prediction {
  const isBackendShape =
    zeroBasedOver ||
    wire.pointsAwarded !== undefined ||
    wire.scoredAt !== undefined ||
    wire.id !== undefined ||
    wire.matchId !== undefined ||
    wire.createdAt !== undefined;
  const points = wire.pointsAwarded ?? wire.points ?? null;
  const outcome =
    mapOutcome(wire.outcome) ??
    (points === 10 ? "correct" : points === 3 ? "adjacent" : points === 0 ? "incorrect" : null);
  const scored =
    wire.status === "scored" ||
    (wire.scoredAt !== null && wire.scoredAt !== undefined) ||
    points !== null;
  return {
    cycle: wire.cycle ?? 0,
    innings: wire.innings,
    over: isBackendShape ? wire.over + 1 : wire.over,
    bucket: wire.bucket,
    status: scored ? "scored" : "confirmed",
    actualRuns: wire.actualRuns ?? null,
    points,
    outcome: scored ? outcome : null,
  };
}

export function parsePredictionState(payload: unknown, zeroBasedOvers = false): PredictionState {
  const parsed = wirePredictionStateSchema.safeParse(payload);
  if (!parsed.success) throw invalid("prediction state");
  const target = parsed.data.target;
  return {
    supported: true,
    target: target
      ? {
          cycle: target.cycle ?? 0,
          innings: target.innings,
          over: zeroBasedOvers ? target.over + 1 : target.over,
          status: target.status === "locked" ? "locked" : "open",
        }
      : null,
    mine: (parsed.data.mine ?? []).map((p) => mapPrediction(p, zeroBasedOvers)),
  };
}

/** Uses the server's copy when it sends one; otherwise the confirmed request is the record. */
export function parsePredictionResponse(
  payload: unknown,
  request: { innings: number; over: number; bucket: Prediction["bucket"] },
  zeroBasedOvers = false,
): Prediction {
  const candidate =
    payload && typeof payload === "object" && "prediction" in payload
      ? (payload as { prediction: unknown }).prediction
      : payload;
  const parsed = wirePredictionSchema.safeParse(candidate);
  if (parsed.success) return mapPrediction(parsed.data, zeroBasedOvers);
  return { cycle: 0, ...request, status: "confirmed", actualRuns: null, points: null, outcome: null };
}

export function parseLeaderboard(payload: unknown): Leaderboard {
  const parsed = wireLeaderboardSchema.safeParse(payload);
  if (!parsed.success) throw invalid("leaderboard");
  const data = parsed.data;
  const wireEntries = Array.isArray(data) ? data : (data.entries ?? data.leaderboard ?? []);
  const entries: LeaderboardEntry[] = wireEntries.map((entry) => ({
    rank: entry.rank,
    userId: String(entry.userId),
    name: entry.name,
    points: entry.totalPoints ?? entry.points ?? 0,
    correct: entry.correctPredictions ?? entry.correct ?? null,
    totalPredictions: entry.totalPredictions ?? null,
    recent: entry.recent
      ? entry.recent.map(mapOutcome).filter((o): o is PredictionOutcome => o !== null)
      : null,
  }));
  return { entries, me: Array.isArray(data) ? null : (data.me ?? null) };
}

export function mapChatMessage(wire: WireChatMessage): ChatMessage {
  return {
    id: String(wire.id),
    userId: wire.userId === null || wire.userId === undefined ? null : String(wire.userId),
    name: wire.name?.trim() || "Fan",
    text: wire.text,
    timestamp: toIso(wire.createdAt ?? wire.timestamp),
  };
}

export function parseChatHistory(payload: unknown): ChatMessage[] {
  const parsed = wireChatHistorySchema.safeParse(payload);
  if (!parsed.success) throw invalid("chat history");
  return (Array.isArray(parsed.data) ? parsed.data : parsed.data.messages).map(mapChatMessage);
}

/** The POST /chat response body is unconfirmed: accept `{ message }`, a bare message, or nothing. */
export function parseChatPostResponse(payload: unknown): ChatMessage | null {
  const candidate =
    payload && typeof payload === "object" && "message" in payload ? (payload as { message: unknown }).message : payload;
  const parsed = wireChatMessageSchema.safeParse(candidate);
  return parsed.success ? mapChatMessage(parsed.data) : null;
}

export function parseAsk(payload: unknown): AskAnswer {
  const parsed = wireAskSchema.safeParse(payload);
  if (!parsed.success) throw invalid("answer");
  const factsSeq =
    parsed.data.facts && typeof parsed.data.facts["lastSeq"] === "number"
      ? parsed.data.facts["lastSeq"]
      : null;
  return {
    answer: parsed.data.answer,
    supported: parsed.data.grounded ?? parsed.data.supported ?? null,
    snapshotSeq: parsed.data.snapshotSeq ?? factsSeq,
    intent: parsed.data.intent ?? null,
    provider: parsed.data.provider ?? null,
  };
}

/**
 * Validates one realtime frame. Returns null for frames that are malformed or of a type
 * this client does not know — they are ignored, never guessed at.
 */
export function parseRealtimeEvent(raw: unknown): RealtimeEvent | null {
  let payload: unknown = raw;
  if (typeof raw === "string") {
    try {
      payload = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  const envelope = wireEventEnvelopeSchema.safeParse(payload);
  if (!envelope.success) return null;

  switch (envelope.data.type) {
    case "ball": {
      const ball = wireBallSchema.safeParse(payload);
      return ball.success ? { type: "ball", ball: mapBall(ball.data, "live") } : null;
    }
    case "commentary": {
      const event = wireCommentaryEventSchema.safeParse(payload);
      if (!event.success) return null;
      const text = event.data.commentary?.trim() ? event.data.commentary.trim() : null;
      const status = text ? "ready" : event.data.status === "pending" ? "pending" : "unavailable";
      return { type: "commentary", seq: event.data.seq, text, status };
    }
    case "replay_complete": {
      const event = wireReplayCompleteSchema.safeParse(payload);
      return { type: "replay_complete", lastSeq: event.success ? (event.data.lastSeq ?? null) : null };
    }
    case "chat": {
      const event = wireChatEventSchema.safeParse(payload);
      if (event.success) return { type: "chat", message: mapChatMessage(event.data.message) };
      const flat = wireChatMessageSchema.safeParse(payload);
      return flat.success ? { type: "chat", message: mapChatMessage(flat.data) } : null;
    }
    case "leaderboard_updated":
      return { type: "leaderboard_updated" };
    case "prediction_state":
      return { type: "prediction_state" };
    case "prediction_result": {
      const event = wirePredictionResultEventSchema.safeParse(payload);
      if (!event.success) return null;
      const userId = event.data.userId;
      return {
        type: "prediction_result",
        userId: userId === null || userId === undefined ? null : String(userId),
        prediction: mapPrediction(event.data.prediction),
      };
    }
    case "innings_summary": {
      const event = wireInningsSummaryEventSchema.safeParse(payload);
      if (!event.success) return null;
      return {
        type: "innings_summary",
        summary: { cycle: event.data.cycle ?? 0, innings: event.data.innings, text: event.data.text },
      };
    }
    case "heartbeat":
    case "ping":
      return { type: "heartbeat" };
    case "error": {
      const event = wireErrorEventSchema.safeParse(payload);
      if (!event.success) return null;
      return { type: "error", code: event.data.code ?? null, message: event.data.message };
    }
    default:
      return null;
  }
}
