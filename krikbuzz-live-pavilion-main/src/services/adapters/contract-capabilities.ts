/**
 * Switches for PROPOSED backend endpoints that the assessment brief does not define.
 *
 * They are off by default so a production build never calls an endpoint the backend has
 * not agreed to. Turn one on only after the Antigravity backend confirms the route and
 * shape documented in API_CONTRACT.md.
 */
export const PROPOSED_ENDPOINTS = {
  /** GET /api/matches/:id/predictions → { target, mine } (implemented, fan-only) */
  predictionState: true,
  /** GET /api/matches/:id/chat?limit=50 → { messages } (implemented, public) */
  chatHistory: true,
} as const;

/** How the live adapter authenticates the WebSocket. "none" until the backend states a requirement. */
export const WS_AUTH: "none" | "query-token" = "none";
