import { describe, expect, it, vi } from "vitest";

import { createLiveAdapter } from "@/services/adapters/live-adapter";
import { parseRealtimeEvent } from "@/services/adapters/wire-mappers";
import { createApiClient } from "@/services/api/client";

describe("live-adapter against exact backend contract shapes", () => {
  it("maps flat MatchDTO from GET /api/matches and GET /api/matches/:id", async () => {
    const matchDto = {
      id: "demo",
      name: "Mumbai Strikers vs Bengaluru Challengers (Live Demo)",
      status: "LIVE",
      currentCycle: 4,
      currentInnings: 1,
      homeTeam: "Mumbai Strikers",
      awayTeam: "Bengaluru Challengers",
      totalRuns: 34,
      totalWickets: 0,
      legalBalls: 18,
      overs: "3.0",
      runRate: 11.33,
      lastSeq: 1467,
      createdAt: "2026-12-26T11:29:15.636Z",
    };
    const fetchImpl = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith("/api/matches")) {
        return new Response(JSON.stringify({ matches: [matchDto] }), { status: 200 });
      }
      return new Response(JSON.stringify({ match: matchDto }), { status: 200 });
    });

    const adapter = createLiveAdapter({
      client: createApiClient({
        baseUrl: "http://localhost:4000",
        getToken: () => null,
        onUnauthorized: vi.fn(),
        fetchImpl: fetchImpl as typeof fetch,
      }),
      wsBaseUrl: "ws://localhost:4000",
      getToken: () => null,
    });

    const list = await adapter.listMatches();
    expect(list).toHaveLength(1);
    expect(list[0]?.snapshot).toMatchObject({
      seq: 1467,
      cycle: 4,
      innings: 1,
      runs: 34,
      wickets: 0,
      legalBalls: 18,
      battingTeamId: "home",
    });
    expect(list[0]?.teams).toHaveLength(2);

    const single = await adapter.getMatch("demo");
    expect(single.id).toBe("demo");
    expect(single.status).toBe("live");
  });

  it("maps backend BallDTO and WS ball events (0-based over, ballInOver, totalRuns, extraType)", async () => {
    const backendBall = {
      id: "uuid-1",
      matchId: "demo",
      seq: 1078,
      cycle: 4,
      innings: 1,
      over: 0,
      overNumber: 0,
      ballInOver: 3,
      batter: "V. Kohli",
      bowler: "J. Bumrah",
      runs: 4,
      extras: 1,
      totalRuns: 5,
      extraType: "NO_BALL",
      wicket: false,
      legal: false,
      commentary: "Cracked through cover off a no-ball!",
      createdAt: "2026-12-26T12:14:20.000Z",
    };
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ balls: [backendBall] }), { status: 200 }));

    const adapter = createLiveAdapter({
      client: createApiClient({
        baseUrl: "http://localhost:4000",
        getToken: () => null,
        onUnauthorized: vi.fn(),
        fetchImpl: fetchImpl as typeof fetch,
      }),
      wsBaseUrl: "ws://localhost:4000",
      getToken: () => null,
    });

    const balls = await adapter.getBalls("demo", 1077);
    expect(balls).toHaveLength(1);
    expect(balls[0]).toMatchObject({
      seq: 1078,
      cycle: 4,
      innings: 1,
      over: 1, // 0-based backend over 0 -> 1-based display Over 1
      ball: 3,
      runs: 5, // totalRuns (team)
      batterRuns: 4, // runs (bat)
      extra: "no-ball",
      legal: false,
      commentaryStatus: "ready",
      timestamp: "2026-12-26T12:14:20.000Z",
    });

    const wsEvent = parseRealtimeEvent(
      JSON.stringify({
        type: "ball",
        seq: 1079,
        cycle: 4,
        matchId: "demo",
        innings: 1,
        over: 1,
        ballInOver: 1,
        batter: "V. Kohli",
        bowler: "J. Bumrah",
        runs: 6,
        extras: 0,
        totalRuns: 6,
        wicket: false,
        legal: true,
        commentary: null,
      }),
    );
    expect(wsEvent?.type).toBe("ball");
    if (wsEvent?.type === "ball") {
      expect(wsEvent.ball.over).toBe(2);
      expect(wsEvent.ball.ball).toBe(1);
      expect(wsEvent.ball.commentaryStatus).toBe("pending");
    }
  });

  it("converts 1-based display over to 0-based backend over on prediction submit & read", async () => {
    const fetchImpl = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        expect(body).toEqual({ innings: 1, over: 4, bucket: "6-10" }); // Over 5 -> 4
        return new Response(
          JSON.stringify({
            prediction: {
              id: "p1",
              matchId: "demo",
              userId: "u1",
              cycle: 4,
              innings: 1,
              over: 4,
              bucket: "6-10",
              pointsAwarded: null,
              actualRuns: null,
              actualBucket: null,
              isCorrect: null,
              scoredAt: null,
              createdAt: "2026-12-26T12:14:20.000Z",
            },
          }),
          { status: 201 },
        );
      }
      expect(url).toContain("/api/matches/demo/predictions");
      return new Response(
        JSON.stringify({
          target: { cycle: 4, innings: 1, over: 4, status: "open" },
          mine: [
            {
              id: "p0",
              matchId: "demo",
              userId: "u1",
              cycle: 4,
              innings: 1,
              over: 3,
              bucket: "0-5",
              pointsAwarded: 10,
              actualRuns: 4,
              actualBucket: "0-5",
              isCorrect: true,
              scoredAt: "2026-12-26T12:12:00.000Z",
              createdAt: "2026-12-26T12:10:00.000Z",
            },
          ],
        }),
        { status: 200 },
      );
    });

    const adapter = createLiveAdapter({
      client: createApiClient({
        baseUrl: "http://localhost:4000",
        getToken: () => "jwt-token",
        onUnauthorized: vi.fn(),
        fetchImpl: fetchImpl as typeof fetch,
      }),
      wsBaseUrl: "ws://localhost:4000",
      getToken: () => "jwt-token",
    });

    const state = await adapter.getPredictionState("demo");
    expect(state.supported).toBe(true);
    expect(state.target?.over).toBe(5);
    expect(state.mine[0]).toMatchObject({
      over: 4,
      status: "scored",
      points: 10,
      outcome: "correct",
      actualRuns: 4,
    });

    const created = await adapter.submitPrediction("demo", { innings: 1, over: 5, bucket: "6-10" });
    expect(created).toMatchObject({
      over: 5,
      status: "confirmed",
      cycle: 4,
      bucket: "6-10",
    });
  });

  it("maps backend LeaderboardDTO, ChatHistory (createdAt), and AskResponseDTO", async () => {
    const fetchImpl = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("/leaderboard")) {
        return new Response(
          JSON.stringify({
            matchId: "demo",
            leaderboard: [
              {
                rank: 1,
                userId: "u1",
                name: "Alice",
                totalPoints: 13,
                correctPredictions: 1,
                totalPredictions: 2,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/chat")) {
        return new Response(
          JSON.stringify({
            messages: [
              {
                id: "m1",
                userId: "u1",
                name: "Alice",
                text: "What a shot!",
                createdAt: "2026-12-26T12:14:20.000Z",
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          answer: "V. Kohli is the top scorer with 18 run(s).",
          intent: "TOP_SCORER",
          grounded: true,
          provider: "deterministic-db",
          facts: { lastSeq: 1467 },
        }),
        { status: 200 },
      );
    });

    const adapter = createLiveAdapter({
      client: createApiClient({
        baseUrl: "http://localhost:4000",
        getToken: () => null,
        onUnauthorized: vi.fn(),
        fetchImpl: fetchImpl as typeof fetch,
      }),
      wsBaseUrl: "ws://localhost:4000",
      getToken: () => null,
    });

    const lb = await adapter.getLeaderboard("demo", undefined, 4);
    expect(lb.entries[0]).toMatchObject({
      rank: 1,
      name: "Alice",
      points: 13,
      correct: 1,
      totalPredictions: 2,
    });

    const chat = await adapter.getChatHistory("demo");
    expect(chat.supported).toBe(true);
    expect(chat.messages[0]?.timestamp).toBe("2026-12-26T12:14:20.000Z");

    const ask = await adapter.ask("demo", "Who is the top scorer?");
    expect(ask).toMatchObject({
      supported: true,
      intent: "TOP_SCORER",
      provider: "deterministic-db",
      snapshotSeq: 1467,
    });
  });

  it("reads retryAfterSeconds from backend error.details when header is missing", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "RATE_LIMIT_EXCEEDED",
            message: "Chat rate limit exceeded",
            details: { retryAfterSeconds: 6 },
          },
        }),
        { status: 429 },
      ),
    );
    const client = createApiClient({
      baseUrl: "http://localhost:4000",
      getToken: () => "tok",
      onUnauthorized: vi.fn(),
      fetchImpl: fetchImpl as typeof fetch,
    });
    await expect(
      client.request({ path: "/api/matches/demo/chat", method: "POST", body: { text: "hi" }, parse: (v) => v }),
    ).rejects.toMatchObject({ status: 429, retryAfterSeconds: 6 });
  });

  it("parses secret-free AI status from GET /api/ai/status", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          provider: "gemini",
          model: "gemini-3.5-flash-lite",
          configured: true,
          circuitBreaker: {
            state: "OPEN",
            reason: "DAILY_QUOTA_EXHAUSTED",
            openUntil: "2026-12-27T07:59:58.952Z",
          },
          commentaryQueue: {
            pending: 120,
            status: "delayed_quota",
            expectedDelaySeconds: 60000,
          },
        }),
        { status: 200 },
      ),
    );
    const adapter = createLiveAdapter({
      client: createApiClient({
        baseUrl: "http://localhost:4000",
        getToken: () => null,
        onUnauthorized: vi.fn(),
        fetchImpl: fetchImpl as typeof fetch,
      }),
      wsBaseUrl: "ws://localhost:4000",
      getToken: () => null,
    });
    const status = await adapter.getAiStatus?.();
    expect(status?.circuitBreaker.state).toBe("OPEN");
    expect(status?.commentaryQueue?.status).toBe("delayed_quota");
  });
});
