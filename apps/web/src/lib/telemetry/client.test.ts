import { describe, expect, it, vi } from "vitest";
import {
  BACKOFF_BASE_MS,
  FLUSH_AT,
  SESSION_IDLE_MS,
  TELEMETRY_ENDPOINT,
  Telemetry,
  configureTelemetry,
  telemetry,
  track,
} from "./client";
import { EventQueue, MAX_AGE_MS, MAX_QUEUE, type QueuedEvent } from "./queue";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

function setup(
  options: { status?: number | (() => number); online?: boolean } = {},
) {
  let clock = Date.parse("2026-12-05T03:00:00Z");
  const local = memoryStorage();
  const session = memoryStorage();
  const bodies: Array<Record<string, unknown>> = [];
  const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    const status =
      typeof options.status === "function"
        ? options.status()
        : (options.status ?? 200);
    return new Response("{}", { status });
  });
  const beacons: Array<{
    url: string;
    type: string;
    body: Record<string, unknown>;
  }> = [];
  const sendBeacon = vi.fn((url: string, data: Blob) => {
    beacons.push({ url, type: data.type, body: {} });
    void data.text().then((text) => {
      beacons.at(-1)!.body = JSON.parse(text) as Record<string, unknown>;
    });
    return true;
  });
  const t = new Telemetry({
    enabled: true,
    local,
    session,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    sendBeacon,
    now: () => clock,
    random: () => 0.5,
    appVersion: "abc1234567",
    platform: { os: "Linux", browser: "Chrome 131" },
    online: () => options.online ?? true,
  });
  return {
    t,
    local,
    session,
    fetchImpl,
    bodies,
    sendBeacon,
    beacons,
    advance: (ms: number) => (clock += ms),
    types: () => t.queued().map((event) => event.type),
  };
}

describe("telemetry queue", () => {
  const event = (id: string, ts: string): QueuedEvent => ({
    id,
    ts,
    type: "screen_view",
    screen: "today",
    props: {},
    session_id: "s",
  });

  it("keeps at most 500 events, dropping the oldest", () => {
    const store = memoryStorage();
    const now = Date.parse("2026-12-05T00:00:00Z");
    const queue = new EventQueue(store, "q", () => now);
    for (let i = 0; i < MAX_QUEUE + 20; i++)
      queue.push(event(`e${i}`, new Date(now - 1000 + i).toISOString()));
    const all = queue.all();
    expect(all).toHaveLength(MAX_QUEUE);
    expect(all[0]!.id).toBe("e20");
    expect(JSON.parse(store.map.get("q")!)).toHaveLength(MAX_QUEUE);
  });

  it("drops events older than 7 days", () => {
    const now = Date.parse("2026-12-05T00:00:00Z");
    const queue = new EventQueue(memoryStorage(), "q", () => now);
    queue.push(event("old", new Date(now - MAX_AGE_MS - 1).toISOString()));
    queue.push(event("new", new Date(now).toISOString()));
    expect(queue.all().map((e) => e.id)).toEqual(["new"]);
  });

  it("survives a broken storage", () => {
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    };
    const queue = new EventQueue(broken, "q");
    expect(() =>
      queue.push(event("a", new Date().toISOString())),
    ).not.toThrow();
  });
});

describe("telemetry client", () => {
  it("persists install_id in localStorage and starts a session with session_start", () => {
    const { t, local, types } = setup();
    t.begin();
    expect(local.map.get("sp_tel_install")).toBeUndefined();
    expect(t.install()).toMatch(/^[0-9a-f-]{36}$/);
    expect(local.map.get("sp_tel_install")).toBe(t.install());
    expect(types()).toEqual(["session_start"]);
    expect(t.queued()[0]!.props).toEqual({ reason: "launch" });
  });

  it("flushes batches as JSON with the contract envelope and removes them on 200", async () => {
    const { t, bodies, fetchImpl } = setup();
    t.setScreen("customers/[id]");
    await t.flush();
    expect(fetchImpl).toHaveBeenCalledWith(
      TELEMETRY_ENDPOINT,
      expect.objectContaining({ method: "POST" }),
    );
    const body = bodies[0]!;
    expect(body).toMatchObject({
      app: "web",
      app_version: "abc1234567",
      build: "abc1234567",
      platform: { os: "Linux", browser: "Chrome 131" },
    });
    expect(body.install_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.session_id).toMatch(/^[0-9a-f-]{36}$/);
    const events = body.events as Array<Record<string, unknown>>;
    expect(events.map((e) => e.type)).toEqual(["session_start", "screen_view"]);
    expect(events[1]).toMatchObject({
      screen: "customers/[id]",
      props: { screen: "customers/[id]", from_screen: null },
    });
    expect(Object.keys(events[0]!).sort()).toEqual([
      "id",
      "props",
      "screen",
      "ts",
      "type",
    ]);
    expect(t.queued()).toHaveLength(0);
  });

  it("flushes on its own at 50 events", async () => {
    const { t, fetchImpl } = setup();
    for (let i = 0; i < FLUSH_AT; i++)
      t.track("perf", { metric: "LCP", value: i });
    await Promise.resolve();
    expect(fetchImpl).toHaveBeenCalled();
  });

  it("drops a batch the server calls malformed (400)", async () => {
    const { t } = setup({ status: 400 });
    t.track("perf", { metric: "LCP", value: 1 });
    await t.flush();
    expect(t.queued()).toHaveLength(0);
  });

  it.each([404, 429, 500, 503])(
    "keeps events and backs off exponentially on %i",
    async (status: number) => {
      const { t, fetchImpl, advance } = setup({ status });
      t.track("perf", { metric: "LCP", value: 1 });
      await t.flush();
      expect(t.queued()).toHaveLength(2);
      expect(t.inBackoff()).toBe(true);
      await t.flush();
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      advance(BACKOFF_BASE_MS);
      await t.flush();
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      // second failure doubles the wait
      advance(BACKOFF_BASE_MS);
      await t.flush();
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      advance(BACKOFF_BASE_MS);
      await t.flush();
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    },
  );

  it("keeps events while offline or when the network fails", async () => {
    const offline = setup({ online: false });
    offline.t.track("perf", { metric: "LCP", value: 1 });
    await offline.t.flush();
    expect(offline.fetchImpl).not.toHaveBeenCalled();
    expect(offline.t.queued()).toHaveLength(2);

    const failing = setup();
    failing.fetchImpl.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    failing.t.track("perf", { metric: "LCP", value: 1 });
    await failing.t.flush();
    expect(failing.t.queued()).toHaveLength(2);
    expect(failing.t.inBackoff()).toBe(true);
  });

  it("sends everything by sendBeacon as text/plain JSON when the tab is hidden", async () => {
    const { t, sendBeacon, beacons } = setup();
    t.setScreen("today");
    t.hidden();
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(beacons[0]!.url).toBe(TELEMETRY_ENDPOINT);
    expect(beacons[0]!.type).toBe("text/plain;charset=utf-8");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect((beacons[0]!.body.events as unknown[]).length).toBe(2);
    expect(t.queued()).toHaveLength(0);
  });

  it("keeps beaconed events for the next load while the server is failing", async () => {
    const { t, sendBeacon } = setup({ status: 503 });
    t.track("perf", { metric: "LCP", value: 1 });
    await t.flush();
    t.hidden();
    expect(sendBeacon).toHaveBeenCalled();
    expect(t.queued()).toHaveLength(2);
  });

  it("ends the session with the stopping point when the tab closes", async () => {
    const { t, advance, beacons } = setup();
    t.setScreen("customers/customer");
    advance(5000);
    t.pagehide();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const events = beacons[0]!.body.events as Array<{
      type: string;
      props: unknown;
    }>;
    expect(events.map((e) => e.type)).toEqual([
      "session_start",
      "screen_view",
      "screen_leave",
      "session_end",
    ]);
    expect(events[2]!.props).toEqual({
      screen: "customers/customer",
      dwell_ms: 5000,
    });
    expect(events[3]!.props).toEqual({
      duration_ms: 5000,
      last_screen: "customers/customer",
    });
    expect(t.queued()).toHaveLength(0);
  });

  it("keeps late events of an unloading page in the ended session, and starts anew after a reload", () => {
    const { t, local, session, types } = setup();
    t.setScreen("sales");
    t.pagehide();
    const ended = JSON.parse(session.map.get("sp_tel_session")!) as {
      id: string;
      ended: boolean;
    };
    expect(ended.ended).toBe(true);
    t.track("perf", { metric: "LCP", value: 900 });
    const late = t.queued().at(-1)!;
    expect(late).toMatchObject({
      type: "perf",
      screen: "sales",
      session_id: ended.id,
    });
    expect(types()).not.toContain("session_start");

    const reloaded = new Telemetry({
      enabled: true,
      local,
      session,
      now: () => Date.parse("2026-12-05T03:00:10Z"),
      appVersion: "abc1234567",
    });
    reloaded.setScreen("sales");
    const next = reloaded.queued().filter((e) => e.type === "session_start");
    expect(next).toHaveLength(1);
    expect(next[0]!.props).toEqual({ reason: "resume" });
    expect(next[0]!.session_id).not.toBe(ended.id);
  });

  it("starts a new session after 30 minutes hidden, and keeps it after a short break", () => {
    const { t, advance } = setup();
    t.setScreen("today");
    const first = t.sessionId();
    t.hidden();
    advance(60_000);
    t.visible();
    expect(t.sessionId()).toBe(first);
    t.hidden();
    advance(SESSION_IDLE_MS + 1);
    t.visible();
    const second = t.sessionId();
    expect(second).not.toBe(first);
    const queued = t.queued();
    const end = queued.find((e) => e.type === "session_end")!;
    expect(end.session_id).toBe(first);
    expect(end.props.last_screen).toBe("today");
    const restart = queued
      .filter((e) => e.session_id === second)
      .map((e) => e.type);
    expect(restart).toEqual(["session_start", "screen_view"]);
  });

  it("records only failed or slow API calls", () => {
    const { t, types } = setup();
    t.begin();
    const base = { method: "GET", endpoint: "GET /api/v1/x", offline: false };
    t.apiCall({ ...base, status: 200, duration_ms: 120 });
    t.apiCall({ ...base, status: 200, duration_ms: 3500 });
    t.apiCall({ ...base, status: 500, duration_ms: 50 });
    t.apiCall({ ...base, status: 0, duration_ms: 50, offline: true });
    expect(types()).toEqual([
      "session_start",
      "api_call",
      "api_call",
      "api_call",
    ]);
  });

  it("reports an error once per signature within 10 s", async () => {
    const { t, types } = setup();
    const error = new Error("boom");
    await t.error("js", error);
    await t.error("js", error);
    const errors = t.queued().filter((e) => e.type === "error");
    expect(types().filter((type) => type === "error")).toHaveLength(1);
    expect(errors[0]!.props).toMatchObject({
      kind: "js",
      fatal: false,
      error_type: "Error",
      message: "boom",
    });
    expect(errors[0]!.props.signature).toMatch(/^[0-9a-f]{16}$/);
  });

  it("is disabled under Vitest and never throws", () => {
    configureTelemetry(null);
    expect(telemetry().enabled).toBe(false);
    expect(() => track("perf", { metric: "LCP", value: 1 })).not.toThrow();
    expect(telemetry().queued()).toHaveLength(0);
  });
});
