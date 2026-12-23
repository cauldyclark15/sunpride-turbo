import { test, expect, afterEach } from "bun:test";
import { startHarness, signedPost } from "./harness.js";
import { stockRequestFixture } from "./stock-request-fixture.js";
import { install as org } from "../src/domains/org/index.js";
/** @type {Awaited<ReturnType<typeof startHarness>>|null} */ let closing = null;
afterEach(async () => {
  const h = closing;
  closing = null;
  await h?.close();
});
/** PostgreSQL cleanup has its own normal hook budget, not the business assertion budget.
 * @param {Parameters<typeof startHarness>[0]} options */
async function reviewHarness(options) {
  const h = await startHarness(options);
  closing = h;
  return h;
}
import {
  install as truckweek,
  manilaDay,
  mondayOf,
} from "../src/domains/truckweek/index.js";

/** @param {any} h @param {any} f @param {any[]} operations */
export async function sendSaved(h, f, operations) {
  const envelope = {
    version: 2,
    app: "field-android",
    deviceId: f.who.deviceId,
    savedWork: true,
  };
  const ch = await h.fetch("/api/devices/challenge", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(envelope),
  });
  const challenge = await ch.json();
  if (ch.status !== 200) return { res: ch, body: challenge };
  return signedPost(
    h,
    f.who,
    "/api/sync/push",
    { ...envelope, operations },
    { nonce: challenge.nonce, headers: { authorization: "" } },
  );
}
/** @param {any} f @param {number} at */
export function savedOperation(f, at) {
  return {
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
}
/** @param {any} h @param {any} f @param {string} path @param {any} body */
export async function office(h, f, path, body) {
  const res = await h.fetch("/api/v1/" + path, {
    method: "POST",
    headers: {
      cookie: f.people.owner.cookie,
      "content-type": "application/json",
      "idempotency-key": crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
/** @param {any} h @param {any} f @param {string} control */
export async function disable(h, f, control) {
  if (control === "person") {
    const [i] =
      await h.db`insert into access_invitations(email,role,org_unit_id,status,invited_by,profile_id,invited_at) values('seller@stock.example.test','sales',${f.unit},'accepted',${f.people.owner.user},${f.people.seller.id},now()) returning id`;
    expect(
      (await office(h, f, "people/revoke", { invitationId: i.id })).status,
    ).toBe(200);
  } else
    expect(
      (
        await office(h, f, `people/devices/${control}`, {
          deviceId: f.who.deviceId,
          reason: "other",
        })
      ).status,
    ).toBe(200);
}
/** @param {any} h */
async function business(h) {
  const [r] =
    await h.db`select (select count(*)::int from op_receipts) as receipts,(select count(*)::int from truck_weeks) as requests,(select count(*)::int from inventory_movements) as movements,(select count(*)::int from van_sales) as sales,(select count(*)::int from van_payments) as payments`;
  return r;
}
for (const control of ["suspend", "revoke", "person"])
  test(`SP-0419 ${control}: unproved earlier and later saves reach review, approve once, reject nothing`, async () => {
    const h = await reviewHarness({ installers: [org, truckweek] });
    const f = await stockRequestFixture(h);
    const session = "sps_SAMPLE_saved_work_" + crypto.randomUUID();
    const { sha256Hex } = await import("../src/core/util.js");
    await h.db`update sessions set token_hash=${sha256Hex(session)},expires_at=now()-interval '100 days' where user_id=${f.people.seller.user} and app='field-android'`;
    const before = savedOperation(f, Date.now() - 45 * 86400000),
      bytes = JSON.stringify(before);
    await disable(h, f, control);
    const [cutoff] =
      await h.db`select cutoff_at from phone_upload_cutoffs where device_id=${f.who.deviceId} order by cutoff_at desc limit 1`;
    // Retained H10 counterexample: later work's reported time was 1,540 ms before office withdrawal.
    const after = savedOperation(
      f,
      new Date(cutoff.cutoff_at).getTime() - 1540,
    );
    const afterHonest = savedOperation(f, Date.now() + 1000);
    const unchanged = await business(h);
    const ordinary = await h.fetch("/api/sync/push", {
      method: "POST",
      headers: {
        authorization: `Bearer ${session}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        version: 2,
        app: "field-android",
        deviceId: f.who.deviceId,
        scopeId: f.unit,
        operations: [before, after],
      }),
    });
    expect(ordinary.status).toBe(401);
    expect(await business(h)).toEqual(unchanged);
    const received = await sendSaved(h, f, [before, after, afterHonest]);
    expect(received.res.status, JSON.stringify(received.body)).toBe(200);
    expect(
      received.body.results.map((/** @type {any} */ r) => r.status),
    ).toEqual(["review", "review", "review"]);
    expect(
      received.body.results.every(
        (/** @type {any} */ r) => r.kept && r.code === "office_review_pending",
      ),
    ).toBe(true);
    expect(await business(h)).toEqual(unchanged);
    const [a, b, c] = received.body.results;
    for (const resend of await Promise.all([
      sendSaved(h, f, [before]),
      sendSaved(h, f, [before]),
    ]))
      expect(resend.body.results[0].reviewId).toBe(a.reviewId);
    expect(
      (await h.db`select count(*)::int as n from phone_work_reviews`)[0].n,
    ).toBe(3);
    const changed = structuredClone(before);
    changed.payload.lines[0].requestedBase = 2;
    expect((await sendSaved(h, f, [changed])).body.results[0].code).toBe(
      "idempotency_conflict",
    );
    const list = await h.fetch("/api/v1/phone-work-reviews", {
      headers: { cookie: f.people.owner.cookie },
    });
    const view = await list.json();
    expect(list.status).toBe(200);
    expect(view.rows).toHaveLength(3);
    expect(
      view.rows.find((/** @type {any} */ r) => r.id === a.reviewId),
    ).toMatchObject({
      phoneTime: before.clientTime,
      status: "pending",
      what: "Stock request",
    });
    const approved = await Promise.all([
      office(h, f, `phone-work-reviews/${a.reviewId}/decide`, {
        action: "approve",
      }),
      office(h, f, `phone-work-reviews/${a.reviewId}/decide`, {
        action: "approve",
      }),
    ]);
    for (const r of approved)
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(approved[0].body.decidedAt).toBe(approved[1].body.decidedAt);
    expect(await business(h)).toEqual({
      ...unchanged,
      receipts: unchanged.receipts + 1,
      requests: unchanged.requests + 1,
    });
    const afterApproval = await business(h);
    expect(
      (
        await office(h, f, `phone-work-reviews/${b.reviewId}/decide`, {
          action: "reject",
          reason: "Saved after the office paused access",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await office(h, f, `phone-work-reviews/${c.reviewId}/decide`, {
          action: "reject",
          reason: "Later work",
        })
      ).status,
    ).toBe(200);
    expect(await business(h)).toEqual(afterApproval);
    const replay = await sendSaved(h, f, [before, after]);
    expect(replay.body.results.map((/** @type {any} */ r) => r.code)).toEqual([
      "office_review_approved",
      "office_review_rejected",
    ]);
    const invalid = savedOperation(f, before.clientTime);
    invalid.payload.lines[0].requestedBase = -1;
    const kept = await sendSaved(h, f, [invalid]);
    expect(
      (
        await office(
          h,
          f,
          `phone-work-reviews/${kept.body.results[0].reviewId}/decide`,
          { action: "approve" },
        )
      ).status,
    ).toBe(409);
    expect(await business(h)).toEqual(afterApproval);
    expect(
      (
        await h.db`select status from phone_work_reviews where id=${kept.body.results[0].reviewId}`
      )[0].status,
    ).toBe("pending");
    expect(JSON.stringify(before)).toBe(bytes);
    for (const path of [
      "/api/me",
      "/api/v1/stock-requests",
      "/api/devices/bind",
      "/api/sync/pull",
    ]) {
      const post = path.includes("bind") || path.includes("pull");
      const r = await h.fetch(path, {
        method: post ? "POST" : "GET",
        headers: {
          authorization: `Bearer ${session}`,
          "content-type": "application/json",
        },
        ...(post
          ? {
              body: JSON.stringify({
                version: 2,
                savedWork: true,
                deviceId: f.who.deviceId,
                app: "field-android",
              }),
            }
          : {}),
      });
      expect(r.status).toBeGreaterThanOrEqual(400);
    }
    const report = await h.fetch(
      "/api/v1/people/devices/report?deviceId=" + f.who.deviceId,
      { headers: { cookie: f.people.owner.cookie } },
    );
    expect(
      (await report.json()).acknowledged.find(
        (/** @type {any} */ r) => r.clientRequestId === before.clientOpId,
      ).officeReviewed,
    ).toBe(true);
    const all = await h.fetch("/api/v1/phone-work-reviews?show=all", {
      headers: { cookie: f.people.owner.cookie },
    });
    const final = await all.json();
    const rejected = final.rows.find(
      (/** @type {any} */ r) => r.id === b.reviewId,
    );
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: "Saved after the office paused access",
    });
    expect(rejected.decidedBy).toBeTruthy();
    expect(rejected.decidedAt).toBeGreaterThan(0);
    expect(
      (
        await h.db`select operation from phone_work_reviews where id=${b.reviewId}`
      )[0].operation,
    ).toEqual(after);
    const refresh = await h.fetch("/api/auth/refresh", {
      method: "POST",
      headers: {
        authorization: `Bearer ${session}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        version: 2,
        app: "field-android",
        deviceKeyId: f.who.key.keyId,
      }),
    });
    expect(refresh.status).toBeGreaterThanOrEqual(400);
    delete h.env.SP419_RECOVERY_PROOF_ONLY;
    expect((await sendSaved(h, f, [before])).body.results[0].code).toBe(
      "office_review_approved",
    );
  });

test("SP-0419 exact office witness, same-boot observation, inline signature and missing photo remain review evidence, not permission", async () => {
  const h = await reviewHarness({
    installers: [org, truckweek],
    env: { SP419_RECOVERY_PROOF_ONLY: "1" },
  });
  const f = await stockRequestFixture(h);
  const operation = /** @type {any} */ (savedOperation(f, Date.now()));
  operation.dependsOn = [crypto.randomUUID()];
  const photoPath = `${import.meta.dir}/fixtures/sample-return.jpg`;
  const photoBytes = new Uint8Array(await Bun.file(photoPath).arrayBuffer());
  const { sha256Hex } = await import("../src/core/util.js");
  const photoDigest = sha256Hex(photoBytes);
  operation.payload.photoSha256 = photoDigest;
  operation.payload.customerAcknowledgement = {
    name: "SAMPLE signature",
    strokes: [
      [
        [100, 100],
        [200, 300],
        [400, 100],
      ],
    ],
  };
  const ordinary = await signedPost(h, f.who, "/api/sync/push", {
    version: 2,
    app: "field-android",
    deviceId: f.who.deviceId,
    scopeId: f.unit,
    operations: [operation],
  });
  expect(ordinary.res.status, JSON.stringify(ordinary.body)).toBe(200);
  expect(ordinary.body.results[0]).toMatchObject({
    status: "rejected",
    code: "dependency_missing",
  });
  expect(
    (await h.db`select count(*)::int as n from phone_save_witnesses`)[0].n,
  ).toBe(1);
  const contact = await h.fetch("/api/devices/challenge", {
    method: "POST",
    headers: {
      authorization: `Bearer ${f.who.access}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      version: 2,
      app: "field-android",
      deviceId: f.who.deviceId,
      saveTiming: true,
    }),
  });
  const observed = await contact.json();
  expect(contact.status).toBe(200);
  operation.saveTiming = {
    anchor: observed.saveAnchor,
    serverTime: observed.serverTime,
    sentElapsed: 100,
    receivedElapsed: 120,
    savedElapsed: 140,
    boot: 7,
  };
  await disable(h, f, "suspend");
  const before = await business(h),
    original = structuredClone(operation);
  const received = await sendSaved(h, f, [operation]);
  const result = received.body.results[0];
  expect(result.status).toBe("review");
  const list = await h.fetch("/api/v1/phone-work-reviews", {
    headers: { cookie: f.people.owner.cookie },
  });
  const row = (await list.json()).rows[0];
  expect(row.witnessedAt).toBeGreaterThan(0);
  expect(row.timing).toContain("exact saved details before access ended");
  expect(row.saveObservation).toMatchObject({
    officeContactAt: observed.serverTime,
    savedSinceContactMs: 20,
    roundTripMs: 20,
    boot: 7,
  });
  expect(row.evidence).toContainEqual({
    label: "Signature",
    state: "received",
    inline: true,
  });
  expect(row.evidence).toContainEqual({
    label: "Photo",
    state: "missing",
    reference: photoDigest,
  });
  const photoUrl = `/api/v1/phone-work-reviews/${result.reviewId}/photo/${photoDigest}`;
  // Storage fixture, not a claim of a physical upload. A different uploader's
  // identical image cannot satisfy this phone/person's retained reference.
  await h.db`insert into files(purpose,sha256,mime,size,path,status,device_id,created_by) values('visit-photo',${photoDigest},'image/jpeg',${photoBytes.length},${photoPath},'stored',${f.who.deviceId},${f.people.owner.user})`;
  expect(
    (await h.fetch(photoUrl, { headers: { cookie: f.people.owner.cookie } }))
      .status,
  ).toBe(404);
  await h.db`insert into files(purpose,sha256,mime,size,path,status,device_id,created_by) values('visit-photo',${photoDigest},'image/jpeg',${photoBytes.length},${photoPath},'stored',${f.who.deviceId},${f.people.seller.user})`;
  const image = await h.fetch(photoUrl, {
    headers: { cookie: f.people.owner.cookie },
  });
  expect(image.status).toBe(200);
  expect(image.headers.get("content-type")).toBe("image/jpeg");
  expect(image.headers.get("cache-control")).toBe("private, no-store");
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(photoBytes);
  expect((await h.fetch(photoUrl)).status).toBeGreaterThanOrEqual(400);
  expect(
    (
      await h.fetch(
        `/api/v1/phone-work-reviews/${result.reviewId}/photo/${"b".repeat(64)}`,
        { headers: { cookie: f.people.owner.cookie } },
      )
    ).status,
  ).toBe(404);
  const withPicture = await h.fetch("/api/v1/phone-work-reviews", {
    headers: { cookie: f.people.owner.cookie },
  });
  expect((await withPicture.json()).rows[0].evidence).toContainEqual(
    expect.objectContaining({
      label: "Photo",
      state: "received",
      reference: photoDigest,
      imageUrl: photoUrl,
    }),
  );
  expect(await business(h)).toEqual(before);
  expect(
    (
      await office(h, f, `phone-work-reviews/${result.reviewId}/decide`, {
        action: "reject",
        reason: "",
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await office(h, f, `phone-work-reviews/${result.reviewId}/decide`, {
        action: "approve",
      })
    ).status,
  ).toBe(409);
  expect(await business(h)).toEqual(before);
  expect(
    (
      await h.db`select operation from phone_work_reviews where id=${result.reviewId}`
    )[0].operation,
  ).toEqual(original);
  await expect(
    Promise.resolve(
      h.db`delete from phone_work_reviews where id=${result.reviewId}`,
    ),
  ).rejects.toThrow("Original phone work and final decisions must be retained");
  await expect(
    Promise.resolve(
      h.db`delete from phone_save_witnesses where device_id=${f.who.deviceId}`,
    ),
  ).rejects.toThrow();
});

test("SP-0419 an exact earlier office witness still needs office approval without trusting the phone clock or restoring access", async () => {
  const h = await reviewHarness({ installers: [org, truckweek] });
  const f = await stockRequestFixture(h),
    before = savedOperation(f, Date.now());
  const original = structuredClone(before);
  // SQL race fixture: pause after the real signed request's witness commits,
  // before the ordinary operation gets its second authorization. No handler or
  // device-proof boundary is mocked; the ordinary request must still be refused.
  await h.db.unsafe(
    `create function sp419_pause_after_witness() returns trigger language plpgsql as $$begin update registered_devices set status='suspended' where id=new.device_id; return new; end $$`,
  );
  await h.db.unsafe(
    `create trigger sp419_pause_after_witness after insert on phone_save_witnesses for each row execute function sp419_pause_after_witness()`,
  );
  const attempt = await signedPost(h, f.who, "/api/sync/push", {
    version: 2,
    app: "field-android",
    deviceId: f.who.deviceId,
    scopeId: f.unit,
    operations: [before],
  });
  expect(attempt.res.status, JSON.stringify(attempt.body)).toBe(403);
  expect((await business(h)).requests).toBe(0);
  const accepted = await sendSaved(h, f, [before]);
  expect(accepted.res.status, JSON.stringify(accepted.body)).toBe(200);
  expect(accepted.body.results[0], JSON.stringify(accepted.body)).toMatchObject(
    { status: "review", code: "office_review_pending" },
  );
  expect((await business(h)).requests).toBe(0);
  expect((await sendSaved(h, f, [before])).body.results[0].status).toBe(
    "review",
  );
  expect(
    (await h.db`select count(*)::int as n from phone_work_reviews`)[0].n,
  ).toBe(1);
  expect(
    (
      await office(
        h,
        f,
        `phone-work-reviews/${accepted.body.results[0].reviewId}/decide`,
        { action: "approve" },
      )
    ).status,
  ).toBe(200);
  const forged = /** @type {any} */ (savedOperation(f, before.clientTime));
  forged.witnessed = true;
  forged.saveTiming = {
    anchor: crypto.randomUUID(),
    serverTime: before.clientTime,
  };
  expect((await sendSaved(h, f, [forged])).body.results[0].code).toBe(
    "office_review_pending",
  );
  expect((await business(h)).requests).toBe(1);
  expect(
    (
      await h.db`select status from registered_devices where id=${f.who.deviceId}`
    )[0].status,
  ).toBe("suspended");
  const report = await h.fetch(
    "/api/v1/people/devices/report?deviceId=" + f.who.deviceId,
    { headers: { cookie: f.people.owner.cookie } },
  );
  expect((await report.json()).acknowledged[0]).toMatchObject({
    savedBeforeSwitchOff: true,
    officeReviewed: true,
  });
  expect(before).toEqual(original);
});
