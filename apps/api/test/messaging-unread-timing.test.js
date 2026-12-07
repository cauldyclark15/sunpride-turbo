import { expect, test } from "bun:test";
import { unreadTiming } from "../src/core/unread-timing.js";

const path = "/api/v1/messaging/unread";

/** A deterministic clock tests diagnostic attribution, not request performance. */
function timer() {
  let now = 100;
  /** @type {string[]} */
  const lines = [];
  const timing = unreadTiming("GET", path, {
    clock: () => now,
    log: (line) => lines.push(line),
  });
  if (!timing) throw new Error("Unread timing was not created");
  return {
    timing,
    lines,
    advance: (/** @type {number} */ ms) => (now += ms),
  };
}

test("unread timing is confined to the exact GET route", () => {
  for (const [method, route] of [
    ["POST", path],
    ["GET", `${path}/extra`],
    ["GET", "/api/me"],
    ["GET", "/healthz"],
  ])
    expect(unreadTiming(method, route)).toBeNull();
});

test("unread response timings separate context, access policy and handler work", async () => {
  const { timing, lines, advance } = timer();
  advance(2.25);
  timing.phase("policy");
  advance(1.5);
  timing.phase("handler");
  advance(4.25);
  const response = new Response('{"total":1}', {
    headers: { "cache-control": "private, no-store" },
  });
  expect(timing.finish(response)).toBe(response);
  expect(response.headers.get("server-timing")).toBe(
    "context;dur=2.25, policy;dur=1.50, handler;dur=4.25, total;dur=8.00",
  );
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ total: 1 });
  expect(lines).toEqual([]);
});

test("slow unread logs contain only fixed route, status and numeric phase durations", () => {
  const { timing, lines, advance } = timer();
  advance(4000);
  timing.phase("policy");
  advance(20);
  timing.phase("handler");
  advance(10);
  timing.finish(new Response("{}"));
  expect(lines).toHaveLength(1);
  expect(lines[0].startsWith("[api] slow unread ")).toBe(true);
  expect(JSON.parse(lines[0].slice("[api] slow unread ".length))).toEqual({
    method: "GET",
    route: path,
    status: 200,
    context_ms: 4000,
    policy_ms: 20,
    handler_ms: 10,
    total_ms: 4030,
  });
});

test("unread refusals and context failures finish the active phase, not a nonexistent handler", () => {
  for (const phase of ["context", "policy", "handler"]) {
    const { timing, lines, advance } = timer();
    if (phase !== "context") timing.phase("policy");
    if (phase === "handler") timing.phase("handler");
    advance(3100);
    const response = new Response("{}", { status: 403 });
    expect(timing.finish(response).status).toBe(403);
    const row = JSON.parse(lines[0].slice("[api] slow unread ".length));
    expect(row[`${phase}_ms`]).toBe(3100);
    expect(row.total_ms).toBe(3100);
    expect(row.status).toBe(403);
    for (const other of ["context", "policy", "handler"])
      if (other !== phase) expect(row[`${other}_ms`]).toBe(0);
  }
});

test("unread slow threshold matches the existing greater-than-three-second rule", () => {
  const { timing, lines, advance } = timer();
  advance(3000);
  timing.finish(new Response("{}"));
  expect(lines).toEqual([]);
});

test("unread diagnostics cannot break or finish a response twice when logging fails", () => {
  let now = 0;
  let calls = 0;
  const timing = unreadTiming("GET", path, {
    clock: () => now,
    log: () => {
      calls++;
      throw new Error("SAMPLE unavailable sink");
    },
  });
  if (!timing) throw new Error("Unread timing was not created");
  now = 4000;
  const response = new Response("{}", { status: 401 });
  expect(timing.finish(response)).toBe(response);
  const header = response.headers.get("server-timing");
  now = 9000;
  expect(timing.finish(response)).toBe(response);
  expect(response.headers.get("server-timing")).toBe(header);
  expect(calls).toBe(1);
});
