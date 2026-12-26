import { describe, expect, it } from "vitest";

import { resolveConfig } from "@/services/config";

describe("resolveConfig (production mock-mode prevention)", () => {
  it("defaults to mock in development when unset", () => {
    expect(resolveConfig({ PROD: false })).toEqual({ ok: true, mode: "mock" });
  });

  it("defaults to live in production and reports missing VITE_API_BASE_URL", () => {
    const config = resolveConfig({ PROD: true });
    expect(config.ok).toBe(false);
    if (!config.ok) {
      expect(config.requestedMode).toBe("live");
      expect(config.problems.join(" ")).toContain("VITE_API_BASE_URL");
    }
  });

  it("blocks VITE_DATA_MODE=mock in production builds", () => {
    const config = resolveConfig({
      PROD: true,
      VITE_DATA_MODE: "mock",
      VITE_API_BASE_URL: "https://api.example.com",
    });
    expect(config.ok).toBe(false);
    if (!config.ok) {
      expect(config.problems.join(" ")).toContain("not allowed in a production build");
    }
  });

  it("derives wsBaseUrl from apiBaseUrl when omitted", () => {
    const config = resolveConfig({
      PROD: true,
      VITE_API_BASE_URL: "https://api.krikbuzz.example/",
    });
    expect(config).toEqual({
      ok: true,
      mode: "live",
      apiBaseUrl: "https://api.krikbuzz.example",
      wsBaseUrl: "wss://api.krikbuzz.example",
    });
  });

  it("rejects invalid VITE_DATA_MODE values", () => {
    const config = resolveConfig({ PROD: false, VITE_DATA_MODE: "staging" });
    expect(config.ok).toBe(false);
  });
});
