import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "../api/fetch";
import { configureTelemetry, telemetry } from "./client";

function enable() {
  const map = new Map<string, string>();
  configureTelemetry({
    enabled: true,
    local: {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, v),
      removeItem: (k) => void map.delete(k),
    },
    session: null,
    sendBeacon: null,
  });
}

afterEach(() => {
  configureTelemetry(null);
  vi.unstubAllGlobals();
});

describe("API client instrumentation", () => {
  it("records failed browser calls as endpoint templates, never ids or query values", async () => {
    vi.stubGlobal("window", {});
    enable();
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 500 }));
    await expect(
      apiFetch("/api/v1/customers/9c1e2f3a-1b2c-4d5e-8f90-123456789abc", {
        query: { q: "Juan Dela Cruz" },
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow();
    const calls = telemetry()
      .queued()
      .filter((event) => event.type === "api_call");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.props).toMatchObject({
      endpoint: "GET /api/v1/customers/:id",
      method: "GET",
      status: 500,
      offline: false,
    });
    expect(JSON.stringify(calls)).not.toContain("Juan");
  });

  it("records a network failure with status 0 and skips successful fast calls", async () => {
    vi.stubGlobal("window", {});
    enable();
    await apiFetch("/api/me", {
      fetchImpl: (async () =>
        new Response("{}", { status: 200 })) as unknown as typeof fetch,
    });
    await expect(
      apiFetch("/api/v1/orders", {
        body: { note: "x" },
        fetchImpl: (async () => {
          throw new TypeError("Failed to fetch");
        }) as unknown as typeof fetch,
      }),
    ).rejects.toThrow();
    const calls = telemetry()
      .queued()
      .filter((event) => event.type === "api_call")
      .map((event) => event.props);
    expect(calls).toEqual([
      expect.objectContaining({ endpoint: "POST /api/v1/orders", status: 0 }),
    ]);
  });

  it("does nothing on the server", async () => {
    enable();
    await expect(
      apiFetch("/api/v1/x", {
        fetchImpl: (async () =>
          new Response("{}", { status: 500 })) as unknown as typeof fetch,
      }),
    ).rejects.toThrow();
    expect(telemetry().queued()).toHaveLength(0);
  });
});
