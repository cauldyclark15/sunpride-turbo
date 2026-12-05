import { afterAll, beforeAll, expect, test } from "bun:test";
import { tx } from "@sunpride/db/client";
import { install as org } from "../src/domains/org/index.js";
import {
  createUser,
  deviceKey,
  nativeSignIn,
  registerDevice,
  startHarness,
} from "./harness.js";

/** Sample identities only; real HTTP handlers and PostgreSQL locks, no phone installation. */
/** @type {import('./harness.js').Harness} */ let h;
const password = "SAMPLE-refresh-password";
const hardware = {
  "x-device-manufacturer": "Xiaomi",
  "x-device-model": "Redmi%20Note%2013",
};

beforeAll(async () => {
  h = await startHarness({ installers: [org] });
}, 30000);
afterAll(async () => {
  await h?.close();
});

/** @param {string} [app] */
async function phone(app = "field-android") {
  const email = `${crypto.randomUUID()}@example.test`;
  const userId = await createUser(h, email, password);
  const [p] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,effective_from)
      values(${userId},${userId},'SAMPLE refresh',${email},'sales','active',now()-interval '1 day') returning id`;
  const key = await deviceKey();
  const deviceId = await registerDevice(h, {
    profileId: p.id,
    orgUnitId: null,
    app,
    key,
  });
  await h.db`update registered_devices set manufacturer='Xiaomi',model='Redmi Note 13' where id=${deviceId}`;
  const login = await nativeSignIn(h, email, password, app, key);
  expect(login.res.status).toBe(200);
  return { userId, deviceId, key, app, ...login.body };
}

/** @param {any} who @param {Record<string,string>} [headers] @param {any} [body] */
function refresh(who, headers = hardware, body = {}) {
  return h.fetch("/api/auth/refresh", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${who.sessionToken}`,
      ...headers,
    },
    body: JSON.stringify({
      version: 2,
      app: who.app,
      deviceKeyId: who.key.keyId,
      integrity: { rooted: false, tampered: false },
      ...body,
    }),
  });
}

for (const app of ["field-android", "van-android"]) {
  test(`SP-0285 ${app}: unchanged phone details do not wait for an in-flight sync's shared row lock`, async () => {
    const who = await phone(app);
    const [before] =
      await h.db`select updated_at::text as stamp from registered_devices where id=${who.deviceId}`;
    const [assessmentsBefore] =
      await h.db`select count(*)::int as n from device_integrity_assessments where device_id=${who.deviceId}`;
    let unlock = () => {};
    let locked = () => {};
    const held = new Promise((resolve) => {
      unlock = () => resolve(undefined);
    });
    const ready = new Promise((resolve) => {
      locked = () => resolve(undefined);
    });
    // reauthorizeDevice uses FOR SHARE during a business transaction. Metadata-only
    // rewrites must not queue behind it when the reported values already match.
    const holder = tx(h.db, async (t) => {
      await t`select id from registered_devices where id=${who.deviceId} for share`;
      locked();
      await held;
    });
    await ready;
    let early;
    const started = performance.now();
    const pending = refresh(who);
    try {
      early = await Promise.race([pending, Bun.sleep(1000).then(() => null)]);
    } finally {
      unlock();
      await holder;
    }
    const response = await pending;
    console.log(
      `${app}: refresh ${Math.round(performance.now() - started)} ms; completed while sync lock held: ${Boolean(early)}`,
    );
    expect(early).not.toBeNull();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.version).toBe(2);
    expect(body.sessionExpiresAt).toBe(who.sessionExpiresAt);
    expect(body.accessToken).not.toBe(who.accessToken);
    const me = await h.fetch("/api/me", {
      headers: { authorization: `Bearer ${body.accessToken}`, "x-app": app },
    });
    expect(me.status).toBe(200);
    const [after] =
      await h.db`select updated_at::text as stamp from registered_devices where id=${who.deviceId}`;
    expect(after.stamp).toBe(before.stamp);
    const [assessmentsAfter] =
      await h.db`select count(*)::int as n from device_integrity_assessments where device_id=${who.deviceId}`;
    expect(assessmentsAfter.n).toBe(assessmentsBefore.n + 1);
  }, 10000);
}

test("SP-0285 refresh still records changed details and preserves absent or invalid fields", async () => {
  const who = await phone();
  expect(
    (await refresh(who, { "x-device-model": "Redmi%20Note%2014" })).status,
  ).toBe(200);
  expect(
    (
      await refresh(who, {
        "x-device-manufacturer": "%",
        "x-device-model": "%00bad",
      })
    ).status,
  ).toBe(200);
  expect((await refresh(who, {})).status).toBe(200);
  const [row] =
    await h.db`select manufacturer,model from registered_devices where id=${who.deviceId}`;
  expect(row).toEqual({ manufacturer: "Xiaomi", model: "Redmi Note 14" });
});

test("SP-0285 refresh still refuses a wrong app/key, ended session, disabled account and lost phone", async () => {
  const who = await phone();
  expect((await refresh(who, hardware, { app: "van-android" })).status).toBe(
    401,
  );
  expect(
    (await refresh(who, hardware, { deviceKeyId: "0".repeat(64) })).status,
  ).toBe(401);
  await h.db`insert into company_phone_custody(key_id,device_id,state) values(${who.key.keyId},${who.deviceId},'lost')`;
  expect((await refresh(who)).status).toBe(403);
  await h.db`update company_phone_custody set state='assigned' where key_id=${who.key.keyId}`;
  await h.db`update users set disabled_at=now() where id=${who.userId}`;
  expect((await refresh(who)).status).toBe(401);
  await h.db`update users set disabled_at=null where id=${who.userId}`;
  await h.fetch("/api/auth/sign-out", {
    method: "POST",
    headers: {
      authorization: `Bearer ${who.sessionToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ version: 2 }),
  });
  expect((await refresh(who)).status).toBe(401);
});

test("SP-0285 refresh still checks phone status and fresh integrity reports", async () => {
  const who = await phone();
  expect(
    (
      await refresh(who, hardware, {
        integrity: { rooted: "no", tampered: false },
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await refresh(who, hardware, {
        integrity: { rooted: true, tampered: false },
      })
    ).status,
  ).toBe(403);
  // A clean current self-report supersedes only that source, not a flagged MDM observation.
  expect((await refresh(who)).status).toBe(200);
  await h.db`insert into device_integrity_assessments(device_id,rooted,tampered,source,observed_at,expires_at,evidence)
    values(${who.deviceId},false,true,'mdm',now(),now()+interval '1 day',${{ sample: true }})`;
  expect((await refresh(who)).status).toBe(403);
  await h.db`update registered_devices set status='suspended' where id=${who.deviceId}`;
  expect((await refresh(who)).status).toBe(403);
  await h.db`update registered_devices set status='revoked' where id=${who.deviceId}`;
  expect((await refresh(who)).status).toBe(403);
});
