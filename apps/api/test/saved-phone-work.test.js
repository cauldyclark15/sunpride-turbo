import { test, expect } from "bun:test";
import { startHarness, signedPost } from "./harness.js";
import { stockRequestFixture } from "./stock-request-fixture.js";
import { install as org } from "../src/domains/org/index.js";
import {
  install as truckweek,
  manilaDay,
  mondayOf,
} from "../src/domains/truckweek/index.js";

/** @param {any} h @param {any} f @param {any[]} operations @param {any} [extra] */
async function send(h, f, operations, extra = {}) {
  // Delivery authenticates only the retained bound phone key; no login is renewed.
  const envelope = {
    version: 2,
    app: "field-android",
    deviceId: f.who.deviceId,
    savedWork: true,
  };
  const ch = await h.fetch("/api/devices/challenge", {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(envelope),
  });
  const challenge = await ch.json();
  if (ch.status !== 200) return { res: ch, body: challenge };
  return signedPost(
    h,
    f.who,
    "/api/sync/push",
    { ...envelope, operations, ...extra },
    { nonce: challenge.nonce, headers: { authorization: "" } },
  );
}
/** @param {any} f @param {number} at */
function operation(f, at) {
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
/** @param {any} h @param {any} f @param {string} control */
async function disable(h, f, control) {
  let invitationId = null;
  if (control === "person") {
    const [i] =
      await h.db`insert into access_invitations(email,role,org_unit_id,status,invited_by,profile_id,invited_at)
      values('seller@stock.example.test','sales',${f.unit},'accepted',${f.people.owner.user},${f.people.seller.id},now()) returning id`;
    invitationId = i.id;
  }
  const response = await h.fetch(
    "/api/v1/" +
      (control === "person" ? "people/revoke" : `people/devices/${control}`),
    {
      method: "POST",
      headers: {
        cookie: f.people.owner.cookie,
        "content-type": "application/json",
        "idempotency-key": crypto.randomUUID(),
      },
      body: JSON.stringify(
        control === "person"
          ? { invitationId }
          : { deviceId: f.who.deviceId, reason: "other" },
      ),
    },
  );
  expect(response.status, String(await response.text())).toBe(200);
}
for (const control of ["suspend", "revoke", "person"])
  test(`SP-0419 ${control}: default denies recovery; private aligned-clock prototype applies once`, async () => {
    const h = await startHarness({ installers: [org, truckweek] });
    try {
      const f = await stockRequestFixture(h);
      // Use a known fixture credential rather than recording real sign-in responses.
      const session = "sps_SAMPLE_saved_work_" + crypto.randomUUID();
      const { sha256Hex } = await import("../src/core/util.js");
      await h.db`update sessions set token_hash=${sha256Hex(session)},expires_at=now()-interval '100 days' where user_id=${f.people.seller.user} and app='field-android'`;
      const fixture = { ...f, session };
      const old = operation(f, Date.now() - 45 * 86400000),
        bytes = JSON.stringify(old);
      await disable(h, f, control);
      const after = operation(f, Date.now() + 1000);
      // The unfinished experiment must never accept fresh work by default, even
      // when its phone-reported time would fall before the office cutoff.
      expect((await send(h, fixture, [after, old])).res.status).toBe(401);
      const [disabled] =
        await h.db`select (select count(*)::int from op_receipts where device_id=${f.who.deviceId}) as receipts,
        (select count(*)::int from saved_phone_uploads where device_id=${f.who.deviceId}) as markers,
        (select count(*)::int from truck_weeks where id in (${old.payload.requestId},${after.payload.requestId})) as requests`;
      expect(disabled).toEqual({ receipts: 0, markers: 0, requests: 0 });
      expect(JSON.stringify(old)).toBe(bytes);
      // Aligned-clock examples exercise the private prototype only; they do not
      // override the retained physical after-pause failure.
      h.env.SP419_RECOVERY_PROOF_ONLY = "1";
      const uploaded = await send(h, fixture, [after, old]);
      expect(uploaded.res.status, JSON.stringify(uploaded.body)).toBe(200);
      expect(
        uploaded.body.results.map((/** @type {any} */ r) => r.status),
      ).toEqual(["rejected", "applied"]);
      expect(uploaded.body.results[0].code).toBe("work_after_cutoff");
      expect(JSON.stringify(old)).toBe(bytes);
      const replay = await Promise.all([
        send(h, fixture, [old]),
        send(h, fixture, [old]),
      ]);
      for (const r of replay) {
        expect(r.res.status).toBe(200);
        expect(r.body.results[0].status).toBe("duplicate");
        expect(r.body.results[0].ack).toEqual(uploaded.body.results[1].ack);
      }
      const [counts] =
        await h.db`select (select count(*)::int from op_receipts where client_op_id=${old.clientOpId}) as receipts,
      (select count(*)::int from saved_phone_uploads where client_op_id=${old.clientOpId}) as markers,
      (select count(*)::int from truck_weeks where id=${old.payload.requestId}) as requests,
      (select count(*)::int from truck_weeks where id=${after.payload.requestId}) as after`;
      expect(counts).toEqual({
        receipts: 1,
        markers: 1,
        requests: 1,
        after: 0,
      });
      const changed = structuredClone(old);
      changed.payload.lines[0].requestedBase = 2;
      expect((await send(h, fixture, [changed])).body.results[0].code).toBe(
        "idempotency_conflict",
      );
      const invalid = operation(f, old.clientTime);
      invalid.payload.lines[0].requestedBase = -1;
      expect((await send(h, fixture, [invalid])).body.results[0].status).toBe(
        "rejected",
      );
      expect(
        (
          await h.db`select 1 from truck_weeks where id=${invalid.payload.requestId}`
        ).length,
      ).toBe(0);
      for (const path of [
        "/api/me",
        "/api/v1/stock-requests",
        "/api/devices/bind",
        "/api/sync/pull",
      ]) {
        const r = await h.fetch(path, {
          method:
            path.includes("bind") || path.includes("pull") ? "POST" : "GET",
          headers: {
            authorization: `Bearer ${session}`,
            "content-type": "application/json",
          },
          ...(path.includes("bind") || path.includes("pull")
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
      expect(report.status).toBe(200);
      const view = await report.json();
      expect(
        view.acknowledged.find(
          (/** @type {any} */ a) => a.clientRequestId === old.clientOpId,
        ),
      ).toMatchObject({
        savedBeforeSwitchOff: true,
        switchOffReason:
          control === "person"
            ? "person_inactive"
            : control === "suspend"
              ? "phone_paused"
              : "phone_removed",
      });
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
      expect(
        (
          await h.db`select status from profiles where id=${f.people.seller.id}`
        )[0].status,
      ).toBe(control === "person" ? "disabled" : "active");
      expect(
        (
          await h.db`select status from registered_devices where id=${f.who.deviceId}`
        )[0].status,
      ).toBe(
        control === "person"
          ? "active"
          : control === "suspend"
            ? "suspended"
            : "revoked",
      );
      delete h.env.SP419_RECOVERY_PROOF_ONLY;
      expect((await send(h, fixture, [old])).res.status).toBe(401);
      expect(
        (
          await h.db`select count(*)::int as n from op_receipts where client_op_id=${old.clientOpId}`
        )[0].n,
      ).toBe(1);
    } finally {
      await h.close();
    }
  });
