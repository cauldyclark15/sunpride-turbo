import { test, expect } from "bun:test";
import { startHarness } from "./harness.js";
import { stockRequestFixture } from "./stock-request-fixture.js";
import { install as org } from "../src/domains/org/index.js";
import { install as truckweek } from "../src/domains/truckweek/index.js";

test("SP-0419 a salesman made inactive leaves his stock request listed and unchangeable", async () => {
  const h = await startHarness({ installers: [org, truckweek] });
  try {
    const f = await stockRequestFixture(h);
    const weekStart = "2026-12-21";
    /** @param {string} who @param {string} path @param {any} [body] */
    async function call(who, path, body) {
      const res = await h.fetch("/api/v1/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          cookie: f.people[who].cookie,
          "content-type": "application/json",
          "idempotency-key": crypto.randomUUID(),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: res.status, body: await res.json() };
    }
    const saved = await call("owner", "truck-weeks/save", {
      salespersonProfileId: f.people.seller.id,
      weekStart,
      vehicleId: f.vehicle,
      tripIds: [],
      lines: [{ productId: f.productId, requestedBase: 24, servedBase: 0 }],
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const id = saved.body.id;
    await h.db`update truck_weeks set request_status='submitted',request_submission=${{ profileId: f.people.seller.id, at: new Date().toISOString() }} where id=${id}`;
    await h.db`update profiles set status='disabled' where id=${f.people.seller.id}`;

    for (const who of ["owner", "cdm"]) {
      const list = await call(who, "stock-requests");
      expect(list.status, JSON.stringify(list.body)).toBe(200);
      expect(list.body.rows.map((/** @type {any} */ r) => r.id)).toEqual([id]);
      expect(list.body.totals.waiting).toBe(1);
      const week = await call(who, "truck-weeks?weekStart=" + weekStart);
      expect(week.status, JSON.stringify(week.body)).toBe(200);
      expect(week.body.rows.map((/** @type {any} */ r) => r.id)).toEqual([id]);
      const one = await call(who, "stock-requests?id=" + id);
      expect(one.status, JSON.stringify(one.body)).toBe(200);
      expect(one.body).toMatchObject({
        sellerInactive: true,
        canDecide: false,
      });
      for (const path of ["?id=", "/day?id=", "/audit?id="]) {
        const res = await call(who, "truck-weeks" + path + id);
        expect(res.status, path + JSON.stringify(res.body)).toBe(200);
      }
      expect((await call(who, "stock-requests/summary")).body.waiting).toBe(1);
    }
    expect((await call("foreign", "stock-requests?id=" + id)).status).toBe(403);
    expect((await call("foreign", "stock-requests")).body.rows).toEqual([]);

    const refused = await call("cdm", "stock-requests/reject", {
      id,
      expectedRevision: 0,
      reason: "SAMPLE",
    });
    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    const [w] =
      await h.db`select request_status from truck_weeks where id=${id}`;
    expect(w.request_status).toBe("submitted");
  } finally {
    await h.close();
  }
}, 60000);
