export type ApiErrorKind =
  | "network" // request could not be completed (offline, DNS, CORS, connection reset)
  | "timeout"
  | "aborted" // cancelled by the caller
  | "http" // server answered with a non-2xx status
  | "validation" // 2xx, but the payload failed runtime validation
  | "config"; // frontend is not configured for a backend

export interface ApiErrorInit {
  kind: ApiErrorKind;
  message: string;
  status?: number;
  code?: string;
  retryAfterSeconds?: number;
  /** True when a write may or may not have reached the server. */
  outcomeUnknown?: boolean;
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | null;
  readonly code: string | null;
  readonly retryAfterSeconds: number | null;
  readonly outcomeUnknown: boolean;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.name = "ApiError";
    this.kind = init.kind;
    this.status = init.status ?? null;
    this.code = init.code ?? null;
    this.retryAfterSeconds = init.retryAfterSeconds ?? null;
    this.outcomeUnknown = init.outcomeUnknown ?? false;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function hasStatus(error: unknown, ...statuses: number[]): boolean {
  return isApiError(error) && error.status !== null && statuses.includes(error.status);
}

/** Plain-language message for an unexpected failure. */
export function describeError(error: unknown, fallback = "Something went wrong. Please try again."): string {
  if (!isApiError(error)) return fallback;
  switch (error.kind) {
    case "network":
      return "Can't reach the match server. Check your connection and try again.";
    case "timeout":
      return "The match server took too long to respond.";
    case "validation":
      return "The match server sent data this app doesn't understand.";
    case "config":
      return error.message;
    case "aborted":
      return fallback;
    case "http":
      if (error.status !== null && error.status >= 500) return "The match server hit a problem. Please try again.";
      return error.message || fallback;
  }
}
