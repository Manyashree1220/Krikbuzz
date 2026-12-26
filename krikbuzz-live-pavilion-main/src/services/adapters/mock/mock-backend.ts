import type { Bucket } from "@/contracts/api.types";
import type { MatchSocket } from "@/contracts/events.types";
import { scoreCall } from "@/lib/cricket";
import { ApiError } from "@/lib/errors";

import { MOCK_ABUSIVE_WORDS, MOCK_CHAT_LINES, MOCK_FANS, MOCK_TEAMS, mockCommentary } from "./mock-data";

/**
 * DEVELOPMENT PREVIEW ONLY — an in-browser stand-in for the Antigravity backend.
 *
 * It speaks the PROPOSED wire format (plain JSON-shaped objects and JSON socket frames)
 * so the same validation, mapping and sequencing code runs in preview and in production.
 * It is loaded only by `mock-adapter.ts`, which is only imported in development builds.
 */

const BALL_INTERVAL_MS = 3600;
const OVERS_PER_INNINGS = 20;
const USERS_KEY = "krikbuzz.mock.users";

interface MockUser {
  id: string;
  name: string;
  email: string;
  password: string;
  role: "fan" | "admin";
}

interface WireScore {
  seq: number;
  cycle: number;
  innings: number;
  battingTeamId: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  batter: string;
  bowler: string;
  target: number | null;
}

interface WireBall {
  type: "ball";
  seq: number;
  cycle: number;
  innings: number;
  over: number;
  ball: number;
  batter: string;
  bowler: string;
  runs: number;
  batterRuns: number;
  extra: string | null;
  legal: boolean;
  wicket: { kind: string; playerOut: string } | null;
  commentary: string | null;
  commentaryStatus: "pending" | "ready" | "failed";
  timestamp: string;
  score: WireScore;
}

interface WirePrediction {
  cycle: number;
  innings: number;
  over: number;
  bucket: Bucket;
  status: "confirmed" | "scored";
  actualRuns: number | null;
  points: number | null;
  outcome: string | null;
}

interface Standing {
  userId: string;
  name: string;
  points: number;
  correct: number;
  recent: string[];
}

interface WireChat {
  id: string;
  userId: string;
  name: string;
  text: string;
  timestamp: string;
}

type Outcome =
  | { kind: "runs"; runs: number }
  | { kind: "wicket" }
  | { kind: "wide" }
  | { kind: "no-ball" };

const OUTCOME_TABLE: [number, Outcome][] = [
  [33, { kind: "runs", runs: 0 }],
  [31, { kind: "runs", runs: 1 }],
  [8, { kind: "runs", runs: 2 }],
  [1, { kind: "runs", runs: 3 }],
  [11, { kind: "runs", runs: 4 }],
  [5, { kind: "runs", runs: 6 }],
  [4.5, { kind: "wicket" }],
  [3.5, { kind: "wide" }],
  [1, { kind: "no-ball" }],
];
const OUTCOME_TOTAL = OUTCOME_TABLE.reduce((sum, [weight]) => sum + weight, 0);

function pickOutcome(): Outcome {
  let roll = Math.random() * OUTCOME_TOTAL;
  for (const [weight, outcome] of OUTCOME_TABLE) {
    roll -= weight;
    if (roll <= 0) return outcome;
  }
  return { kind: "runs", runs: 0 };
}

const at = <T>(list: readonly T[], index: number): T => list[((index % list.length) + list.length) % list.length] as T;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const predictionKey = (cycle: number, innings: number, over: number) => `${cycle}:${innings}:${over}`;

class MockSocket implements MatchSocket {
  onopen: (() => void) | null = null;
  onmessage: ((data: unknown) => void) | null = null;
  onclose: (() => void) | null = null;
  closed = false;

  constructor(private readonly detach: (socket: MockSocket) => void) {}

  send(event: object): void {
    if (!this.closed) this.onmessage?.(JSON.stringify(event));
  }

  /** Server-side drop. */
  drop(): void {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.();
  }

  close(): void {
    this.closed = true;
    this.detach(this);
  }
}

export class MockBackend {
  private balls: WireBall[] = [];
  private seq = 0;
  private cycle = 0;
  private innings = 1;
  private battingIndex = 0;
  private runs = 0;
  private wickets = 0;
  private legalBalls = 0;
  private target: number | null = null;
  private striker = 0;
  private nonStriker = 1;
  private nextBatter = 2;
  private bowler = 6;
  private overRuns = 0;

  private sockets = new Set<MockSocket>();
  private droppedUntil = 0;
  private skipNext = false;

  private users = new Map<string, MockUser>();
  private predictions = new Map<string, Map<string, WirePrediction>>();
  private standings = new Map<string, Standing>();
  private chat: WireChat[] = [];
  private chatTimes = new Map<string, number[]>();
  private chatCounter = 0;

  constructor() {
    this.loadUsers();
    MOCK_FANS.forEach((name, index) => {
      this.standings.set(`mock-fan-${index}`, { userId: `mock-fan-${index}`, name, points: 0, correct: 0, recent: [] });
    });

    // Start mid-innings so the preview opens on a match in progress.
    const start = Date.now();
    const warmup = 52;
    for (let i = 0; i < warmup; i += 1) this.bowl(false, start - (warmup - i) * BALL_INTERVAL_MS);

    MOCK_CHAT_LINES.slice(0, 4).forEach((text, index) => {
      this.pushChat(`mock-fan-${index}`, at(MOCK_FANS, index), text, start - (4 - index) * 42_000, false);
    });

    setInterval(() => this.bowl(true, Date.now()), BALL_INTERVAL_MS);
    setInterval(() => {
      const index = Math.floor(Math.random() * MOCK_FANS.length);
      const text = at(MOCK_CHAT_LINES, Math.floor(Math.random() * MOCK_CHAT_LINES.length));
      this.pushChat(`mock-fan-${index}`, at(MOCK_FANS, index), text, Date.now(), true);
    }, 23_000);
  }

  // ───────────── simulation ─────────────

  private get battingTeam() {
    return MOCK_TEAMS[this.battingIndex === 0 ? 0 : 1];
  }
  private get bowlingTeam() {
    return MOCK_TEAMS[this.battingIndex === 0 ? 1 : 0];
  }

  private bowl(live: boolean, timestamp: number): void {
    const outcome = pickOutcome();
    const batter = at(this.battingTeam.players, this.striker);
    const bowler = at(this.bowlingTeam.players, this.bowler);
    const over = Math.floor(this.legalBalls / 6) + 1;
    const ball = (this.legalBalls % 6) + 1;

    let runs = 0;
    let batterRuns = 0;
    let extra: string | null = null;
    let wicket: WireBall["wicket"] = null;
    let kind: Parameters<typeof mockCommentary>[0] = "dot";

    if (outcome.kind === "runs") {
      runs = batterRuns = outcome.runs;
      kind = runs === 0 ? "dot" : runs === 4 ? "four" : runs === 6 ? "six" : "run";
    } else if (outcome.kind === "wicket") {
      wicket = { kind: at(["bowled", "caught", "lbw"], this.seq), playerOut: batter };
      kind = "wicket";
    } else {
      runs = 1;
      extra = outcome.kind;
      kind = outcome.kind;
    }

    const legal = extra === null;
    this.runs += runs;
    this.overRuns += runs;
    if (wicket) this.wickets += 1;
    if (legal) this.legalBalls += 1;
    this.seq += 1;

    const commentaryText = mockCommentary(kind, batter, bowler, runs);
    const record: WireBall = {
      type: "ball",
      seq: this.seq,
      cycle: this.cycle,
      innings: this.innings,
      over,
      ball,
      batter,
      bowler,
      runs,
      batterRuns,
      extra,
      legal,
      wicket,
      commentary: live ? null : commentaryText,
      commentaryStatus: live ? "pending" : "ready",
      timestamp: new Date(timestamp).toISOString(),
      score: {
        seq: this.seq,
        cycle: this.cycle,
        innings: this.innings,
        battingTeamId: this.battingTeam.id,
        runs: this.runs,
        wickets: this.wickets,
        legalBalls: this.legalBalls,
        batter,
        bowler,
        target: this.target,
      },
    };

    // Strike, bowler and batter changes take effect for the next delivery.
    if (wicket) {
      this.striker = this.nextBatter;
      this.nextBatter += 1;
    } else if (batterRuns % 2 === 1) {
      [this.striker, this.nonStriker] = [this.nonStriker, this.striker];
    }
    const overComplete = legal && this.legalBalls % 6 === 0;
    if (overComplete) {
      [this.striker, this.nonStriker] = [this.nonStriker, this.striker];
      this.bowler = 6 + ((this.bowler - 6 + 1) % 5);
    }

    this.balls.push(record);
    if (this.balls.length > 2000) this.balls.splice(0, this.balls.length - 2000);

    if (live) {
      if (this.skipNext) this.skipNext = false;
      else this.broadcast({ ...record });

      // Commentary is generated after the delivery, and occasionally fails.
      const seq = record.seq;
      setTimeout(
        () => {
          if (Math.random() < 0.06) {
            record.commentaryStatus = "failed";
            this.broadcast({ type: "commentary", seq, status: "failed" });
          } else {
            record.commentary = commentaryText;
            record.commentaryStatus = "ready";
            this.broadcast({ type: "commentary", seq, commentary: commentaryText });
          }
        },
        900 + Math.random() * 1600,
      );
    }

    if (overComplete) this.completeOver(over, live);

    const allOut = this.wickets >= 10;
    const oversDone = this.legalBalls >= OVERS_PER_INNINGS * 6;
    const chased = this.target !== null && this.runs >= this.target;
    if (allOut || oversDone || chased) this.endInnings(live);
  }

  private completeOver(over: number, live: boolean): void {
    const actualRuns = this.overRuns;
    this.overRuns = 0;
    const key = predictionKey(this.cycle, this.innings, over);

    for (const [userId, mine] of this.predictions) {
      const prediction = mine.get(key);
      if (!prediction || prediction.status === "scored") continue;
      const { points, outcome } = scoreCall(prediction.bucket, actualRuns);
      Object.assign(prediction, { status: "scored", actualRuns, points, outcome });
      const standing = this.standings.get(userId);
      if (standing) this.award(standing, points, outcome);
      if (live) this.broadcast({ type: "prediction_result", userId, prediction: { ...prediction } });
    }

    // Preview fans make calls too, so the leaderboard has movement to show.
    MOCK_FANS.forEach((_, index) => {
      const standing = this.standings.get(`mock-fan-${index}`);
      if (!standing || Math.random() < 0.35) return;
      const { points, outcome } = scoreCall(at<Bucket>(["0-5", "6-10", "11+"], Math.floor(Math.random() * 3)), actualRuns);
      this.award(standing, points, outcome);
    });
    if (live) {
      this.broadcast({ type: "leaderboard_updated" });
      this.broadcast({ type: "prediction_state" });
    }
  }

  private award(standing: Standing, points: number, outcome: string): void {
    standing.points += points;
    if (outcome === "correct") standing.correct += 1;
    standing.recent = [...standing.recent, outcome].slice(-5);
  }

  private endInnings(live: boolean): void {
    const team = this.battingTeam;
    const text = `${team.name} finish on ${this.runs}/${this.wickets} from ${Math.floor(this.legalBalls / 6)}.${this.legalBalls % 6} overs.`;
    if (live) this.broadcast({ type: "innings_summary", cycle: this.cycle, innings: this.innings, text });

    if (this.innings === 1) {
      this.target = this.runs + 1;
      this.innings = 2;
      this.battingIndex = this.battingIndex === 0 ? 1 : 0;
    } else {
      // The demo loops: a new cycle starts with the batting order swapped.
      this.cycle += 1;
      this.innings = 1;
      this.target = null;
    }
    this.runs = 0;
    this.wickets = 0;
    this.legalBalls = 0;
    this.overRuns = 0;
    this.striker = 0;
    this.nonStriker = 1;
    this.nextBatter = 2;
    this.bowler = 6;
    if (live) this.broadcast({ type: "prediction_state" });
  }

  private broadcast(event: object): void {
    for (const socket of this.sockets) socket.send(event);
  }

  // ───────────── transport ─────────────

  private get down(): boolean {
    return Date.now() < this.droppedUntil;
  }

  private async rest(): Promise<void> {
    await wait(180 + Math.random() * 260);
    if (this.down) throw new ApiError({ kind: "network", message: "Preview outage in progress.", outcomeUnknown: true });
  }

  openSocket(since: number): MatchSocket {
    const socket = new MockSocket((s) => this.sockets.delete(s));
    setTimeout(() => {
      if (socket.closed) return;
      if (this.down) {
        socket.drop();
        return;
      }
      socket.onopen?.();
      for (const ball of this.balls) if (ball.seq > since) socket.send({ ...ball });
      socket.send({ type: "replay_complete", lastSeq: this.seq });
      this.sockets.add(socket);
    }, 220);
    return socket;
  }

  /** Dev control: drop every socket and refuse traffic for `ms`. The simulation keeps running. */
  dropConnection(ms: number): void {
    this.droppedUntil = Date.now() + ms;
    const open = [...this.sockets];
    this.sockets.clear();
    for (const socket of open) socket.drop();
  }

  /** Dev control: the next delivery is not pushed over the socket, forcing REST gap recovery. */
  skipNextDelivery(): void {
    this.skipNext = true;
  }

  // ───────────── auth ─────────────

  private loadUsers(): void {
    const seed: MockUser[] = [
      { id: "mock-user-fan", name: "Preview Fan", email: "fan@krikbuzz.dev", password: "pavilion123", role: "fan" },
      { id: "mock-user-admin", name: "Preview Admin", email: "admin@krikbuzz.dev", password: "pavilion123", role: "admin" },
    ];
    let stored: MockUser[] = [];
    try {
      stored = JSON.parse(window.sessionStorage.getItem(USERS_KEY) ?? "[]") as MockUser[];
    } catch {
      stored = [];
    }
    for (const user of [...seed, ...stored]) this.users.set(user.email.toLowerCase(), user);
  }

  private saveUsers(): void {
    try {
      const custom = [...this.users.values()].filter((u) => !u.id.startsWith("mock-user-"));
      window.sessionStorage.setItem(USERS_KEY, JSON.stringify(custom));
    } catch {
      // Preview accounts simply do not survive a reload when storage is unavailable.
    }
  }

  private session(user: MockUser) {
    return {
      token: `mock-token.${user.id}`,
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
    };
  }

  private userFor(token: string | null): MockUser | null {
    if (!token?.startsWith("mock-token.")) return null;
    const id = token.slice("mock-token.".length);
    return [...this.users.values()].find((user) => user.id === id) ?? null;
  }

  /** Mirrors the real client: a rejected token throws a 401. */
  private requireUser(token: string | null): MockUser {
    const user = this.userFor(token);
    if (!user) throw new ApiError({ kind: "http", status: 401, message: "Your session has expired." });
    return user;
  }

  async signup(input: { email: string; password: string; name: string }) {
    await this.rest();
    const email = input.email.trim().toLowerCase();
    if (this.users.has(email)) {
      throw new ApiError({ kind: "http", status: 409, message: "An account with this email already exists." });
    }
    const user: MockUser = { id: `fan-${Date.now().toString(36)}`, name: input.name.trim(), email, password: input.password, role: "fan" };
    this.users.set(email, user);
    this.saveUsers();
    return this.session(user);
  }

  async login(input: { email: string; password: string }) {
    await this.rest();
    const user = this.users.get(input.email.trim().toLowerCase());
    if (!user || user.password !== input.password) {
      throw new ApiError({ kind: "http", status: 401, message: "Invalid email or password." });
    }
    return this.session(user);
  }

  // ───────────── reads ─────────────

  async matches() {
    await this.rest();
    return {
      matches: [
        {
          id: "demo",
          title: `${MOCK_TEAMS[0].name} v ${MOCK_TEAMS[1].name}`,
          status: "live",
          isDemo: true,
          format: "T20",
          venue: "Pavilion Oval",
          oversPerInnings: OVERS_PER_INNINGS,
          teams: MOCK_TEAMS.map(({ id, name, shortName }) => ({ id, name, shortName })),
          snapshot: this.balls.length > 0 ? { ...(this.balls[this.balls.length - 1] as WireBall).score } : null,
        },
      ],
    };
  }

  async ballsSince(since: number) {
    await this.rest();
    return { balls: this.balls.filter((ball) => ball.seq > since).map((ball) => ({ ...ball })) };
  }

  async predictionState(token: string | null) {
    await this.rest();
    const user = this.userFor(token);
    const over = Math.floor(this.legalBalls / 6) + 2;
    return {
      target: over <= OVERS_PER_INNINGS ? { cycle: this.cycle, innings: this.innings, over, status: "open" } : null,
      mine: user ? [...(this.predictions.get(user.id)?.values() ?? [])].map((p) => ({ ...p })) : [],
    };
  }

  async predict(token: string | null, input: { innings: number; over: number; bucket: Bucket }) {
    await this.rest();
    const user = this.requireUser(token);
    const currentOver = Math.floor(this.legalBalls / 6) + 1;
    if (input.innings !== this.innings || input.over <= currentOver) {
      throw new ApiError({ kind: "http", status: 410, code: "over_started", message: "This over has started." });
    }
    const mine = this.predictions.get(user.id) ?? new Map<string, WirePrediction>();
    this.predictions.set(user.id, mine);
    const key = predictionKey(this.cycle, input.innings, input.over);
    if (mine.has(key)) {
      throw new ApiError({ kind: "http", status: 409, code: "duplicate", message: "You've already called this over." });
    }
    const prediction: WirePrediction = {
      cycle: this.cycle,
      innings: input.innings,
      over: input.over,
      bucket: input.bucket,
      status: "confirmed",
      actualRuns: null,
      points: null,
      outcome: null,
    };
    mine.set(key, prediction);
    if (!this.standings.has(user.id)) {
      this.standings.set(user.id, { userId: user.id, name: user.name, points: 0, correct: 0, recent: [] });
    }
    return { prediction: { ...prediction } };
  }

  async leaderboard(token: string | null) {
    await this.rest();
    const ranked = [...this.standings.values()]
      .filter((s) => s.points > 0 || !s.userId.startsWith("mock-fan-"))
      .sort((a, b) => b.points - a.points || b.correct - a.correct || a.name.localeCompare(b.name))
      .map((standing, index) => ({ rank: index + 1, ...standing }));
    const me = this.userFor(token);
    const mine = me ? ranked.find((entry) => entry.userId === me.id) : undefined;
    return { entries: ranked, me: mine ? { rank: mine.rank, points: mine.points } : null };
  }

  // ───────────── chat ─────────────

  private pushChat(userId: string, name: string, text: string, timestamp: number, live: boolean): WireChat {
    this.chatCounter += 1;
    const message: WireChat = { id: `msg-${this.chatCounter}`, userId, name, text, timestamp: new Date(timestamp).toISOString() };
    this.chat.push(message);
    if (this.chat.length > 200) this.chat.shift();
    if (live) this.broadcast({ type: "chat", message });
    return message;
  }

  async chatHistory() {
    await this.rest();
    return { messages: this.chat.slice(-50) };
  }

  async postChat(token: string | null, text: string) {
    await this.rest();
    const user = this.requireUser(token);
    const lower = text.toLowerCase();
    if (MOCK_ABUSIVE_WORDS.some((word) => lower.includes(word))) {
      throw new ApiError({ kind: "http", status: 422, message: "Message rejected by moderation." });
    }
    const now = Date.now();
    const recent = (this.chatTimes.get(user.id) ?? []).filter((time) => now - time < 10_000);
    if (recent.length >= 5) {
      const retryAfterSeconds = Math.max(1, Math.ceil((10_000 - (now - (recent[0] ?? now))) / 1000));
      throw new ApiError({ kind: "http", status: 429, message: "Too many messages.", retryAfterSeconds });
    }
    this.chatTimes.set(user.id, [...recent, now]);
    return { message: this.pushChat(user.id, user.name, text, now, true) };
  }

  // ───────────── ask ─────────────

  private inningsBalls(): WireBall[] {
    return this.balls.filter((ball) => ball.cycle === this.cycle && ball.innings === this.innings);
  }

  async ask(question: string) {
    await wait(900 + Math.random() * 700);
    if (this.down) throw new ApiError({ kind: "network", message: "Preview outage in progress." });
    const q = question.toLowerCase();
    const balls = this.inningsBalls();
    const snapshotSeq = this.seq;
    const team = this.battingTeam.name;
    const overs = `${Math.floor(this.legalBalls / 6)}.${this.legalBalls % 6}`;

    const tally = (value: (ball: WireBall) => number) => {
      const totals = new Map<string, number>();
      for (const ball of balls) totals.set(ball.batter, (totals.get(ball.batter) ?? 0) + value(ball));
      return [...totals.entries()].sort((a, b) => b[1] - a[1])[0] ?? null;
    };

    let answer: string | null = null;
    if (/top scorer|most runs|highest scor/.test(q)) {
      const top = tally((ball) => ball.batterRuns);
      answer = top ? `${top[0]} is the top scorer in this innings with ${top[1]} runs.` : "No runs have been scored in this innings yet.";
    } else if (/last over|previous over/.test(q)) {
      const lastComplete = Math.floor(this.legalBalls / 6);
      const over = balls.filter((ball) => ball.over === lastComplete);
      answer =
        lastComplete === 0 || over.length === 0
          ? "No over has been completed in this innings yet."
          : `Over ${lastComplete} went for ${over.reduce((sum, ball) => sum + ball.runs, 0)} runs with ${over.filter((ball) => ball.wicket).length} wickets, bowled by ${over[0]?.bowler ?? "the bowler"}.`;
    } else if (/wicket/.test(q)) {
      answer = `${team} have lost ${this.wickets} wickets after ${overs} overs.`;
    } else if (/run rate|crr/.test(q)) {
      answer =
        this.legalBalls === 0
          ? "The run rate isn't available until a legal delivery has been bowled."
          : `The current run rate is ${((this.runs * 6) / this.legalBalls).toFixed(2)} — ${this.runs} runs from ${overs} overs.`;
    } else if (/boundar|fours|sixes/.test(q)) {
      const top = tally((ball) => (ball.batterRuns === 4 || ball.batterRuns === 6 ? 1 : 0));
      answer = top && top[1] > 0 ? `${top[0]} has hit the most boundaries in this innings: ${top[1]}.` : "No boundaries have been hit in this innings yet.";
    } else if (/score|total/.test(q)) {
      answer = `${team} are ${this.runs}/${this.wickets} after ${overs} overs.`;
    }

    if (answer === null) {
      return {
        answer: "I can only answer from this match's ball-by-ball data — scores, wickets, overs, run rate and boundaries.",
        supported: false,
        snapshotSeq,
      };
    }
    return { answer, supported: true, snapshotSeq };
  }

  async simulate(token: string | null) {
    await this.rest();
    const user = this.requireUser(token);
    if (user.role !== "admin") throw new ApiError({ kind: "http", status: 403, message: "Admin access required." });
  }
}
