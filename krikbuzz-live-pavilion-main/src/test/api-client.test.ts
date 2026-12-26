import { describe, expect, it, vi } from "vitest";

import { isApiError } from "@/lib/errors";
import { createApiClient } from "@/services/api/client";

describe("createApiClient", () => {
  it("attaches bearer token and parses JSON responses", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const onUnauthorized = vi.fn();
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      getToken: () => "tok-123",
      onUnauthorized,
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await client.request({
      path: "/api/test",
      query: { since: 42 },
      parse: (v) => v as { ok: boolean },
    });

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.example.com/api/test?since=42");
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer tok-123");
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("triggers onUnauthorized centrally when a tokenized request gets 401", async () => {
    const onUnauthorized = vi.fn();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ message: "Expired" }), { status: 401 }));
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      getToken: () => "expired-token",
      onUnauthorized,
      fetchImpl: fetchMock as typeof fetch,
    });

    await expect(
      client.request({
        path: "/api/matches/demo/predictions",
        method: "POST",
        auth: "required",
        parse: (v) => v,
      }),
    ).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("normalizes HTTP 429 Retry-After header and 422 moderation errors", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Slow down" }), {
          status: 429,
          headers: { "Retry-After": "7" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Abusive content" }), { status: 422 }),
      );
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      getToken: () => "tok",
      onUnauthorized: vi.fn(),
      fetchImpl: fetchMock as typeof fetch,
    });

    try {
      await client.request({
        path: "/api/matches/demo/chat",
        method: "POST",
        body: { text: "hi" },
        parse: (v) => v,
      });
      expect.unreachable();
    } catch (error) {
      expect(isApiError(error)).toBe(true);
      if (isApiError(error)) {
        expect(error.status).toBe(429);
        expect(error.retryAfterSeconds).toBe(7);
      }
    }

    try {
      await client.request({
        path: "/api/matches/demo/chat",
        method: "POST",
        body: { text: "bad" },
        parse: (v) => v,
      });
      expect.unreachable();
    } catch (error) {
      expect(isApiError(error)).toBe(true);
      if (isApiError(error)) {
        expect(error.status).toBe(422);
      }
    }
  });

  it("marks writes with outcomeUnknown=true on network failure", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const client = createApiClient({
      baseUrl: "https://api.example.com",
      getToken: () => "tok",
      onUnauthorized: vi.fn(),
      fetchImpl: fetchMock as typeof fetch,
    });

    try {
      await client.request({
        path: "/api/matches/demo/predictions",
        method: "POST",
        body: { innings: 1, over: 5, bucket: "0-5" },
        parse: (v) => v,
      });
      expect.unreachable();
    } catch (error) {
      expect(isApiError(error)).toBe(true);
      if (isApiError(error)) {
        expect(error.kind).toBe("network");
        expect(error.outcomeUnknown).toBe(true);
      }
    }
  });
});
