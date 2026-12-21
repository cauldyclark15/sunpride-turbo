import { afterAll, beforeAll, expect, test } from "bun:test";
import { tx } from "@sunpride/db/client";
import { actorFor } from "../src/core/context.js";
import { registerOp } from "../src/core/sync.js";
import { scopedDevice } from "../src/domains/integrity/governance.js";
import {
  boundDevice,
  challenge,
  profileStore,
  signedPost,
  startHarness,
} from "./harness.js";

// Sample identities; real office guard, HTTP, PostgreSQL FK/row locks and signed
// requests. This is not production telemetry or a physical-phone workflow.
/** @type {import('./harness.js').Harness} */ let h;
/** @type {ReturnType<typeof profileStore>} */ let profiles;
/** @type {import('../src/core/context.js').Actor|null} */ let office;
beforeAll(async () => {
  h = await startHarness();
  profiles = profileStore(h);
  const boss = await boundDevice(h, profiles, { role: "super_admin" });
  office = await actorFor(h.db, boss.userId);
  registerOp("test.officeContention", () => ({ entityId: null }));
});
afterAll(async () => {
  await h?.close();
});

/** Hold the production office guard, without changing the device's primary key.
 * @param {string} deviceId @param {boolean} [suspend] */
async function holdOffice(deviceId, suspend = false) {
  let unlock = () => {};
  let ready = (/** @type {number} */ _pid) => {};
  const held = new Promise((resolve) => (unlock = () => resolve(undefined)));
  const locked = new Promise((resolve) => (ready = resolve));
  const done = tx(h.db, async (t) => {
    const [row] = await t`select pg_backend_pid() as pid`;
    await scopedDevice({ db: t, actor: office }, deviceId);
    if (suspend)
      await t`update registered_devices set status='suspended' where id=${deviceId}`;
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

/** @param {any} d @param {boolean} report */
async function requestChallenge(d, report) {
  if (!report) return challenge(h, d.access, d.deviceId);
  const res = await h.fetch("/api/devices/challenge", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${d.access}`,
    },
    body: JSON.stringify({
      version: 2,
      deviceId: d.deviceId,
      integrity: { rooted: false, tampered: false },
    }),
  });
  return { res, body: /** @type {any} */ (await res.json()) };
}

/** Wait for a required competing lock, not a guessed sleep.
 * @param {number} pid @param {string} pattern */
async function blockedBy(pid, pattern) {
  const until = performance.now() + 1000;
  while (performance.now() < until) {
    // Row-lock waiters can queue behind another waiter instead of directly
    // behind the office transaction. Follow the real blocking chain as well.
    const rows = await h.db`with recursive blocked as (
        select pid,query from pg_stat_activity where datname=current_database()
          and ${pid}::int=any(pg_blocking_pids(pid))
        union
        select a.pid,a.query from pg_stat_activity a join blocked b
          on b.pid=any(pg_blocking_pids(a.pid)) where a.datname=current_database()
      ) select query from blocked where query like ${pattern}`;
    if (rows.length) return true;
    await Bun.sleep(10);
  }
  return false;
}

for (const app of ["field-android", "van-android"]) {
  for (const report of [true, false]) {
    test(`SP-0393 ${app}: ${report ? "assessed" : "legacy"} challenge does not wait for the office device guard`, async () => {
      const d = await boundDevice(h, profiles, { app });
      const lock = await holdOffice(d.deviceId);
      const started = performance.now();
      const pending = requestChallenge(d, report);
      try {
        const early = await Promise.race([
          pending,
          Bun.sleep(1000).then(() => null),
        ]);
        console.info(
          `SP-0393 ${app} ${report ? "assessed" : "legacy"}: ${Math.round(performance.now() - started)}ms; completed with office lock held: ${Boolean(early)}`,
        );
        if (!early) {
          const blocked =
            await h.db`select query from pg_stat_activity where datname=current_database()
              and ${lock.pid}::int=any(pg_blocking_pids(pid))`;
          console.info(
            "SP-0393 blocked statements:",
            blocked.map((/** @type {any} */ row) => row.query),
          );
        }
        expect(early).not.toBeNull();
        if (!early) throw new Error("Office device guard blocked challenge");
        expect(early.res.status).toBe(200);
        expect(early.body.expiresAt - early.body.serverTime).toBe(60_000);
        const [stored] =
          await h.db`select consumed_at from device_challenges where device_id=${d.deviceId} and nonce=${early.body.nonce}`;
        expect(stored.consumed_at).toBeNull();
      } finally {
        await lock.release();
        await pending;
      }
    }, 10000);
  }

  test(`SP-0393 ${app}: office suspension still blocks business work and a competing office action`, async () => {
    const d = await boundDevice(h, profiles, { app });
    const ch = await requestChallenge(d, true);
    expect(ch.res.status).toBe(200);
    const lock = await holdOffice(d.deviceId, true);
    const body = {
      version: 2,
      app,
      deviceId: d.deviceId,
      scopeId: d.profile.orgUnitId,
      operations: [
        {
          clientOpId: crypto.randomUUID(),
          opType: "test.officeContention",
          clientTime: Date.now(),
          dependsOn: [],
          payload: {},
        },
      ],
    };
    const pending = signedPost(h, d, "/api/sync/push", body, {
      nonce: ch.body.nonce,
    });
    let competing = Promise.resolve(/** @type {any} */ (null));
    try {
      const guarded = await blockedBy(
        lock.pid,
        "%registered_devices%for share%",
      );
      if (!guarded) {
        const blocked =
          await h.db`select query,pg_blocking_pids(pid) as blockers from pg_stat_activity where datname=current_database() and wait_event_type='Lock'`;
        console.info("SP-0393 suspension waits:", blocked);
      }
      expect(guarded).toBe(true);
      competing = tx(h.db, (t) =>
        scopedDevice({ db: t, actor: office }, d.deviceId),
      );
      expect(await blockedBy(lock.pid, "%registered_devices%for%update%")).toBe(
        true,
      );
      const [receipts] =
        await h.db`select count(*)::int as n from op_receipts where device_id=${d.deviceId}`;
      expect(receipts.n).toBe(0);
    } finally {
      await lock.release();
      await Promise.all([pending, competing]);
    }
    const response = await pending;
    expect(response.res.status).toBe(403);
    expect(response.body.error.code).toBe("device_suspended");
    expect((await competing).status).toBe("suspended");
    expect((await requestChallenge(d, true)).res.status).toBe(403);
    const [receipts] =
      await h.db`select count(*)::int as n from op_receipts where device_id=${d.deviceId}`;
    expect(receipts.n).toBe(0);
  }, 10000);
}
