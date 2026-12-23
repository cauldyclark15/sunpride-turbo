import { test, expect, afterEach } from "bun:test";
import { startHarness, signedPost } from "./harness.js";
import { stockRequestFixture } from "./stock-request-fixture.js";
import { domainInstallers } from "../src/domains/index.js";
import { sha256Hex, canonicalJson } from "../src/core/util.js";
import { manilaDate } from "../src/domains/visits/shared.js";
/** @type {any} */ let h;
afterEach(async () => {
  const closing = h;
  h = null;
  await closing?.close();
});

for (const control of ["suspend", "revoke", "person"])
  test(`SP-0419 ${control}: dependent visit and separate photo bytes reach review and post only on approval`, async () => {
    h = await startHarness({ installers: domainInstallers });
    const f = await stockRequestFixture(h),
      db = h.db;
    const [position] =
      await db`insert into positions(organization_id,code,label,category,active) values('sunpride','SAMPLE419','SAMPLE field','field',true) returning id`;
    await db`update profiles set position_id=${position.id} where id=${f.people.seller.id}`;
    await db`update employee_assignments set position_id=${position.id} where profile_id=${f.people.seller.id}`;
    const [outlet] =
      await db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,created_by) values('sunpride','SAMPLE-419-PHOTO','SAMPLE picture store','active',${f.unit},'SAMPLE') returning id`;
    const at = Date.now();
    const parent = {
      clientOpId: crypto.randomUUID(),
      opType: "visit.checkIn",
      clientTime: at,
      dependsOn: [],
      payload: {
        clientVisitId: crypto.randomUUID(),
        outletId: outlet.id,
        serviceDate: manilaDate(at),
        intents: [],
        deviceTime: at,
        location: null,
      },
    };
    const child = {
      clientOpId: crypto.randomUUID(),
      opType: "visit.activity",
      clientTime: at + 1,
      dependsOn: [parent.clientOpId],
      payload: {
        localVisitRequestId: parent.clientOpId,
        deviceTime: at + 1,
        activity: { kind: "note", text: "SAMPLE retained dependent note" },
      },
    };
    const bytes = Buffer.from(
        await Bun.file(
          `${import.meta.dir}/fixtures/sample-return.jpg`,
        ).arrayBuffer(),
      ),
      digest = sha256Hex(bytes);
    const photo = {
      clientOpId: crypto.randomUUID(),
      opType: "evidence.attach",
      clientTime: at + 2,
      dependsOn: [parent.clientOpId],
      payload: {
        localVisitRequestId: parent.clientOpId,
        outletId: outlet.id,
        checksum: digest,
        mime: "image/jpeg",
        size: bytes.length,
        capturedAt: at + 2,
        photoType: "other",
        source: "mobile",
      },
    };
    const grandchild = {
      ...structuredClone(child),
      clientOpId: crypto.randomUUID(),
      clientTime: at + 3,
      dependsOn: [child.clientOpId],
      payload: {
        visitId: `@checkin:${parent.clientOpId}`,
        deviceTime: at + 3,
        activity: {
          kind: "note",
          text: "SAMPLE next note depends on the previous note, not directly on Start",
        },
      },
    };
    const originals = structuredClone([parent, child, photo, grandchild]);
    const office = async (
      /** @type {string} */ path,
      /** @type {any} */ body,
    ) => {
      const r = await h.fetch("/api/v1/" + path, {
        method: "POST",
        headers: {
          cookie: f.people.owner.cookie,
          "content-type": "application/json",
          "idempotency-key": crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      });
      return { status: r.status, body: await r.json() };
    };
    if (control === "person") {
      const [invitation] =
        await db`insert into access_invitations(email,role,org_unit_id,status,invited_by,profile_id,invited_at) values('seller@stock.example.test','sales',${f.unit},'accepted',${f.people.owner.user},${f.people.seller.id},now()) returning id`;
      expect(
        (await office("people/revoke", { invitationId: invitation.id })).status,
      ).toBe(200);
    } else
      expect(
        (
          await office("people/devices/" + control, {
            deviceId: f.who.deviceId,
            reason: "other",
          })
        ).status,
      ).toBe(200);
    const envelope = {
      version: 2,
      app: "field-android",
      deviceId: f.who.deviceId,
      savedWork: true,
    };
    const send = async (
      /** @type {string} */ path,
      /** @type {any} */ body,
    ) => {
      const challenge = await h.fetch("/api/devices/challenge", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(envelope),
      });
      return signedPost(
        h,
        f.who,
        path,
        { ...envelope, ...body },
        {
          nonce: (await challenge.json()).nonce,
          headers: { authorization: "" },
        },
      );
    };
    const intake = await send("/api/sync/push", { operations: originals });
    expect(intake.res.status, JSON.stringify(intake.body)).toBe(200);
    expect(
      intake.body.results.every(
        (/** @type {any} */ r) => r.code === "office_review_pending",
      ),
    ).toBe(true);
    const [a, b, c, d] = intake.body.results;
    expect(
      (await db`select count(*)::int as n from visit_executions`)[0].n,
    ).toBe(0);
    expect(
      (
        await office(`phone-work-reviews/${b.reviewId}/decide`, {
          action: "approve",
        })
      ).status,
    ).toBe(409);
    const data = {
      reviewId: c.reviewId,
      sha256: digest,
      base64: bytes.toString("base64"),
    };
    expect(
      (await send("/api/sync/saved-photo", { ...data, sha256: "b".repeat(64) }))
        .res.status,
    ).toBe(400);
    expect(
      (
        await send("/api/sync/saved-photo", {
          ...data,
          reviewId: crypto.randomUUID(),
        })
      ).res.status,
    ).toBe(404);
    for (let i = 0; i < 2; i++)
      expect((await send("/api/sync/saved-photo", data)).res.status).toBe(200);
    expect(
      (await db`select count(*)::int as n from phone_work_photos`)[0].n,
    ).toBe(1);
    expect((await db`select count(*)::int as n from files`)[0].n).toBe(0);
    const imagePath = `/api/v1/phone-work-reviews/${c.reviewId}/photo/${digest}`;
    const image = await h.fetch(imagePath, {
      headers: { cookie: f.people.owner.cookie },
    });
    expect(image.status).toBe(200);
    expect(Buffer.from(await image.arrayBuffer())).toEqual(bytes);
    expect((await h.fetch(imagePath)).status).toBeGreaterThanOrEqual(400);
    await db`update profiles set role='admin' where id=${f.people.foreign.id}`;
    await db`update employee_assignments set role='admin' where profile_id=${f.people.foreign.id}`;
    const foreignList = await h.fetch("/api/v1/phone-work-reviews", {
      headers: { cookie: f.people.foreign.cookie },
    });
    // Keep main's existing company-wide office administrator behavior.
    expect(foreignList.status).toBe(200);
    expect((await foreignList.json()).rows).toHaveLength(4);
    expect(
      (
        await h.fetch(imagePath, {
          headers: { cookie: f.people.foreign.cookie },
        })
      ).status,
    ).toBe(200);
    const foreignDecision = await h.fetch(
      `/api/v1/phone-work-reviews/${c.reviewId}/decide`,
      {
        method: "POST",
        headers: {
          cookie: f.people.foreign.cookie,
          "content-type": "application/json",
        },
        body: JSON.stringify({ action: "approve" }),
      },
    );
    expect(foreignDecision.status).toBe(409); // Authorized, but its earlier Start is not approved.
    for (const path of ["/api/v1/phone-work-reviews", imagePath])
      expect(
        (await h.fetch(path, { headers: { cookie: f.people.other.cookie } }))
          .status,
      ).toBe(403);
    expect(
      (
        await h.fetch(`/api/v1/phone-work-reviews/${c.reviewId}/decide`, {
          method: "POST",
          headers: {
            cookie: f.people.other.cookie,
            "content-type": "application/json",
          },
          body: JSON.stringify({ action: "approve" }),
        })
      ).status,
    ).toBe(403);
    const list = await h.fetch("/api/v1/phone-work-reviews", {
      headers: { cookie: f.people.owner.cookie },
    });
    const shown = await list.json();
    expect(
      shown.rows.find((/** @type {any} */ row) => row.id === b.reviewId).store,
    ).toContain("SAMPLE picture store");
    expect(
      shown.rows.find((/** @type {any} */ row) => row.id === d.reviewId).store,
    ).toContain("SAMPLE picture store");
    expect(
      shown.rows.find((/** @type {any} */ r) => r.id === c.reviewId).evidence,
    ).toContainEqual(
      expect.objectContaining({
        state: "received",
        reference: digest,
        imageUrl: imagePath,
      }),
    );
    for (const r of [a, b, c, d]) {
      const decided = await office(`phone-work-reviews/${r.reviewId}/decide`, {
        action: "approve",
      });
      expect(decided.status, JSON.stringify(decided.body)).toBe(200);
      expect(
        (
          await office(`phone-work-reviews/${r.reviewId}/decide`, {
            action: "approve",
          })
        ).body,
      ).toEqual(decided.body);
    }
    expect(
      (await db`select count(*)::int as n from visit_executions`)[0].n,
    ).toBe(1);
    expect(
      (await db`select count(*)::int as n from visit_activities`)[0].n,
    ).toBe(2);
    expect(
      (await db`select count(*)::int as n from field_evidence_files`)[0].n,
    ).toBe(1);
    expect((await db`select count(*)::int as n from op_receipts`)[0].n).toBe(4);
    expect(
      (
        await db`select operation from phone_work_reviews order by received_at`
      ).map((/** @type {any} */ r) => r.operation),
    ).toEqual(originals);
    expect(
      (
        await send("/api/sync/push", { operations: originals })
      ).body.results.every(
        (/** @type {any} */ r) => r.code === "office_review_approved",
      ),
    ).toBe(true);
    // Photo-only queue: its Start is already received; there are no new parent operations.
    const lone = structuredClone(photo);
    lone.clientOpId = crypto.randomUUID();
    lone.payload.photoType = "storefront";
    lone.payload.checksum = digest;
    const lonely = await send("/api/sync/push", { operations: [lone] });
    const review = lonely.body.results[0];
    expect(review.status).toBe("review");
    expect(
      (
        await send("/api/sync/saved-photo", {
          ...data,
          reviewId: review.reviewId,
        })
      ).res.status,
    ).toBe(200);
    expect(
      (
        await office(`phone-work-reviews/${review.reviewId}/decide`, {
          action: "reject",
          reason: "SAMPLE duplicate picture",
        })
      ).status,
    ).toBe(200);
    expect(
      (await db`select count(*)::int as n from field_evidence_files`)[0].n,
    ).toBe(1);
    expect(
      (
        await h.fetch("/api/me", {
          headers: { authorization: "Bearer " + f.who.access },
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);
    expect(canonicalJson([parent, child, photo, grandchild])).toBe(
      canonicalJson(originals),
    );
  });
