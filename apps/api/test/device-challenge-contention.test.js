import { afterAll, beforeAll, expect, test } from "bun:test";
import { tx } from "@sunpride/db/client";
import { registerOp } from "../src/core/sync.js";
import {
  boundDevice,
  challenge,
  profileStore,
  signedPost,
  startHarness,
} from "./harness.js";

// Sample identities; real HTTP, PostgreSQL locks and P-256 proofs. No live data or phones.
/** @type {import('./harness.js').Harness} */ let h;
/** @type {ReturnType<typeof profileStore>} */ let profiles;
beforeAll(async () => {
  h = await startHarness();
  profiles = profileStore(h);
  registerOp("test.challenge", () => ({ entityId: null }));
});
afterAll(async () => {
  await h?.close();
});

/** Keep an expired challenge busy, as office phone actions can do.
 * @param {string} id */
async function holdChallenge(id) {
  let unlock = () => {};
  let ready = (/** @type {number} */ _pid) => {};
  const held = new Promise((resolve) => (unlock = () => resolve(undefined)));
  const locked = new Promise((resolve) => (ready = resolve));
  const done = tx(h.db, async (t) => {
    const [row] = await t`select pg_backend_pid() as pid`;
    await t`select id from device_challenges where id=${id} for update`;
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

/** @param {any} d */
async function assessedChallenge(d) {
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

for (const app of ["field-android", "van-android"]) {
  test(`SP-0366 ${app}: challenge skips busy expired tokens and the fresh nonce is still single-use`, async () => {
    const d = await boundDevice(h, profiles, { app });
    const expired =
      await h.db`insert into device_challenges(device_id,nonce,issued_at,expires_at)
      values (${d.deviceId},${crypto.randomUUID()},now()-interval '3 hours',now()-interval '2 hours'),
        (${d.deviceId},${crypto.randomUUID()},now()-interval '3 hours',now()-interval '2 hours') returning id`;
    const lock = await holdChallenge(expired[0].id);
    const started = performance.now();
    const pending = assessedChallenge(d);
    try {
      const early = await Promise.race([
        pending,
        Bun.sleep(1000).then(() => null),
      ]);
      console.info(
        `SP-0366 ${app}: challenge ${Math.round(performance.now() - started)}ms; completed with expired-token lock held: ${Boolean(early)}`,
      );
      if (!early) {
        const blocked =
          await h.db`select query from pg_stat_activity where datname=current_database()
          and ${lock.pid}::int=any(pg_blocking_pids(pid))`;
        console.info(
          "SP-0366 blocked statements:",
          blocked.map((/** @type {any} */ r) => r.query),
        );
      }
      expect(early).not.toBeNull();
      if (!early)
        throw new Error("Expired-token cleanup blocked challenge issuance");
      expect(early.res.status).toBe(200);
      expect(early.body.expiresAt - early.body.serverTime).toBe(60_000);
      const remaining =
        await h.db`select id from device_challenges where id in ${h.db(expired.map((/** @type {any} */ r) => r.id))}`;
      expect(remaining).toEqual([{ id: expired[0].id }]);
      const body = {
        version: 2,
        app,
        deviceId: d.deviceId,
        scopeId: d.profile.orgUnitId,
        operations: [
          {
            clientOpId: crypto.randomUUID(),
            opType: "test.challenge",
            clientTime: Date.now(),
            dependsOn: [],
            payload: {},
          },
        ],
      };
      const proof = { nonce: early.body.nonce };
      const accepted = await signedPost(h, d, "/api/sync/push", body, proof);
      expect(accepted.res.status).toBe(200);
      expect(accepted.body.results[0].status).toBe("applied");
      const replay = await signedPost(h, d, "/api/sync/push", body, proof);
      expect(replay.res.status).toBe(401);
      expect(replay.body.error.code).toBe("device_proof_invalid");
    } finally {
      await lock.release();
      await pending;
    }
    // Deferred cleanup is retried, not abandoned or moved to an untracked task.
    expect((await assessedChallenge(d)).res.status).toBe(200);
    expect(
      await h.db`select id from device_challenges where id=${expired[0].id}`,
    ).toHaveLength(0);
  }, 10000);
}

test("SP-0366 concurrent challenges still enforce the issuance budget", async () => {
  const d = await boundDevice(h, profiles);
  await h.db`update rate_limits set count=59,window_start=now() where bucket_key=${`challenge:${d.deviceId}`}`;
  const [before] =
    await h.db`select count(*)::int as n from device_challenges where device_id=${d.deviceId}`;
  const responses = await Promise.all([
    assessedChallenge(d),
    assessedChallenge(d),
  ]);
  expect(responses.map((r) => r.res.status).sort()).toEqual([200, 429]);
  const refused = responses.find((r) => r.res.status === 429);
  expect(refused?.body.error.code).toBe("rate_limited");
  expect(refused?.body.error.action).toBe("retry");
  expect(refused?.body.error.retryAfterMs).toBeGreaterThan(0);
  expect(refused?.body.nonce).toBeUndefined();
  const [after] =
    await h.db`select count(*)::int as n from device_challenges where device_id=${d.deviceId}`;
  expect(after.n).toBe(before.n + 1);
});

test("SP-0366 cleanup is bounded and preserves recent, valid and other phones' tokens", async () => {
  const d = await boundDevice(h, profiles);
  const other = await boundDevice(h, profiles);
  await h.db`insert into device_challenges(device_id,nonce,issued_at,expires_at)
    select ${d.deviceId},gen_random_uuid(),now()-interval '3 hours',now()-interval '2 hours' from generate_series(1,103)`;
  const preserved =
    await h.db`insert into device_challenges(device_id,nonce,issued_at,expires_at,consumed_at)
    values (${d.deviceId},${crypto.randomUUID()},now()-interval '2 minutes',now()-interval '1 minute',null),
      (${d.deviceId},${crypto.randomUUID()},now(),now()+interval '1 minute',null),
      (${d.deviceId},${crypto.randomUUID()},now(),now()+interval '1 minute',now()),
      (${other.deviceId},${crypto.randomUUID()},now()-interval '3 hours',now()-interval '2 hours',null)
    returning id`;
  expect((await challenge(h, d.access, d.deviceId)).res.status).toBe(200);
  const [first] = await h.db`select count(*)::int as n from device_challenges
    where device_id=${d.deviceId} and expires_at<now()-interval '1 hour'`;
  expect(first.n).toBe(3);
  expect((await challenge(h, d.access, d.deviceId)).res.status).toBe(200);
  const [second] = await h.db`select count(*)::int as n from device_challenges
    where device_id=${d.deviceId} and expires_at<now()-interval '1 hour'`;
  expect(second.n).toBe(0);
  expect(
    await h.db`select id from device_challenges where id in ${h.db(preserved.map((/** @type {any} */ r) => r.id))}`,
  ).toHaveLength(4);
});
