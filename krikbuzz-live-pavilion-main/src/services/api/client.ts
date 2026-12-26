import { wireErrorSchema } from "@/contracts/schemas";
import { ApiError } from "@/lib/errors";

export interface ApiClientOptions {
  baseUrl: string;
  /** Returns the current bearer token, or null for guests. */
  getToken: () => string | null;
  /** Called once when a request that carried a token is answered with 401. */
  onUnauthorized: () => void;
  fetchImpl?: typeof fetch;
  defaultTimeoutMs?: number;
}

export interface RequestOptions<T> {
  method?: "GET" | "POST";
  path: string;
  query?: Record<string, string | number>;
  body?: unknown;
  /** Turns the decoded JSON body into a validated value. Throw ApiError("validation") on bad data. */
  parse: (payload: unknown) => T;
  signal?: AbortSignal | undefined;
  timeoutMs?: number;
  /** "required" fails fast for guests; "optional" attaches the token when there is one. */
  auth?: "none" | "optional" | "required";
}

export interface ApiClient {
  request<T>(options: RequestOptions<T>): Promise<T>;
}

const DEFAULT_TIMEOUT_MS = 10_000;

function parseRetryAfter(header: string | null, bodyValue: number | undefined): number | undefined {
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
    const date = Date.parse(header);
    if (!Number.isNaN(date)) return Math.max(0, Math.ceil((date - Date.now()) / 1000));
  }
  if (bodyValue !== undefined) return Math.ceil(bodyValue);
  return undefined;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.trim() === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * The one HTTP client: base URL, bearer token, JSON, timeouts, cancellation, error
 * normalisation and central 401 handling. It never retries; safe-read retries are a
 * TanStack Query decision, and writes are never repeated automatically.
 */
export function createApiClient(options: ApiClientOptions): ApiClient {
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const base = options.baseUrl.replace(/\/+$/, "");

  return {
    async request<T>(req: RequestOptions<T>): Promise<T> {
      const method = req.method ?? "GET";
      const isWrite = method !== "GET";
      const auth = req.auth ?? "optional";
      const token = auth === "none" ? null : options.getToken();

      if (auth === "required" && !token) {
        throw new ApiError({ kind: "http", status: 401, message: "Log in to continue." });
      }

      const url = new URL(base + req.path);
      for (const [key, value] of Object.entries(req.query ?? {})) url.searchParams.set(key, String(value));

      const headers: Record<string, string> = { Accept: "application/json" };
      if (req.body !== undefined) headers["Content-Type"] = "application/json";
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, req.timeoutMs ?? options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS);
      const onCallerAbort = () => controller.abort();
      if (req.signal?.aborted) controller.abort();
      else req.signal?.addEventListener("abort", onCallerAbort, { once: true });

      let response: Response;
      try {
        const init: RequestInit = { method, headers, signal: controller.signal };
        if (req.body !== undefined) init.body = JSON.stringify(req.body);
        response = await fetchImpl(url.toString(), init);
      } catch {
        if (timedOut) {
          throw new ApiError({ kind: "timeout", message: "The request timed out.", outcomeUnknown: isWrite });
        }
        if (req.signal?.aborted) {
          throw new ApiError({ kind: "aborted", message: "The request was cancelled." });
        }
        throw new ApiError({ kind: "network", message: "The match server could not be reached.", outcomeUnknown: isWrite });
      } finally {
        clearTimeout(timer);
        req.signal?.removeEventListener("abort", onCallerAbort);
      }

      const payload = await readJson(response).catch(() => undefined);

      if (!response.ok) {
        const body = wireErrorSchema.safeParse(payload);
        const nested = body.success && typeof body.data.error === "object" ? body.data.error : undefined;
        const message =
          (body.success &&
            (typeof body.data.error === "string" ? body.data.error : (nested?.message ?? body.data.message))) ||
          `Request failed (${response.status}).`;
        const code = body.success ? (nested?.code ?? body.data.code) : undefined;
        const detailsRetryAfter =
          nested &&
          nested.details &&
          typeof nested.details === "object" &&
          "retryAfterSeconds" in nested.details &&
          typeof (nested.details as { retryAfterSeconds?: unknown }).retryAfterSeconds === "number"
            ? (nested.details as { retryAfterSeconds: number }).retryAfterSeconds
            : undefined;
        const retryAfterSeconds = parseRetryAfter(
          response.headers.get("Retry-After"),
          body.success ? (body.data.retryAfter ?? detailsRetryAfter) : undefined,
        );

        if (response.status === 401 && token) options.onUnauthorized();

        throw new ApiError({
          kind: "http",
          status: response.status,
          message,
          ...(code !== undefined ? { code } : {}),
          ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
        });
      }

      if (payload === undefined) {
        throw new ApiError({ kind: "validation", message: "The match server sent a response that is not JSON." });
      }
      return req.parse(payload);
    },
  };
}
