import { expect, test } from "bun:test";
import { MeTiming, timeMe } from "../src/core/me-timing.js";
import { cleanProps } from "../src/core/telemetry.js";

test("SP-0325 fast account responses carry their own application timings without a slow log", async () => {
  let now = 100;
  /** @type {string[]} */ const logs = [];
  const timing = new MeTiming({ clock: () => now, log: (s) => logs.push(s) });
  expect(
    await timeMe(timing, "auth", () => {
      now += 12;
      return "signed in";
    }),
  ).toBe("signed in");
  await timing.measure("access", () => {
    now += 2;
  });
  await timing.measure("profile", () => {
    now += 8;
  });
  const response = timing.finish(new Response("unchanged"));
  expect(await response.text()).toBe("unchanged");
  expect(response.headers.get("server-timing")).toBe(
    "app;dur=22.0, auth;dur=12.0, access;dur=2.0, profile;dur=8.0",
  );
  expect(response.headers.get("x-me-trace-id")).toBe(timing.id);
  expect(logs).toEqual([]);
});

test("SP-0325 failures retain the failed phase time and slow logs contain only fixed numeric diagnostics", async () => {
  let now = 0;
  /** @type {string[]} */ const logs = [];
  const timing = new MeTiming({ clock: () => now, log: (s) => logs.push(s) });
  const failure = new Error(
    "SAMPLE sensitive detail must not reach the timing log",
  );
  expect(
    await timing
      .measure("profile", () => {
        now += 4000;
        throw failure;
      })
      .catch((e) => e),
  ).toBe(failure);
  await timing.measure("untrusted-phase", () => {});
  const response = timing.finish(new Response(null, { status: 500 }));
  expect(response.status).toBe(500);
  expect(JSON.parse(logs[0])).toEqual({
    event: "me_timing",
    request_id: timing.id,
    status: 500,
    app_ms: 4000,
    profile_ms: 4000,
  });
  expect(response.headers.get("server-timing")).not.toContain("untrusted");
  expect(logs[0]).not.toContain("sensitive");
});

test("SP-0325 a broken diagnostic sink does not break the response, and unrelated routes need no timer", async () => {
  let now = 0;
  const timing = new MeTiming({
    clock: () => now,
    log: () => {
      throw new Error("SAMPLE sink unavailable");
    },
  });
  now = 4000;
  expect(timing.finish(new Response(null, { status: 200 })).status).toBe(200);
  expect(await timeMe(null, "profile", () => 42)).toBe(42);
});

test("SP-0325 correlated phone timings survive ingestion without replacing the measured phone duration", () => {
  const fields = {
    endpoint: "GET /api/me",
    method: "GET",
    status: 200,
    duration_ms: 13393,
    offline: false,
    request_id: crypto.randomUUID(),
    app_ms: 22.1,
    auth_ms: 12.2,
    access_ms: 1.1,
    profile_ms: 8.8,
  };
  expect(cleanProps(fields, "api_call")).toEqual(fields);
});
