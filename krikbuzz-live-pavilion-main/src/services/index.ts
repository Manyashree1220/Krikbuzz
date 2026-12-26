import { ApiError } from "@/lib/errors";
import { getAuthToken, useAuthStore } from "@/stores/auth.store";

import { createLiveAdapter } from "./adapters/live-adapter";
import { createApiClient } from "./api/client";
import { getAppConfig } from "./config";
import type { MatchService } from "./match-service";

let servicePromise: Promise<MatchService> | null = null;

async function createService(): Promise<MatchService> {
  const config = getAppConfig();
  if (!config.ok) {
    throw new ApiError({ kind: "config", message: config.problems.join(" ") });
  }

  if (config.mode === "mock") {
    // `import.meta.env.DEV` is a build-time constant: in a production build this branch and
    // the mock adapter chunk are removed, so mock data cannot ship or activate there.
    if (import.meta.env.DEV) {
      const { createMockAdapter } = await import("./adapters/mock-adapter");
      return createMockAdapter();
    }
    throw new ApiError({ kind: "config", message: "Mock data mode is not available in this build." });
  }

  const client = createApiClient({
    baseUrl: config.apiBaseUrl,
    getToken: getAuthToken,
    onUnauthorized: () => useAuthStore.getState().expireSession(),
  });
  return createLiveAdapter({ client, wsBaseUrl: config.wsBaseUrl, getToken: getAuthToken });
}

/** Resolves the one service instance for this page. Browser only. */
export function loadService(): Promise<MatchService> {
  servicePromise ??= createService();
  return servicePromise;
}
