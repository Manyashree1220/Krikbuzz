import type { DataMode } from "@/contracts/api.types";

export interface RawEnv {
  VITE_API_BASE_URL?: string | undefined;
  VITE_WS_BASE_URL?: string | undefined;
  VITE_DATA_MODE?: string | undefined;
  /** True for production builds (import.meta.env.PROD). */
  PROD: boolean;
}

export type AppConfig =
  | { ok: true; mode: "mock" }
  | { ok: true; mode: "live"; apiBaseUrl: string; wsBaseUrl: string }
  | { ok: false; requestedMode: DataMode | null; problems: string[] };

function cleanUrl(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed.replace(/\/+$/, "");
}

function isUrlWithProtocol(value: string, protocols: string[]): boolean {
  try {
    return protocols.includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

/**
 * Decides which data source the app may use.
 *
 * - Production builds only ever resolve to "live". Asking for "mock" in production is a
 *   configuration error, never a silent fallback.
 * - Development defaults to "mock" so the UI can be previewed without the backend.
 * - "live" without a valid backend URL is a configuration error in every build.
 */
export function resolveConfig(env: RawEnv): AppConfig {
  const requested = env.VITE_DATA_MODE?.trim().toLowerCase() ?? "";
  const problems: string[] = [];

  let mode: DataMode;
  if (requested === "") {
    mode = env.PROD ? "live" : "mock";
  } else if (requested === "live" || requested === "mock") {
    mode = requested;
  } else {
    return {
      ok: false,
      requestedMode: null,
      problems: [`VITE_DATA_MODE is "${requested}". Use "live" or "mock".`],
    };
  }

  if (mode === "mock") {
    if (env.PROD) {
      return {
        ok: false,
        requestedMode: "mock",
        problems: [
          "VITE_DATA_MODE=mock is not allowed in a production build. Production uses the real backend only.",
        ],
      };
    }
    return { ok: true, mode: "mock" };
  }

  const apiBaseUrl = cleanUrl(env.VITE_API_BASE_URL);
  if (!apiBaseUrl) {
    problems.push("VITE_API_BASE_URL is not set. It must point at the Krikbuzz backend.");
  } else if (!isUrlWithProtocol(apiBaseUrl, ["http:", "https:"])) {
    problems.push("VITE_API_BASE_URL must be an absolute http(s) URL.");
  }

  let wsBaseUrl = cleanUrl(env.VITE_WS_BASE_URL);
  if (!wsBaseUrl && apiBaseUrl) {
    wsBaseUrl = apiBaseUrl.replace(/^http/i, "ws");
  }
  if (wsBaseUrl && !isUrlWithProtocol(wsBaseUrl, ["ws:", "wss:"])) {
    problems.push("VITE_WS_BASE_URL must be an absolute ws(s) URL.");
  }

  if (problems.length > 0 || !apiBaseUrl || !wsBaseUrl) {
    return { ok: false, requestedMode: "live", problems };
  }
  return { ok: true, mode: "live", apiBaseUrl, wsBaseUrl };
}

let cached: AppConfig | null = null;

export function getAppConfig(): AppConfig {
  cached ??= resolveConfig({
    VITE_API_BASE_URL: import.meta.env.VITE_API_BASE_URL,
    VITE_WS_BASE_URL: import.meta.env.VITE_WS_BASE_URL,
    VITE_DATA_MODE: import.meta.env.VITE_DATA_MODE,
    PROD: import.meta.env.PROD,
  });
  return cached;
}
