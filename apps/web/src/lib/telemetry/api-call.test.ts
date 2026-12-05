import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "../api/fetch";
import { fetchMe } from "../auth/client";
import { recallSession, rememberSession } from "../auth/offline-session";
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

  it.each(["login", "forgot-password", "reset-password", "issues"])(
    "does not turn repeated signed-out checks on %s into an error",
    async (screen) => {
      vi.stubGlobal("window", {});
      enable();
      const t = telemetry();
      t.setScreen(screen);
      const fetchImpl = vi.fn<typeof fetch>(
        async () =>
          new Response(JSON.stringify({ error: { code: "unauthenticated" } }), {
            status: 401,
          }),
      );

      // The transport must still reject; only fetchMe handles this as signed out.
      await expect(apiFetch("/api/me", { fetchImpl })).rejects.toMatchObject({
        status: 401,
      });
      await expect(fetchMe(undefined, fetchImpl)).resolves.toBeNull();
      await expect(fetchMe(undefined, fetchImpl)).resolves.toBeNull();
      t.pagehide();

      expect(fetchImpl).toHaveBeenCalledTimes(3);
      expect(fetchImpl).toHaveBeenCalledWith(
        "/api/me",
        expect.objectContaining({ method: "GET", credentials: "same-origin" }),
      );
      expect(t.queued().map((event) => event.type)).toEqual([
        "session_start",
        "screen_view",
        "screen_leave",
        "session_end",
      ]);
      expect(t.queued().at(-1)?.props).toMatchObject({ last_screen: screen });
    },
  );

  it("still clears the remembered session after expiry without reporting a failure", async () => {
    const map = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => void map.set(key, value),
        removeItem: (key: string) => void map.delete(key),
      },
    });
    enable();
    const me = {
      profile: {
        id: "p1",
        subject: "u1",
        name: "Ana Reyes",
        role: "manager",
        orgUnitId: "unit-1",
        active: true,
      },
      scope: null,
      permissions: ["issue.read"],
    };
    rememberSession(me);
    expect(recallSession()).toEqual(me);
    telemetry().setScreen("issues");

    await expect(
      fetchMe(undefined, async () => new Response("{}", { status: 401 })),
    ).resolves.toBeNull();

    expect(recallSession()).toBeNull();
    expect(
      telemetry()
        .queued()
        .filter((event) => event.type === "api_call" || event.type === "error"),
    ).toEqual([]);
  });

  it.each([403, 429, 500, 503])(
    "keeps real session-check failures visible (%s)",
    async (status) => {
      vi.stubGlobal("window", {});
      enable();
      await expect(
        fetchMe(undefined, async () => new Response("{}", { status })),
      ).rejects.toMatchObject({ status });
      expect(
        telemetry()
          .queued()
          .filter((event) => event.type === "api_call"),
      ).toEqual([
        expect.objectContaining({
          props: expect.objectContaining({ endpoint: "GET /api/me", status }),
        }),
      ]);
    },
  );

  it("keeps a session-check network failure visible", async () => {
    vi.stubGlobal("window", {});
    enable();
    await expect(
      fetchMe(undefined, async () => {
        throw new TypeError("Failed to fetch");
      }),
    ).rejects.toMatchObject({ code: "network_error" });
    expect(
      telemetry()
        .queued()
        .filter((event) => event.type === "api_call"),
    ).toEqual([
      expect.objectContaining({
        props: expect.objectContaining({ endpoint: "GET /api/me", status: 0 }),
      }),
    ]);
  });

  it.each([
    { path: "/api/auth/sign-in", body: {}, method: "POST" },
    { path: "/api/v1/orders", body: undefined, method: "GET" },
    { path: "/api/me/other", body: undefined, method: "GET" },
    { path: "/api/me", body: {}, method: "POST" },
  ])(
    "still records a 401 from $method $path",
    async ({ path, body, method }) => {
      vi.stubGlobal("window", {});
      enable();
      await expect(
        apiFetch(path, {
          body,
          fetchImpl: async () => new Response("{}", { status: 401 }),
        }),
      ).rejects.toMatchObject({ status: 401 });
      expect(
        telemetry()
          .queued()
          .filter((event) => event.type === "api_call"),
      ).toEqual([
        expect.objectContaining({
          props: expect.objectContaining({ method, status: 401 }),
        }),
      ]);
    },
  );

  it.each([0, 4000])(
    "does not report confirmed incorrect sign-in details as a save failure (%i ms)",
    async (duration) => {
      vi.stubGlobal("window", {});
      enable();
      const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
      try {
        await expect(
          apiFetch("/api/auth/sign-in", {
            body: { email: "ana@example.com", password: "wrong-password" },
            fetchImpl: async () => {
              now.mockReturnValue(10_000 + duration);
              return new Response(
                JSON.stringify({
                  error: {
                    code: "invalid_credentials",
                    message: "Email or password is incorrect",
                    retryable: false,
                  },
                }),
                { status: 401 },
              );
            },
          }),
        ).rejects.toMatchObject({
          status: 401,
          code: "invalid_credentials",
          message: "Email or password is incorrect",
        });
        expect(
          telemetry()
            .queued()
            .filter((event) => event.type === "api_call"),
        ).toEqual([]);
      } finally {
        now.mockRestore();
      }
    },
  );

  it.each([
    ["POST", "/api/auth/sign-in", 401, "unauthenticated"],
    ["POST", "/api/auth/sign-in", 401, "temporary_password_expired"],
    ["POST", "/api/auth/sign-in", 403, "forbidden"],
    ["POST", "/api/auth/sign-in", 429, "rate_limited"],
    ["POST", "/api/auth/sign-in", 500, "invalid_credentials"],
    ["POST", "/api/auth/sign-up", 401, "invalid_credentials"],
    ["POST", "/api/auth/sign-out", 401, "invalid_credentials"],
    ["POST", "/api/v1/orders", 401, "invalid_credentials"],
    ["GET", "/api/auth/sign-in", 401, "invalid_credentials"],
  ] as const)(
    "still reports %s %s %i %s",
    async (method, path, status, code) => {
      vi.stubGlobal("window", {});
      enable();
      await expect(
        apiFetch(path, {
          method,
          fetchImpl: async () =>
            new Response(
              JSON.stringify({ error: { code, message: "Refused" } }),
              { status },
            ),
        }),
      ).rejects.toMatchObject({ status, code });
      expect(
        telemetry()
          .queued()
          .filter((event) => event.type === "api_call")
          .map((event) => event.props),
      ).toEqual([
        expect.objectContaining({
          method,
          endpoint: `${method} ${path}`,
          status,
        }),
      ]);
    },
  );

  it.each(["", "not JSON"])(
    "still reports a sign-in refusal without a readable error envelope (%j)",
    async (body) => {
      vi.stubGlobal("window", {});
      enable();
      await expect(
        apiFetch("/api/auth/sign-in", {
          body: {},
          fetchImpl: async () => new Response(body, { status: 401 }),
        }),
      ).rejects.toMatchObject({ status: 401, code: "unauthenticated" });
      expect(
        telemetry()
          .queued()
          .filter((event) => event.type === "api_call"),
      ).toHaveLength(1);
    },
  );

  it("still reports failures when reading the response body fails", async () => {
    vi.stubGlobal("window", {});
    enable();
    await expect(
      apiFetch("/api/auth/sign-in", {
        body: {},
        maxBytes: 1,
        fetchImpl: async () => new Response("{}", { status: 500 }),
      }),
    ).rejects.toMatchObject({ status: 500, code: "response_too_large" });
    expect(
      telemetry()
        .queued()
        .filter((event) => event.type === "api_call"),
    ).toHaveLength(1);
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
