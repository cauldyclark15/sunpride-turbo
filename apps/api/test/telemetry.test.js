import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createUser,
  deviceKey,
  nativeSignIn,
  profileStore,
  startHarness,
} from "./harness.js";
import {
  INSTALL_POLICY,
  MAX_EVENTS,
  purgeTelemetry,
  serverSignature,
} from "../src/core/telemetry.js";
import { mask } from "../src/core/redact.js";

/** @type {import('./harness.js').Harness} */
let h;
/** @type {ReturnType<typeof profileStore>} */
let profiles;
beforeAll(async () => {
  h = await startHarness({
    installers: [
      (/** @type {any} */ router) => {
        router.get("/api/v1/sample-boom/:id", () => {
          throw new Error("boom for rep@example.com at +63 917 555 1234");
        });
        router.get("/api/v1/sample-ok", () => ({ ok: true }));
      },
    ],
  });
  profiles = profileStore(h);
});
afterAll(async () => {
  await h?.close();
});

const uuid = () => crypto.randomUUID();
/** @param {Record<string, any>} [extra] */
const event = (extra = {}) => ({
  id: uuid(),
  ts: new Date().toISOString(),
  type: "session_start",
  screen: "today",
  props: { reason: "launch" },
  ...extra,
});
/** @param {any[]} events @param {Record<string, any>} [extra] */
const batch = (events, extra = {}) => ({
  app: "web",
  app_version: "abc1234567",
  build: "abc1234567",
  install_id: uuid(),
  session_id: uuid(),
  platform: { os: "Android", browser: "Chrome 131", network: "wifi" },
  events,
  ...extra,
});
/** @param {unknown} body @param {Record<string, string>} [headers] */
const send = (body, headers = {}) =>
  h.fetch("/api/v1/telemetry/batch", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
/** @param {string} id */
const row = async (id) =>
  (await h.db`select * from telemetry_events where id = ${id}`)[0];

describe("telemetry batch", () => {
  test("accepts a valid anonymous batch and stores every column", async () => {
    const e = event();
    const b = batch([e]);
    const res = await send(b);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      accepted: 1,
      duplicates: 0,
      rejected: 0,
    });
    const r = await row(e.id);
    expect(r.app).toBe("web");
    expect(r.type).toBe("session_start");
    expect(r.screen).toBe("today");
    expect(r.install_id).toBe(b.install_id);
    expect(r.session_id).toBe(b.session_id);
    expect(r.app_version).toBe("abc1234567");
    expect(r.profile_id).toBeNull();
    expect(r.role).toBeNull();
    expect(r.props).toEqual({ reason: "launch" });
    expect(r.platform).toEqual({
      os: "Android",
      browser: "Chrome 131",
      network: "wifi",
    });
    expect(new Date(r.ts).toISOString()).toBe(e.ts);
  });

  test("is idempotent on event id", async () => {
    const b = batch([event(), event()]);
    expect(await (await send(b)).json()).toEqual({
      accepted: 2,
      duplicates: 0,
      rejected: 0,
    });
    expect(await (await send(b)).json()).toEqual({
      accepted: 0,
      duplicates: 2,
      rejected: 0,
    });
  });

  test("sendBeacon text/plain bodies are accepted", async () => {
    const e = event();
    const res = await send(JSON.stringify(batch([e])), {
      "content-type": "text/plain;charset=UTF-8",
    });
    expect(res.status).toBe(200);
    expect((await row(e.id)).type).toBe("session_start");
  });

  test("a web session cookie attaches profile, role and branch", async () => {
    const email = `${uuid()}@example.test`;
    const userId = await createUser(h, email, "telemetry test secret");
    const branch = uuid();
    const p = profiles.set(userId, { role: "manager", orgUnitId: branch });
    const signIn = await h.fetch("/api/auth/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "telemetry test secret" }),
    });
    const cookie = (signIn.headers.get("set-cookie") ?? "").split(";")[0];
    const e = event();
    expect((await send(batch([e]), { cookie })).status).toBe(200);
    const r = await row(e.id);
    expect([r.profile_id, r.role, r.branch_id]).toEqual([
      p.id,
      "manager",
      branch,
    ]);
  });

  test("a phone app's access bearer attaches identity; a bad bearer stays anonymous", async () => {
    const email = `${uuid()}@example.test`;
    const userId = await createUser(h, email, "telemetry phone secret");
    const p = profiles.set(userId, { role: "sales", orgUnitId: uuid() });
    const key = await deviceKey();
    const { body } = await nativeSignIn(
      h,
      email,
      "telemetry phone secret",
      "field-android",
      {
        keyId: key.keyId,
        publicKeySpki: key.publicKeySpki,
      },
    );
    const e = event();
    const res = await send(batch([e], { app: "field_android" }), {
      authorization: `Bearer ${body.accessToken}`,
      "x-app": "field-android",
    });
    expect(res.status).toBe(200);
    expect([(await row(e.id)).profile_id, (await row(e.id)).role]).toEqual([
      p.id,
      "sales",
    ]);
    const anon = event();
    const bad = await send(batch([anon], { app: "van_android" }), {
      authorization: "Bearer spa_not-a-real-access-token-at-all",
    });
    expect(bad.status).toBe(200);
    expect((await row(anon.id)).profile_id).toBeNull();
  });

  test("malformed batches are refused with 400", async () => {
    expect((await send({})).status).toBe(400);
    expect((await send("{not json")).status).toBe(400);
    expect((await send(batch([event()], { app: "ios" }))).status).toBe(400);
    expect((await send(batch([event()], { install_id: "abc" }))).status).toBe(
      400,
    );
    expect((await send(batch([event()], { session_id: 7 }))).status).toBe(400);
    expect((await send(batch([]))).status).toBe(400);
    const many = Array.from({ length: MAX_EVENTS + 1 }, () => event());
    expect((await send(batch(many))).status).toBe(400);
  });

  test("unknown types and bad events are skipped one by one, not the whole batch", async () => {
    const good = event();
    const b = batch([
      good,
      event({ type: "keystroke" }),
      event({ id: "not-a-uuid" }),
      event({ ts: "yesterday-ish" }),
      event({ props: { blob: "x".repeat(9000) } }),
    ]);
    const res = await send(b);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      accepted: 1,
      duplicates: 0,
      rejected: 4,
    });
    expect(await row(good.id)).toBeDefined();
  });

  test("a body over 256 KB is refused with 413", async () => {
    const big = batch([event({ props: { pad: "x".repeat(270 * 1024) } })]);
    expect((await send(big)).status).toBe(413);
  });

  test("client time is clamped to 30 days around receipt", async () => {
    const old = event({ ts: "2001-01-01T00:00:00Z" });
    const future = event({ ts: Date.now() + 400 * 86_400_000 });
    await send(batch([old, future]));
    const day = 86_400_000;
    const oldTs = new Date((await row(old.id)).ts).getTime();
    const futureTs = new Date((await row(future.id)).ts).getTime();
    expect(Math.abs(oldTs - (Date.now() - 30 * day))).toBeLessThan(60_000);
    expect(Math.abs(futureTs - (Date.now() + 30 * day))).toBeLessThan(60_000);
  });

  test("redacts messages and frames, caps lengths and drops personal prop keys", async () => {
    const err = event({
      type: "error",
      props: {
        kind: "js",
        error_type: "TypeError",
        signature: "ABCDEF0123456789",
        message: `Failed for rep@example.com with Bearer abc.def.ghi phone +63 917 555 1234 lat=14.5995 ${"~".repeat(300)}`,
        frames: Array.from(
          { length: 31 },
          (_, i) => `at f${i} (app.js:1:${i}) ${"~".repeat(210)}`,
        ),
        name: "Juan Dela Cruz",
        phone: "09175551234",
        value: "typed by the user",
        customer_email: "x@y.z",
        tin: "123-456-789",
        field: "tin",
        nested: { address: "1 Main St", ok: true },
      },
    });
    const perm = event({
      type: "permission",
      props: { name: "camera", result: "granted" },
    });
    const permBad = event({
      type: "permission",
      props: { name: "Juan", result: "granted" },
    });
    const perf = event({ type: "perf", props: { metric: "LCP", value: 1234 } });
    await send(batch([err, perm, permBad, perf]));
    const r = await row(err.id);
    expect(r.signature).toBe("abcdef0123456789");
    expect(r.props.message.length).toBeLessThanOrEqual(300);
    expect(r.props.message).toContain("[email]");
    expect(r.props.message).toContain("Bearer [redacted]");
    expect(r.props.message).toContain("[phone]");
    expect(r.props.message).toContain("lat=[coordinate]");
    expect(r.props.message).not.toContain("rep@example.com");
    expect(r.props.frames.length).toBe(30);
    for (const f of r.props.frames) expect(f.length).toBeLessThanOrEqual(200);
    for (const k of ["name", "phone", "value", "customer_email", "tin"])
      expect(r.props).not.toHaveProperty(k);
    expect(r.props.field).toBe("tin");
    expect(r.props.nested).toEqual({ ok: true });
    expect((await row(perm.id)).props).toEqual({
      name: "camera",
      result: "granted",
    });
    expect((await row(permBad.id)).props).toEqual({ result: "granted" });
    expect((await row(perf.id)).props).toEqual({ metric: "LCP", value: 1234 });
  });

  test("the shared redactor matches the Field app's Redactor.mask", () => {
    expect(mask('{"email":"a@b.co"}')).toBe("[request body]");
    // Deliberately invalid token-shaped input, never a copied credential.
    const token = [
      "eyJ" + "a".repeat(20),
      "eyJ" + "b".repeat(20),
      "c".repeat(30),
    ].join(".");
    expect(mask(`token ${token}`)).toBe("token [token]");
    expect(mask("at 14.59951, 120.98422 now")).toBe("at [coordinates] now");
    expect(mask("name: Juan Dela Cruz; ok")).toBe("name=[redacted]; ok");
    expect(mask(`blob ${"A".repeat(70)}`)).toBe("blob [encoded data]");
  });

  test(`over ${INSTALL_POLICY.limit} batches in 10 minutes from one install is refused with 429`, async () => {
    const install = uuid();
    for (let i = 0; i < INSTALL_POLICY.limit; i++)
      expect(
        (await send(batch([event()], { install_id: install }))).status,
      ).toBe(200);
    const res = await send(batch([event()], { install_id: install }));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await send(batch([event()]))).status).toBe(200);
  });
});

describe("server errors", () => {
  test("a thrown handler records an app='api' error row with the route template, never the body", async () => {
    const res = await h.fetch(`/api/v1/sample-boom/${uuid()}?q=secret`);
    expect(res.status).toBe(500);
    await h.app.serverErrors.flush();
    const rows =
      await h.db`select * from telemetry_events where app = 'api' and props->>'endpoint' = 'GET /api/v1/sample-boom/:id'`;
    expect(rows.length).toBe(1);
    const r = rows[0];
    expect(r.type).toBe("error");
    expect(r.signature).toMatch(/^[0-9a-f]{16}$/);
    expect(r.props.kind).toBe("server");
    expect(r.props.http_status).toBe(500);
    expect(r.props.error_type).toBe("Error");
    expect(r.props.message).toBe("boom for [email] at [phone]");
    expect(r.props.frames.length).toBeGreaterThan(0);
    expect(r.props.duration_ms).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(r.props)).not.toContain("secret");
    // The same bug gives the same signature.
    await h.fetch(`/api/v1/sample-boom/${uuid()}`);
    await h.app.serverErrors.flush();
    const again =
      await h.db`select distinct signature from telemetry_events where props->>'endpoint' = 'GET /api/v1/sample-boom/:id'`;
    expect(again.length).toBe(1);
  });

  test("successful and 4xx responses record nothing", async () => {
    const before = (
      await h.db`select count(*)::int n from telemetry_events where app = 'api'`
    )[0].n;
    expect((await h.fetch("/api/v1/sample-ok")).status).toBe(200);
    expect((await send({})).status).toBe(400);
    await h.app.serverErrors.flush();
    const after = (
      await h.db`select count(*)::int n from telemetry_events where app = 'api'`
    )[0].n;
    expect(after).toBe(before);
  });

  test("signature ignores line numbers and install paths", () => {
    const a = serverSignature("Error", [
      "fn (/app/apps/api/src/core/x.js:10:5)",
    ]);
    const b = serverSignature("Error", [
      "fn (/home/jc/w/apps/api/src/core/x.js:99:1)",
    ]);
    expect(a).toBe(b);
    expect(
      serverSignature("TypeError", ["fn (/app/apps/api/src/core/x.js:10:5)"]),
    ).not.toBe(a);
  });
});

describe("retention", () => {
  test("a daily Manila job deletes rows older than 90 days only", async () => {
    const task = h.app.scheduler.tasks.find(
      (t) => t.name === "telemetry.retention",
    );
    expect(task).toBeDefined();
    expect(
      new Date(/** @type {any} */ (task).next() + 28_800_000)
        .toISOString()
        .slice(11, 16),
    ).toBe("03:30");
    const oldId = uuid();
    const keepId = uuid();
    await h.db`insert into telemetry_events (id, received_at, ts, app, type) values
      (${oldId}, now() - interval '91 days', now() - interval '91 days', 'web', 'session_start'),
      (${keepId}, now() - interval '89 days', now() - interval '89 days', 'web', 'session_start')`;
    expect(await purgeTelemetry(h.db)).toBeGreaterThanOrEqual(1);
    expect(await row(oldId)).toBeUndefined();
    expect(await row(keepId)).toBeDefined();
  });
});
