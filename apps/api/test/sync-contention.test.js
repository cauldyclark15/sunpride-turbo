import { afterAll, beforeAll, expect, test } from "bun:test";
import { tx } from "@sunpride/db/client";
import { actorFor } from "../src/core/context.js";
import { reauthorizeDevice } from "../src/core/devices.js";
import { ApiError } from "../src/core/errors.js";
import { registerOp, registerProjection } from "../src/core/sync.js";
import { assertLegacyZAllowed } from "../src/domains/storepos/legacy-z.js";
import {
  boundDevice,
  profileStore,
  signedPost,
  startHarness,
} from "./harness.js";

// Sample identities and one tiny projection/operation; real HTTP, P-256 signatures,
// PostgreSQL row locks, change rows and durable receipts. No phone or live data.
/** @type {import('./harness.js').Harness} */ let h;
/** @type {ReturnType<typeof profileStore>} */ let profiles;
beforeAll(async () => {
  h = await startHarness();
  profiles = profileStore(h);
  registerOp("test.contention", async (ctx) => {
    await ctx.change(
      "test",
      ctx.op.clientOpId,
      `profile:${ctx.actor.profileId}`,
    );
    return { entityId: ctx.op.clientOpId };
  });
  registerOp("test.legacyZ", async (ctx) => {
    // Match the store operation adapter: a domain refusal is a per-op result.
    try {
      await assertLegacyZAllowed(ctx.db, ctx.device);
    } catch (error) {
      if (error instanceof ApiError) ctx.reject(error.code);
      throw error;
    }
  });
  registerProjection("test.contention", () => ({
    data: { rows: [] },
    next: null,
  }));
});
afterAll(async () => {
  await h?.close();
});

const headers = {
  "x-device-manufacturer": "Xiaomi",
  "x-device-model": "Redmi%20Note%2013",
  "x-app-version-code": "42",
  "x-app-version-name": "1.0.0-beta.42",
};
const stale = new Date("2001-01-01T00:00:00Z");
/** @param {any} d */
function batch(d) {
  return {
    version: 2,
    app: d.app,
    deviceId: d.deviceId,
    scopeId: d.profile.orgUnitId,
    operations: [
      {
        clientOpId: crypto.randomUUID(),
        opType: "test.contention",
        clientTime: Date.now(),
        dependsOn: [],
        payload: {},
      },
    ],
  };
}
/** @param {any} d */
async function metadata(d) {
  const [row] =
    await h.db`select last_seen_at,manufacturer,model,app_version_code,app_version_name,app_version_seen_at
    from registered_devices where id=${d.deviceId}`;
  return row;
}
/** Keep a real competing transaction open until assertions finish.
 * @param {(t:any)=>Promise<any>} lock */
async function hold(lock) {
  let unlock = () => {};
  let ready = (/** @type {number} */ _pid) => {};
  const held = new Promise((resolve) => (unlock = () => resolve(undefined)));
  const locked = new Promise((resolve) => (ready = resolve));
  const done = tx(h.db, async (t) => {
    const [row] = await t`select pg_backend_pid() as pid`;
    await lock(t);
    ready(row.pid);
    await held;
  });
  const pid = await Promise.race([locked, done]);
  return {
    pid,
    async release() {
      unlock();
      await done;
    },
  };
}

for (const app of ["field-android", "van-android"]) {
  for (const path of ["/api/sync/push", "/api/sync/pull"]) {
    test(`SP-0348 ${app} ${path} skips optional phone details while another operation holds its shared lock`, async () => {
      const d = await boundDevice(h, profiles, { app });
      await h.db`update registered_devices set last_seen_at=${stale},app_version_seen_at=${stale},
        manufacturer='Old maker',model='Old model',app_version_code=1,app_version_name='old' where id=${d.deviceId}`;
      const before = await metadata(d);
      // Van version reports are required by the legacy Z/PIN gate, not optional.
      const report =
        app === "van-android"
          ? {
              "x-device-manufacturer": headers["x-device-manufacturer"],
              "x-device-model": headers["x-device-model"],
            }
          : headers;
      const actor = await actorFor(h.db, d.userId);
      const lock = await hold((t) =>
        reauthorizeDevice(t, /** @type {any} */ (actor), d.deviceId),
      );
      const pushBody = batch(d);
      const body = path.endsWith("push")
        ? pushBody
        : {
            version: 2,
            app,
            deviceId: d.deviceId,
            scopes: [
              {
                scopeId: d.profile.orgUnitId,
                projection: "test.contention",
                params: {},
              },
            ],
          };
      const started = performance.now();
      const pending = signedPost(h, d, path, body, { headers: report });
      try {
        const early = await Promise.race([
          pending,
          Bun.sleep(1000).then(() => null),
        ]);
        console.info(
          `SP-0348 ${app} ${path}: ${Math.round(performance.now() - started)}ms; completed with shared lock held: ${Boolean(early)}`,
        );
        if (!early) {
          const blocked =
            await h.db`select query from pg_stat_activity where datname=current_database()
            and ${lock.pid}::int=any(pg_blocking_pids(pid))`;
          console.info(
            "SP-0348 blocked statements:",
            blocked.map((/** @type {any} */ r) => r.query),
          );
        }
        expect(early).not.toBeNull();
        if (!early) throw new Error("Optional phone reporting blocked sync");
        expect(early.res.status).toBe(200);
        expect(await metadata(d)).toEqual(before);
        if (path.endsWith("push")) {
          expect(early.body.results[0].status).toBe("applied");
          const replay = await signedPost(h, d, path, body, {
            headers: report,
          });
          expect(replay.body.results[0]).toEqual({
            ...early.body.results[0],
            status: "duplicate",
          });
          const [rows] =
            await h.db`select count(*)::int as n from change_log where entity_id=${pushBody.operations[0].clientOpId}`;
          expect(rows.n).toBe(1);
        } else {
          expect(early.body.bundles[0].data).toEqual({ rows: [] });
          expect(early.body.nextCursor).toBeString();
        }
      } finally {
        await lock.release();
        await pending;
      }
      // The next verified request retries the optional reporting instead of losing it.
      const retryStarted = Date.now();
      expect(
        (await signedPost(h, d, path, body, { headers: report })).res.status,
      ).toBe(200);
      const after = await metadata(d);
      expect(after).toMatchObject({
        manufacturer: "Xiaomi",
        model: "Redmi Note 13",
        app_version_code: app === "van-android" ? 1 : 42,
        app_version_name: app === "van-android" ? "old" : "1.0.0-beta.42",
      });
      expect(+after.last_seen_at).toBeGreaterThanOrEqual(retryStarted - 1000);
      if (app === "van-android")
        expect(after.app_version_seen_at).toEqual(stale);
      else
        expect(+after.app_version_seen_at).toBeGreaterThanOrEqual(
          retryStarted - 1000,
        );
    }, 10000);
  }

  test(`SP-0348 ${app} suspension still waits for the required operation guard and refuses new work and receipt replay`, async () => {
    const d = await boundDevice(h, profiles, { app });
    const original = batch(d);
    expect(
      (await signedPost(h, d, "/api/sync/push", original)).body.results[0]
        .status,
    ).toBe("applied");
    const fresh = batch(d);
    // Uncommitted suspension is invisible to the initial proof read. Optional reporting
    // must skip it, but the per-operation FOR SHARE must still wait and see the new status.
    const lock = await hold(
      (t) =>
        t`update registered_devices set status='suspended' where id=${d.deviceId}`,
    );
    const pending = Promise.all(
      [original, fresh].map((body) => signedPost(h, d, "/api/sync/push", body)),
    );
    try {
      const until = performance.now() + 2000;
      let guarded = 0;
      while (performance.now() < until && guarded < 2) {
        const [row] =
          await h.db`select count(*)::int as n from pg_stat_activity where datname=current_database()
          and ${lock.pid}::int=any(pg_blocking_pids(pid)) and query like '%select * from registered_devices%for share%'`;
        guarded = row.n;
        if (guarded < 2) await Bun.sleep(10);
      }
      expect(guarded).toBe(2);
    } finally {
      await lock.release();
      await pending;
    }
    for (const response of await pending) {
      expect(response.res.status).toBe(403);
      expect(response.body.error.code).toBe("device_suspended");
    }
    const [receipts] =
      await h.db`select count(*)::int as n from op_receipts where device_id=${d.deviceId}`;
    expect(receipts.n).toBe(1);
    const [changes] =
      await h.db`select count(*)::int as n from change_log where entity_id=${fresh.operations[0].clientOpId}`;
    expect(changes.n).toBe(0);
  }, 10000);
}

test("SP-0348 a van build report remains required before the legacy Z/PIN decision", async () => {
  const d = await boundDevice(h, profiles, { app: "van-android" });
  await assertLegacyZAllowed(h.db, { id: d.deviceId });
  const body = batch(d);
  body.operations[0].opType = "test.legacyZ";
  const actor = await actorFor(h.db, d.userId);
  const lock = await hold((t) =>
    reauthorizeDevice(t, /** @type {any} */ (actor), d.deviceId),
  );
  const pending = signedPost(h, d, "/api/sync/push", body, { headers });
  try {
    const until = performance.now() + 2000;
    let reporting = false;
    while (performance.now() < until && !reporting) {
      const rows =
        await h.db`select pid from pg_stat_activity where datname=current_database()
        and ${lock.pid}::int=any(pg_blocking_pids(pid)) and query like '%update registered_devices%app_version_code%'`;
      reporting = rows.length === 1;
      if (!reporting) await Bun.sleep(10);
    }
    expect(reporting).toBe(true);
    expect((await metadata(d)).app_version_code).toBeNull();
  } finally {
    await lock.release();
    await pending;
  }
  const response = await pending;
  expect(response.res.status).toBe(200);
  expect(response.body.results[0]).toMatchObject({
    status: "rejected",
    code: "unsupported_operation",
    kept: true,
  });
  expect((await metadata(d)).app_version_code).toBe(42);
});

test("SP-0348 invalid device proof never refreshes optional phone details", async () => {
  const d = await boundDevice(h, profiles);
  await h.db`update registered_devices set last_seen_at=${stale} where id=${d.deviceId}`;
  const before = await metadata(d);
  const bad = await signedPost(h, d, "/api/sync/push", batch(d), {
    headers,
    signedBody: "tampered",
  });
  expect(bad.res.status).toBe(401);
  expect(await metadata(d)).toEqual(before);
  const [receipts] =
    await h.db`select count(*)::int as n from op_receipts where device_id=${d.deviceId}`;
  expect(receipts.n).toBe(0);
});
