import { afterAll, beforeAll, expect, test } from "bun:test";
import { tx } from "@sunpride/db/client";
import { queuePhoneCommand } from "../src/core/phone-commands.js";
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
  return { userId, profileId: p.id, deviceId, key, app, ...login.body };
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
  test(`SP-0377 ${app}: bound session survives 90 days and office sign-out still ends it`, async () => {
    const who = await phone(app);
    // Binding is labelled fixture setup; refresh and control HTTP paths below are real.
    await h.db`update registered_devices set bound_subject=${who.userId},credential_id=${"SAMPLE-" + who.deviceId} where id=${who.deviceId}`;
    await h.db`update sessions set expires_at=now()-interval '90 days' where user_id=${who.userId}`;
    await h.db`update access_tokens set expires_at=now()-interval '90 days' where session_id in (select id from sessions where user_id=${who.userId})`;
    const response = await refresh(who);
    expect(response.status).toBe(200);
    const fresh = await response.json();
    expect(
      (
        await h.fetch("/api/me", {
          headers: {
            authorization: `Bearer ${fresh.accessToken}`,
            "x-app": app,
          },
        })
      ).status,
    ).toBe(200);
    expect((await phoneCheck(who)).status).toBe(200);
    await tx(h.db, (t) =>
      queuePhoneCommand(
        t,
        {
          profile_id: who.profileId,
          device_id: who.deviceId,
          app,
          key_id: who.key.keyId,
        },
        "sign_out",
        "SAMPLE office",
      ),
    );
    expect((await refresh(who)).status).toBe(401);
    expect(
      (
        await h.fetch("/api/me", {
          headers: {
            authorization: `Bearer ${fresh.accessToken}`,
            "x-app": app,
          },
        })
      ).status,
    ).toBe(401);
    const terminal = await phoneCheck(who);
    expect(terminal.status).toBe(200);
    expect((await terminal.json()).commands[0].kind).toBe("sign_out");
  });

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

/** Hold a real SQL lock until the test explicitly releases it.
 * @param {(t:any)=>Promise<any>} lock */
async function holdLock(lock) {
  let release = () => {};
  let ready = (/** @type {number} */ _pid) => {};
  const held = new Promise((resolve) => (release = () => resolve(undefined)));
  const locked = new Promise((resolve) => (ready = resolve));
  const holder = tx(h.db, async (t) => {
    const [row] = await t`select pg_backend_pid() as pid`;
    await lock(t);
    ready(row.pid);
    await held;
  });
  const pid = await Promise.race([locked, holder]);
  return {
    pid,
    async release() {
      release();
      await holder;
    },
  };
}

/** @param {any} who */
function phoneCheck(who) {
  return h.fetch("/api/auth/phone-check", {
    method: "POST",
    headers: {
      authorization: `Bearer ${who.sessionToken}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      version: 2,
      app: who.app,
      keyId: who.key.keyId,
      unsentCount: 3,
      acks: [],
    }),
  });
}

/** Observe a real blocked handler statement before exercising the competing request.
 * @param {unknown} pid @param {string} statement */
async function waitForBlockedStatement(pid, statement) {
  const until = performance.now() + 2000;
  while (performance.now() < until) {
    const [row] = await h.db`select pid from pg_stat_activity
      where datname=current_database() and ${pid}::int=any(pg_blocking_pids(pid))
      and query like ${statement}`;
    if (row) return row.pid;
    await Bun.sleep(10);
  }
  throw new Error("Handler did not reach the expected held row");
}

for (const app of ["field-android", "van-android"]) {
  test(`SP-0297 ${app}: changed phone details skip a busy sync row and retry later without skipping integrity checks`, async () => {
    const who = await phone(app);
    const headers = { "x-device-model": "Redmi%20Note%2014" };
    const [before] =
      await h.db`select updated_at::text as stamp from registered_devices where id=${who.deviceId}`;
    const [assessments] =
      await h.db`select count(*)::int as n from device_integrity_assessments where device_id=${who.deviceId}`;
    const lock = await holdLock(
      (t) =>
        t`select id from registered_devices where id=${who.deviceId} for share`,
    );
    const started = performance.now();
    const pending = refresh(who, headers);
    try {
      const early = await Promise.race([
        pending,
        Bun.sleep(1000).then(() => null),
      ]);
      console.info(
        `SP-0297 ${app}: changed-details refresh while sync lock held: ${early ? Math.round(performance.now() - started) + "ms" : "blocked"}`,
      );
      expect(early).not.toBeNull();
      if (!early) throw new Error("Refresh waited for an unrelated lock");
      expect(early.status).toBe(200);
      const [busy] =
        await h.db`select model,updated_at::text as stamp from registered_devices where id=${who.deviceId}`;
      expect(busy).toEqual({ model: "Redmi Note 13", stamp: before.stamp });
      const [after] =
        await h.db`select count(*)::int as n from device_integrity_assessments where device_id=${who.deviceId}`;
      expect(after.n).toBe(assessments.n + 1);
      const flagged = await refresh(who, headers, {
        integrity: { rooted: true, tampered: false },
      });
      expect(flagged.status).toBe(403);
      expect((await flagged.json()).error.code).toBe(
        "device_integrity_blocked",
      );
    } finally {
      await lock.release();
      await pending;
    }
    expect((await refresh(who, headers)).status).toBe(200);
    const [idle] =
      await h.db`select manufacturer,model from registered_devices where id=${who.deviceId}`;
    expect(idle).toEqual({ manufacturer: "Xiaomi", model: "Redmi Note 14" });
  }, 10000);

  test(`SP-0297 ${app}: refresh does not wait for a routine phone check, while office sign-out still ends both tokens`, async () => {
    const who = await phone(app);
    const command = await tx(h.db, (t) =>
      queuePhoneCommand(
        t,
        {
          profile_id: who.profileId,
          device_id: who.deviceId,
          app,
          key_id: who.key.keyId,
        },
        "refresh",
        "SAMPLE office",
      ),
    );
    // Hold a required command row, not the optional check-in report: that report
    // now times out after 100ms, which is too short for deterministic ordering.
    const lock = await holdLock(
      (t) => t`select id from phone_commands where id=${command.id} for update`,
    );
    const check = phoneCheck(who);
    let checkDone = false;
    void check.then(() => {
      checkDone = true;
    });
    /** @type {Promise<Response>|undefined} */ let pending;
    /** @type {Promise<any>|undefined} */ let signout;
    try {
      const checkPid = await waitForBlockedStatement(
        lock.pid,
        "%select pc.* from phone_commands%",
      );
      const started = performance.now();
      pending = refresh(who);
      const early = await Promise.race([
        pending,
        Bun.sleep(1000).then(() => null),
      ]);
      console.info(
        `SP-0297 ${app}: refresh while phone check holds session: ${early ? Math.round(performance.now() - started) + "ms" : "blocked"}`,
      );
      expect(early).not.toBeNull();
      if (!early) throw new Error("Refresh waited for an unrelated lock");
      expect(early.status).toBe(200);
      const fresh = await early.json();
      expect(checkDone).toBe(false);
      expect(
        (
          await h.fetch("/api/me", {
            headers: {
              authorization: `Bearer ${fresh.accessToken}`,
              "x-app": app,
            },
          })
        ).status,
      ).toBe(200);
      // Terminal office actions retain their strong session lock and serialize with
      // the poll. Even an access token issued during the poll ends on sign-out.
      signout = tx(h.db, (t) =>
        queuePhoneCommand(
          t,
          {
            profile_id: who.profileId,
            device_id: who.deviceId,
            app,
            key_id: who.key.keyId,
          },
          "sign_out",
          "SAMPLE office",
        ),
      );
      await waitForBlockedStatement(checkPid, "%for update of s%");
      await lock.release();
      expect((await check).status).toBe(200);
      await signout;
      expect((await refresh(who)).status).toBe(401);
      for (const token of [who.accessToken, fresh.accessToken]) {
        expect(
          (
            await h.fetch("/api/me", {
              headers: { authorization: `Bearer ${token}`, "x-app": app },
            })
          ).status,
        ).toBe(401);
      }
      const terminal = await phoneCheck(who);
      expect(terminal.status).toBe(200);
      expect((await terminal.json()).commands[0].kind).toBe("sign_out");
    } finally {
      await lock.release();
      await check;
      await pending;
      await signout;
    }
  }, 10000);
}
