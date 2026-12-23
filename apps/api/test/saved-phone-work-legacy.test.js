import { test, expect, afterEach } from "bun:test";
import { startHarness, signedPost } from "./harness.js";
import { stockRequestFixture } from "./stock-request-fixture.js";
import { domainInstallers } from "../src/domains/index.js";
import { manilaDay, mondayOf } from "../src/domains/truckweek/index.js";
/** @type {any} */ let h;
afterEach(async () => {
  const value = h;
  h = null;
  await value?.close();
});
test("SP-0419 an older paused phone receives review with unknown history, never invented cutoff proof", async () => {
  h = await startHarness({ installers: domainInstallers });
  const f = await stockRequestFixture(h);
  // Simulate a pre-history withdrawal; the old installation had no capture trigger.
  await h.db.unsafe(
    "alter table registered_devices disable trigger sp0419_phone_cutoff",
  );
  await h.db`update registered_devices set status='suspended' where id=${f.who.deviceId}`;
  await h.db.unsafe(
    "alter table registered_devices enable trigger sp0419_phone_cutoff",
  );
  expect(await h.db`select 1 from phone_upload_cutoffs`).toHaveLength(0);
  const at = Date.now() - 365 * 86400000;
  const operation = {
    clientOpId: crypto.randomUUID(),
    opType: "truckweek.request",
    clientTime: at,
    dependsOn: [],
    payload: {
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      vehicleId: f.vehicle,
      weekStart: mondayOf(manilaDay(at)),
      deviceTime: at,
      submit: true,
      lines: [{ productId: f.productId, requestedBase: 1 }],
    },
  };
  const envelope = {
    version: 2,
    app: "field-android",
    deviceId: f.who.deviceId,
    savedWork: true,
  };
  const challenge = await h.fetch("/api/devices/challenge", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(envelope),
  });
  expect(challenge.status).toBe(200);
  const received = await signedPost(
    h,
    f.who,
    "/api/sync/push",
    { ...envelope, operations: [operation] },
    { nonce: (await challenge.json()).nonce, headers: { authorization: "" } },
  );
  expect(received.res.status).toBe(200);
  expect(received.body.results[0].code).toBe("office_review_pending");
  const [cutoff] = await h.db`select actor from phone_upload_cutoffs`;
  expect(cutoff.actor.historyUnknown).toBe(true);
  const list = await h.fetch("/api/v1/phone-work-reviews", {
    headers: { cookie: f.people.owner.cookie },
  });
  expect((await list.json()).rows[0]).toMatchObject({
    switchOffAt: null,
    timing: expect.stringContaining("already switched off"),
  });
  expect((await h.db`select count(*)::int as n from truck_weeks`)[0].n).toBe(0);
  expect((await h.db`select count(*)::int as n from op_receipts`)[0].n).toBe(0);
  const ordinary = await h.fetch("/api/devices/challenge", {
    method: "POST",
    headers: {
      authorization: "Bearer " + f.who.access,
      "content-type": "application/json",
    },
    body: JSON.stringify({ ...envelope, savedWork: false }),
  });
  expect(ordinary.status).toBe(403);
});
