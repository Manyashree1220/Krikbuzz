import { z } from "zod";

/**
 * Runtime validation for everything that crosses the network.
 *
 * Schemas are deliberately tolerant about OPTIONAL fields (the backend contract is not
 * fully confirmed) and strict about the fields the UI cannot work without. Unknown keys
 * are ignored. See BACKEND_INTEGRATION.md for which fields are confirmed vs proposed.
 */

const isoOrEpoch = z.union([z.string(), z.number()]);

export const wireUserSchema = z.object({
  id: z.union([z.string(), z.number()]),
  name: z.string().optional(),
  email: z.string().optional(),
  role: z.string().optional(),
});

export const wireAuthSchema = z.object({
  token: z.string().min(1),
  user: wireUserSchema,
});

export const wireScoreSchema = z.object({
  seq: z.number().int().nonnegative().optional(),
  cycle: z.number().int().nonnegative().optional(),
  innings: z.number().int().positive().optional(),
  battingTeamId: z.union([z.string(), z.number()]).nullish(),
  runs: z.number().int().nonnegative(),
  wickets: z.number().int().nonnegative(),
  legalBalls: z.number().int().nonnegative(),
  batter: z.string().nullish(),
  bowler: z.string().nullish(),
  target: z.number().int().positive().nullish(),
});

export const wireTeamSchema = z.object({
  id: z.union([z.string(), z.number()]),
  name: z.string(),
  shortName: z.string().optional(),
});

export const wireMatchSchema = z.object({
  id: z.union([z.string(), z.number()]),
  title: z.string().optional(),
  name: z.string().optional(),
  status: z.string().optional(),
  isDemo: z.boolean().optional(),
  format: z.string().nullish(),
  venue: z.string().nullish(),
  teams: z.array(wireTeamSchema).optional(),
  oversPerInnings: z.number().int().positive().nullish(),
  snapshot: wireScoreSchema.nullish(),
  // Real backend flat MatchDTO fields
  homeTeam: z.string().optional(),
  awayTeam: z.string().optional(),
  currentCycle: z.number().int().positive().optional(),
  currentInnings: z.number().int().positive().optional(),
  totalRuns: z.number().int().nonnegative().optional(),
  totalWickets: z.number().int().nonnegative().optional(),
  legalBalls: z.number().int().nonnegative().optional(),
  overs: z.string().optional(),
  runRate: z.number().optional(),
  lastSeq: z.number().int().nonnegative().optional(),
  createdAt: isoOrEpoch.optional(),
});

export const wireSingleMatchSchema = z.union([
  z.object({ match: wireMatchSchema }),
  wireMatchSchema,
]);

/** GET /api/matches may return a bare array or `{ matches: [] }`. */
export const wireMatchesSchema = z.union([
  z.array(wireMatchSchema),
  z.object({ matches: z.array(wireMatchSchema) }),
]);

export const wireWicketSchema = z.union([
  z.boolean(),
  z.object({ kind: z.string().nullish(), playerOut: z.string().nullish() }),
]);

export const wireBallSchema = z
  .object({
    seq: z.number().int().nonnegative(),
    cycle: z.number().int().nonnegative().optional(),
    innings: z.number().int().positive().optional(),
    over: z.number().int().nonnegative().optional(),
    overNumber: z.number().int().nonnegative().optional(),
    ball: z.number().int().nonnegative().optional(),
    ballInOver: z.number().int().nonnegative().optional(),
    batter: z.string().nullish(),
    bowler: z.string().nullish(),
    runs: z.number().int().nonnegative(),
    extras: z.number().int().nonnegative().optional(),
    totalRuns: z.number().int().nonnegative().optional(),
    batterRuns: z.number().int().nonnegative().optional(),
    extra: z.string().nullish(),
    extraType: z.string().nullish(),
    legal: z.boolean().optional(),
    wicket: wireWicketSchema.nullish(),
    commentary: z.string().nullish(),
    commentaryStatus: z.string().optional(),
    timestamp: isoOrEpoch.nullish(),
    createdAt: isoOrEpoch.nullish(),
    score: wireScoreSchema.nullish(),
  })
  .refine((b) => b.over !== undefined || b.overNumber !== undefined, {
    message: "Ball must include over or overNumber",
  })
  .refine((b) => b.ball !== undefined || b.ballInOver !== undefined, {
    message: "Ball must include ball or ballInOver",
  });

export const wireBallsSchema = z.object({ balls: z.array(z.unknown()) });

export const wirePredictionSchema = z.object({
  id: z.string().optional(),
  matchId: z.string().optional(),
  userId: z.string().optional(),
  cycle: z.number().int().nonnegative().optional(),
  innings: z.number().int().positive(),
  over: z.number().int().nonnegative(),
  bucket: z.enum(["0-5", "6-10", "11+"]),
  status: z.string().optional(),
  actualRuns: z.number().int().nonnegative().nullish(),
  actualBucket: z.enum(["0-5", "6-10", "11+"]).nullish(),
  points: z.number().int().nonnegative().nullish(),
  pointsAwarded: z.number().int().nonnegative().nullish(),
  isCorrect: z.boolean().nullish(),
  scoredAt: isoOrEpoch.nullish(),
  createdAt: isoOrEpoch.nullish(),
  outcome: z.string().nullish(),
});

export const wirePredictionStateSchema = z.object({
  target: z
    .object({
      cycle: z.number().int().nonnegative().optional(),
      innings: z.number().int().positive(),
      over: z.number().int().nonnegative(),
      status: z.string().optional(),
    })
    .nullish(),
  mine: z.array(wirePredictionSchema).optional(),
});

/** POST /predictions may answer with the stored prediction, wrapped or bare, or nothing useful. */
export const wirePredictionResponseSchema = z.union([
  z.object({ prediction: wirePredictionSchema }),
  wirePredictionSchema,
  z.unknown(),
]);

export const wireLeaderboardEntrySchema = z
  .object({
    rank: z.number().int().positive(),
    userId: z.union([z.string(), z.number()]),
    name: z.string(),
    points: z.number().optional(),
    totalPoints: z.number().optional(),
    correct: z.number().int().nonnegative().nullish(),
    correctPredictions: z.number().int().nonnegative().nullish(),
    totalPredictions: z.number().int().nonnegative().nullish(),
    recent: z.array(z.string()).nullish(),
  })
  .refine((e) => e.points !== undefined || e.totalPoints !== undefined, {
    message: "Leaderboard entry must include points or totalPoints",
  });

export const wireLeaderboardSchema = z.union([
  z.array(wireLeaderboardEntrySchema),
  z.object({
    entries: z.array(wireLeaderboardEntrySchema).optional(),
    leaderboard: z.array(wireLeaderboardEntrySchema).optional(),
    me: z.object({ rank: z.number().int().positive(), points: z.number() }).nullish(),
  }),
]);

export const wireChatMessageSchema = z.object({
  id: z.union([z.string(), z.number()]),
  userId: z.union([z.string(), z.number()]).nullish(),
  name: z.string().optional(),
  text: z.string(),
  timestamp: isoOrEpoch.nullish(),
  createdAt: isoOrEpoch.nullish(),
});

export const wireChatHistorySchema = z.union([
  z.array(wireChatMessageSchema),
  z.object({ messages: z.array(wireChatMessageSchema) }),
]);

export const wireAskSchema = z.object({
  answer: z.string(),
  supported: z.boolean().optional(),
  grounded: z.boolean().optional(),
  intent: z.string().optional(),
  provider: z.string().optional(),
  facts: z.record(z.string(), z.unknown()).optional(),
  snapshotSeq: z.number().int().nonnegative().nullish(),
});

export const wireAiStatusSchema = z.object({
  provider: z.string(),
  model: z.string().nullable(),
  configured: z.boolean(),
  circuitBreaker: z.object({
    state: z.enum(["CLOSED", "OPEN"]),
    reason: z.string().nullable(),
    openUntil: z.string().nullable(),
  }),
  commentaryQueue: z
    .object({
      pending: z.number().int().nonnegative(),
      status: z.enum([
        "healthy",
        "delayed_quota",
        "delayed_circuit",
        "delayed_backlog",
        "unconfigured",
      ]),
      expectedDelaySeconds: z.number().nullable(),
    })
    .nullable(),
});

export const wireHealthSchema = z.object({ status: z.string() });

/** Error bodies are best-effort: any of these keys may carry the message. */
export const wireErrorSchema = z.object({
  error: z
    .union([
      z.string(),
      z.object({
        message: z.string().optional(),
        code: z.string().optional(),
        details: z.unknown().optional(),
      }),
    ])
    .optional(),
  message: z.string().optional(),
  code: z.string().optional(),
  retryAfter: z.number().nonnegative().optional(),
});

/** Every realtime frame is an object with a string `type`. */
export const wireEventEnvelopeSchema = z.object({ type: z.string() }).loose();

export const wireCommentaryEventSchema = z.object({
  seq: z.number().int().nonnegative(),
  commentary: z.string().nullish(),
  status: z.string().optional(),
});

export const wireReplayCompleteSchema = z.object({
  lastSeq: z.number().int().nonnegative().nullish(),
});

export const wireChatEventSchema = z.object({ message: wireChatMessageSchema });

export const wirePredictionResultEventSchema = z.object({
  userId: z.union([z.string(), z.number()]).nullish(),
  prediction: wirePredictionSchema,
});

export const wireInningsSummaryEventSchema = z.object({
  cycle: z.number().int().nonnegative().optional(),
  innings: z.number().int().positive(),
  text: z.string(),
});

export const wireErrorEventSchema = z.object({
  code: z.string().optional(),
  message: z.string(),
});

export type WireBall = z.infer<typeof wireBallSchema>;
export type WireMatch = z.infer<typeof wireMatchSchema>;
export type WireScore = z.infer<typeof wireScoreSchema>;
export type WirePrediction = z.infer<typeof wirePredictionSchema>;
export type WireChatMessage = z.infer<typeof wireChatMessageSchema>;
export type WireUser = z.infer<typeof wireUserSchema>;
