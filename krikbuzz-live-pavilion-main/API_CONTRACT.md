# Krikbuzz Live — API Contract

Status markers used below:
- **CONFIRMED** — Required by the hiring assessment brief.
- **PROPOSED** — Frontend schema assumption awaiting backend confirmation (isolated in `src/contracts/schemas.ts` and `src/services/adapters/wire-mappers.ts`).

---

## REST Endpoints

### Health — **CONFIRMED**
`GET /api/health`
```json
{ "status": "ok" }
```

### Auth Signup — **CONFIRMED**
`POST /api/auth/signup`
Request:
```json
{ "email": "fan@example.com", "password": "secret", "name": "Fan Name" }
```
Response (`200` / `201`):
```json
{
  "token": "<jwt-or-opaque-bearer-token>",
  "user": { "id": "u1", "name": "Fan Name", "email": "fan@example.com", "role": "fan" }
}
```
Errors: `409` email already exists.

### Auth Login — **CONFIRMED**
`POST /api/auth/login`
Request:
```json
{ "email": "fan@example.com", "password": "secret" }
```
Response: same shape as signup. Errors: `401` invalid credentials.

### List Matches — **CONFIRMED** (fields **PROPOSED**)
`GET /api/matches`
```json
{
  "matches": [
    {
      "id": "demo",
      "title": "Team A v Team B",
      "status": "live",
      "isDemo": true,
      "format": "T20",
      "venue": "Pavilion Oval",
      "oversPerInnings": 20,
      "teams": [
        { "id": "t1", "name": "Team A", "shortName": "TMA" },
        { "id": "t2", "name": "Team B", "shortName": "TMB" }
      ],
      "snapshot": {
        "seq": 52,
        "cycle": 0,
        "innings": 1,
        "battingTeamId": "t1",
        "runs": 74,
        "wickets": 2,
        "legalBalls": 52,
        "batter": "A. Venkat",
        "bowler": "B. Rawat",
        "target": null
      }
    }
  ]
}
```

### Ball History & Recovery — **CONFIRMED** (ball fields **PROPOSED**)
`GET /api/matches/:id/balls?since=<seq>`
Returns deliveries with `seq > since`, ascending by `seq`.
```json
{
  "balls": [
    {
      "seq": 53,
      "cycle": 0,
      "innings": 1,
      "over": 9,
      "ball": 5,
      "batter": "A. Venkat",
      "bowler": "B. Rawat",
      "runs": 4,
      "batterRuns": 4,
      "extra": null,
      "legal": true,
      "wicket": null,
      "commentary": "Driven cleanly through cover for four.",
      "commentaryStatus": "ready",
      "timestamp": "2026-12-26T12:00:00.000Z",
      "score": {
        "seq": 53,
        "cycle": 0,
        "innings": 1,
        "battingTeamId": "t1",
        "runs": 78,
        "wickets": 2,
        "legalBalls": 53,
        "batter": "A. Venkat",
        "bowler": "B. Rawat",
        "target": null
      }
    }
  ]
}
```

### Prediction State — **PROPOSED** (disabled by default via `PROPOSED_ENDPOINTS.predictionState`)
`GET /api/matches/:id/predictions` (`Authorization: Bearer <token>` optional)
```json
{
  "target": { "cycle": 0, "innings": 1, "over": 10, "status": "open" },
  "mine": [
    {
      "cycle": 0,
      "innings": 1,
      "over": 9,
      "bucket": "6-10",
      "status": "confirmed",
      "actualRuns": null,
      "points": null,
      "outcome": null
    }
  ]
}
```

### Submit Prediction — **CONFIRMED**
`POST /api/matches/:id/predictions` (`Authorization: Bearer <token>` required)
Request:
```json
{ "innings": 1, "over": 10, "bucket": "0-5" }
```
Allowed `bucket` values: `"0-5"`, `"6-10"`, `"11+"`.
Errors: `401` unauthenticated, `409` duplicate prediction for over, `410` over already started.

### Leaderboard — **CONFIRMED** (fields **PROPOSED**)
`GET /api/matches/:id/leaderboard`
```json
{
  "entries": [
    {
      "rank": 1,
      "userId": "u1",
      "name": "Fan Name",
      "points": 23,
      "correct": 2,
      "recent": ["correct", "adjacent", "incorrect"]
    }
  ],
  "me": { "rank": 1, "points": 23 }
}
```

### Chat History — **PROPOSED** (disabled by default via `PROPOSED_ENDPOINTS.chatHistory`)
`GET /api/matches/:id/chat`
```json
{
  "messages": [
    {
      "id": "msg-1",
      "userId": "u1",
      "name": "Fan Name",
      "text": "Tight bowling from this end.",
      "timestamp": "2026-12-26T12:00:00.000Z"
    }
  ]
}
```

### Post Chat — **CONFIRMED**
`POST /api/matches/:id/chat` (`Authorization: Bearer <token>` required)
Request:
```json
{ "text": "Great over!" }
```
Errors:
- `401` unauthenticated
- `422` abusive content rejected by moderation
- `429` rate limit exceeded (max 5 messages / 10s). Include `Retry-After` header or `retryAfter` body field (seconds) to enable countdown UI.

### Ask the Match — **CONFIRMED** (metadata fields **PROPOSED**)
`POST /api/matches/:id/ask`
Request:
```json
{ "question": "Who is the top scorer?" }
```
Response:
```json
{
  "answer": "A. Venkat is the top scorer with 34 runs.",
  "supported": true,
  "snapshotSeq": 53
}
```

### Admin Simulate — **CONFIRMED** (Admin only; not exposed in fan UI)
`POST /api/matches/:id/simulate` (`Authorization: Bearer <token>` required)

---

## WebSocket Events

Endpoint: `/ws?matchId=<id>&since=<seq>` — **CONFIRMED**

| Event `type` | Status | Purpose |
| --- | --- | --- |
| `ball` | **CONFIRMED** (`type`, `seq`) / **PROPOSED** (remaining fields) | Delivers one ball; advances contiguous cursor |
| `commentary` | **PROPOSED** | `{ type: "commentary", seq, commentary, status }` — merges into existing ball row |
| `replay_complete` | **PROPOSED** | `{ type: "replay_complete", lastSeq }` — signals end of catch-up replay |
| `chat` | **PROPOSED** | `{ type: "chat", message }` — adds deduplicated message to The Stands |
| `leaderboard_updated` | **PROPOSED** | Triggers targeted leaderboard cache invalidation |
| `prediction_state` | **PROPOSED** | Triggers targeted prediction-state cache invalidation |
| `prediction_result` | **PROPOSED** | `{ type: "prediction_result", userId, prediction }` — updates result immediately |
| `innings_summary` | **PROPOSED** | `{ type: "innings_summary", cycle, innings, text }` — displayed on innings break |
| `heartbeat` / `ping` | **PROPOSED** | Keepalive frame; leaves sequence cursor untouched |
