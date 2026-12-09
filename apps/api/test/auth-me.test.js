import { afterAll, beforeAll, expect, test } from "bun:test";
import { tx } from "@sunpride/db/client";
import { lockPhoneKey } from "../src/core/phone-custody.js";
import { install as org } from "../src/domains/org/index.js";
import {
  createUser,
  deviceKey,
  nativeSignIn,
  registerDevice,
  startHarness,
} from "./harness.js";

// Sample accounts, real HTTP authentication/profile readers and PostgreSQL locks.
/** @type {import('./harness.js').Harness} */ let h;
/** @type {string} */ let root;
const password = "SAMPLE-me-password";

beforeAll(async () => {
  h = await startHarness({ installers: [org] });
  const [unit] =
    await h.db`insert into org_units(organization_id,code,name,type_code,status,effective_from)
    values('sunpride','SUNPRIDE','SAMPLE company','NATIONAL','active',now()-interval '1 day') returning id`;
  root = unit.id;
}, 30000);
afterAll(async () => {
  await h?.close();
});

/** @param {string} app */
async function person(app) {
  const email = `${crypto.randomUUID()}@example.test`;
  const userId = await createUser(h, email, password);
  const [profile] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id,effective_from)
    values(${userId},${userId},'SAMPLE profile check',${email},'sales','active',${root},now()-interval '1 day') returning id`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason)
    values(${profile.id},${root},'sales',now()-interval '1 day',${userId},'SAMPLE fixture')`;
  const key = await deviceKey();
  const deviceId =
    app === "web"
      ? null
      : await registerDevice(h, {
          profileId: profile.id,
          orgUnitId: root,
          app,
          key,
        });
  const signed =
    app === "web"
      ? {
          res: await h.fetch("/api/auth/sign-in", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email, password }),
          }),
          body: null,
        }
      : await nativeSignIn(h, email, password, app, key);
  const login = signed.res;
  expect(login.status).toBe(200);
  const body = signed.body ?? (await login.json());
  const [session] = await h.db`select id from sessions where user_id=${userId}`;
  /** @type {Record<string,string>} */
  const headers =
    app === "web"
      ? {
          cookie: (login.headers.get("set-cookie") ?? "").split(";")[0],
        }
      : {
          authorization: `Bearer ${body.accessToken}`,
          "x-app": app,
          "x-device-key-id": key.keyId,
          "x-device-public-key": key.publicKeySpki,
        };
  return {
    app,
    userId,
    profileId: profile.id,
    sessionId: session.id,
    deviceId,
    key,
    headers,
  };
}

/** Hold an actual lock until the HTTP response has had a chance to finish.
 * @param {(t:any)=>Promise<any>} lock @param {()=>Promise<Response>} request */
async function whileLocked(lock, request) {
  let unlock = () => {};
  let locked = () => {};
  const held = new Promise((resolve) => {
    unlock = () => resolve(undefined);
  });
  const ready = new Promise((resolve) => {
    locked = () => resolve(undefined);
  });
  const holder = tx(h.db, async (t) => {
    await lock(t);
    locked();
    await held;
  });
  await Promise.race([ready, holder]);
  const started = performance.now();
  const pending = request().then(async (r) => ({
    status: r.status,
    body: await r.json(),
    ms: Math.round(performance.now() - started),
  }));
  let early;
  try {
    early = await Promise.race([pending, Bun.sleep(1000).then(() => null)]);
  } finally {
    unlock();
    await holder;
  }
  const result = await pending;
  console.log(
    `GET /api/me: ${result.ms} ms; completed before unlock: ${Boolean(early)}`,
  );
  expect(early).not.toBeNull();
  expect(result.status).toBe(200);
  return result.body;
}

for (const app of ["field-android", "web"]) {
  test(`SP-0286 ${app}: profile reads skip a busy optional session activity update, then retry it`, async () => {
    const who = await person(app);
    const stale = new Date(Date.now() - 300_000);
    await h.db`update sessions set last_seen_at=${stale} where id=${who.sessionId}`;
    const body = await whileLocked(
      (t) => t`select id from sessions where id=${who.sessionId} for update`,
      () => h.fetch("/api/me", { headers: who.headers }),
    );
    expect(body.profile.id).toBe(who.profileId);
    const [skipped] =
      await h.db`select last_seen_at from sessions where id=${who.sessionId}`;
    expect(+skipped.last_seen_at).toBe(+stale);
    const beforeRetry = Date.now();
    expect((await h.fetch("/api/me", { headers: who.headers })).status).toBe(
      200,
    );
    const [updated] =
      await h.db`select last_seen_at from sessions where id=${who.sessionId}`;
    expect(+updated.last_seen_at).toBeGreaterThanOrEqual(beforeRetry - 1000);
    await Promise.all(
      Array.from({ length: 3 }, () =>
        h.fetch("/api/me", { headers: who.headers }),
      ),
    );
    const [throttled] =
      await h.db`select last_seen_at from sessions where id=${who.sessionId}`;
    expect(+throttled.last_seen_at).toBe(+updated.last_seen_at);
  });
}

for (const app of ["field-android", "van-android"]) {
  test(`SP-0286 ${app}: an existing phone does not wait for the registration lock`, async () => {
    const who = await person(app);
    const body = await whileLocked(
      (t) => lockPhoneKey(t, who.key.keyId),
      () => h.fetch("/api/me", { headers: who.headers }),
    );
    expect(body.device).toMatchObject({
      id: who.deviceId,
      status: "active",
      bound: false,
    });
    expect(body.scope.orgUnitIds).toEqual([root]);
    expect(
      await h.db`select id from phone_registration_requests where profile_id=${who.profileId}`,
    ).toHaveLength(0);
  });
}

test("SP-0286 existing-phone checks still validate app, key, custody and current phone status", async () => {
  const who = await person("field-android");
  const me = (headers = who.headers) => h.fetch("/api/me", { headers });
  expect((await me({ ...who.headers, "x-app": "van-android" })).status).toBe(
    400,
  );
  expect(
    (await me({ ...who.headers, "x-device-key-id": "0".repeat(64) })).status,
  ).toBe(400);
  expect(
    (await me({ ...who.headers, "x-device-public-key": "bad" })).status,
  ).toBe(400);
  await h.db`insert into company_phone_custody(key_id,device_id,state) values(${who.key.keyId},${who.deviceId},'lost')`;
  expect((await me()).status).toBe(403);
  await h.db`update company_phone_custody set state='assigned' where key_id=${who.key.keyId}`;
  for (const status of ["suspended", "revoked"]) {
    await h.db`update registered_devices set status=${status} where id=${who.deviceId}`;
    const r = await me();
    expect(r.status).toBe(200);
    expect((await r.json()).device.status).toBe(status);
  }
});

test("SP-0286 a stale activity timestamp does not bypass ended-session or disabled-account checks", async () => {
  const who = await person("field-android");
  await h.db`update sessions set revoked_at=now(),last_seen_at=null where id=${who.sessionId}`;
  expect((await h.fetch("/api/me", { headers: who.headers })).status).toBe(401);
  await h.db`update sessions set revoked_at=null where id=${who.sessionId}`;
  await h.db`update users set disabled_at=now() where id=${who.userId}`;
  expect((await h.fetch("/api/me", { headers: who.headers })).status).toBe(401);
  await h.db`update users set disabled_at=null where id=${who.userId}`;
  await h.db`update profiles set status='disabled' where id=${who.profileId}`;
  expect((await h.fetch("/api/me", { headers: who.headers })).status).toBe(403);
});

test("SP-0325 account timings belong to each actual response, including refusals, and never echo caller identifiers", async () => {
  const who = await person("field-android");
  const headers = {
    ...who.headers,
    "x-me-trace-id": who.profileId,
    "x-request-id": "SAMPLE-sensitive",
  };
  const first = await h.fetch("/api/me?ignored=SAMPLE-sensitive", { headers });
  expect(first.status).toBe(200);
  expect((await first.json()).profile.id).toBe(who.profileId);
  const trace = first.headers.get("x-me-trace-id");
  expect(trace).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  expect(trace).not.toBe(who.profileId);
  const phases = first.headers.get("server-timing");
  expect(phases).toMatch(
    /^app;dur=\d+\.\d, auth;dur=\d+\.\d, access;dur=\d+\.\d, profile;dur=\d+\.\d$/,
  );
  expect(phases).not.toContain("SAMPLE");
  // Real response metadata through the real ingestion path; the phone elapsed
  // value is a labelled synthetic example, NOT a live latency measurement.
  const eventId = crypto.randomUUID();
  const diagnostics = {
    endpoint: "GET /api/me",
    method: "GET",
    status: 200,
    duration_ms: 4000,
    offline: false,
    request_id: trace,
    ...Object.fromEntries(
      [
        ...String(phases).matchAll(/(app|auth|access|profile);dur=([\d.]+)/g),
      ].map((m) => [`${m[1]}_ms`, Number(m[2])]),
    ),
  };
  const uploaded = await h.fetch("/api/v1/telemetry/batch", {
    method: "POST",
    headers: { ...who.headers, "content-type": "application/json" },
    body: JSON.stringify({
      app: "field_android",
      app_version: "SAMPLE-SP0325",
      build: "SAMPLE",
      install_id: crypto.randomUUID(),
      events: [
        {
          id: eventId,
          ts: new Date().toISOString(),
          type: "api_call",
          props: diagnostics,
        },
      ],
    }),
  });
  expect(uploaded.status).toBe(200);
  expect((await uploaded.json()).accepted).toBe(1);
  const [stored] =
    await h.db`select props from telemetry_events where id=${eventId}`;
  expect(stored.props).toEqual(diagnostics);
  await h.db`update sessions set revoked_at=now() where id=${who.sessionId}`;
  const refused = await h.fetch("/api/me", { headers });
  expect(refused.status).toBe(401);
  expect(refused.headers.get("x-me-trace-id")).not.toBe(trace);
  expect(refused.headers.get("server-timing")).toContain("auth;dur=");
  expect((await refused.json()).error.code).toBe("unauthenticated");
  const health = await h.fetch("/healthz");
  expect(health.headers.has("server-timing")).toBe(false);
  expect(health.headers.has("x-me-trace-id")).toBe(false);
});
