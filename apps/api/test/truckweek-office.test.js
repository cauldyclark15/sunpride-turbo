import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness, deviceKey, registerDevice } from "./harness.js";
import { loadingFixture } from "./truck-loading-fixture.js";
import { postMovement } from "../src/domains/inventory/posting.js";
import { explainStock } from "../src/domains/van/facts.js";
import { loadingDetail } from "../src/domains/truckweek/loading.js";
import { tx } from "@sunpride/db/client";
import { install as org } from "../src/domains/org/index.js";
import { install as truckweek } from "../src/domains/truckweek/index.js";
import { install as van } from "../src/domains/van/index.js";
/** @type {import('./harness.js').Harness} */ let h;
/** @type {Awaited<ReturnType<typeof loadingFixture>>} */ let f;
beforeAll(async () => {
  h = await startHarness({ installers: [org, truckweek, van] });
  f = await loadingFixture(h);
}, 60000);
afterAll(async () => {
  await h?.close();
});
/** @param {string} name @param {string} path @param {any} [body] @param {string} [key] */
async function call(name, path, body, key = crypto.randomUUID()) {
  const r = await h.fetch(`/api/v1/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      cookie: f.people[name].cookie,
      "content-type": "application/json",
      "idempotency-key": key,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: r.status, body: await r.json() };
}
const detail = async () => (await f.call("checker", `?id=${f.id}`)).body;
test("SP-0383 office request revision, adjusted approval, loading, count, cash difference and closure without SAP or planning", async () => {
  let w = await detail();
  expect(
    (
      await call("checker", "stock-requests/submit", {
        id: f.id,
        baseUpdatedAt: w.updatedAt,
      })
    ).status,
  ).toBe(200);
  expect((await call("approver", "stock-requests/summary")).body.waiting).toBe(
    1,
  );
  w = await detail();
  expect(
    (
      await call("approver", "stock-requests/reject", {
        id: f.id,
        baseUpdatedAt: w.updatedAt,
        reason: "Please revise",
      })
    ).status,
  ).toBe(200);
  w = await detail();
  expect(
    (
      await f.call("checker", "/save", {
        ...f.request,
        baseUpdatedAt: w.updatedAt,
      })
    ).status,
  ).toBe(200);
  w = await detail();
  expect(
    (
      await call("checker", "stock-requests/submit", {
        id: f.id,
        baseUpdatedAt: w.updatedAt,
      })
    ).status,
  ).toBe(200);
  w = await detail();
  const approved = f.products.map((productId, i) => ({
    productId,
    approvedBase: 8 + i,
  }));
  const payload = { id: f.id, baseUpdatedAt: w.updatedAt, lines: approved };
  const key = crypto.randomUUID();
  expect(
    (await call("approver", "stock-requests/approve", payload, key)).status,
  ).toBe(200);
  expect(
    (await call("approver", "stock-requests/approve", payload, key)).status,
  ).toBe(200);
  w = await detail();
  expect(w.lines.map((/** @type {any} */ l) => l.requestedBase)).toEqual([
    10, 10,
  ]);
  expect(w.lines.map((/** @type {any} */ l) => l.approvedBase)).toEqual([8, 9]);
  expect((await call("approver", "stock-requests/summary")).body.waiting).toBe(
    0,
  );
  expect(
    (
      await call("checker", "stock-requests/encode", {
        id: f.id,
        baseUpdatedAt: w.updatedAt,
        sapOrderReference: "SAMPLE-SO-383",
      })
    ).status,
  ).toBe(200);
  w = await detail();
  expect(
    (
      await f.call("checker", "/prepare-loading", {
        id: f.id,
        baseUpdatedAt: w.updatedAt,
      })
    ).status,
  ).toBe(200);
  w = await detail();
  expect(
    w.loading.lines.map((/** @type {any} */ l) => l.approvedBase).sort(),
  ).toEqual([8, 9]);
  const loaded = await f.call("checker", "/load", {
    id: f.id,
    lines: approved.map((/** @type {any} */ l) => ({
      productId: l.productId,
      loadedBase: l.approvedBase,
    })),
  });
  expect(loaded.status, JSON.stringify(loaded)).toBe(200);
  expect((await detail()).encoderFacts.sapOrderReference).toBe("SAMPLE-SO-383");
  // Unit-test precondition: canonical unload writer, then the trip's existing source explanation.
  await tx(h.db, async (db) => {
    const trip = (await db`select * from van_trips where id=${f.trip}`)[0];
    const moved = await postMovement(db, {
      kind: "van_unload",
      sourceType: "sample",
      sourceId: "SP-0383",
      idempotencyKey: "SP-0383 unload",
      organizationId: "sunpride",
      actor: f.people.checker.actor,
      occurredAt: Date.now(),
      lines: approved.map((/** @type {any} */ l) => ({
        productId: l.productId,
        quantityBase: l.approvedBase,
        uom: "PC",
        fromLocationId: f.van,
        toLocationId: f.depot,
      })),
    });
    await explainStock(
      db,
      trip,
      moved.movementId,
      "unload",
      approved.map((/** @type {any} */ l) => ({
        productId: l.productId,
        delta: -l.approvedBase,
        facts: {
          code: "SAMPLE",
          name: "SAMPLE stock",
          quantityScale: "1",
          uomCode: "PC",
        },
      })),
    );
    await db`update van_trips set status='closed' where id=${f.trip}`;
  });
  let audit = (await call("checker", `truck-weeks/audit?id=${f.id}`)).body;
  const lines = audit.basis.lines.map((/** @type {any} */ l) => ({
    productId: l.productId,
    countedBase: l.loadedBase - 1,
    unsoldBase: 0,
    damagedBase: 0,
    expiredBase: 0,
    customerReturnsBase: 0,
    empties: 0,
    remainingBase: 0,
    reason: "",
  }));
  expect(
    (
      await f.call("checker", "/check", {
        weekId: f.id,
        basisHash: audit.basisHash,
        lines,
      })
    ).status,
  ).toBe(200);
  audit = (await call("approver", `truck-weeks/audit?id=${f.id}`)).body;
  expect(
    audit.facts.lines.every((/** @type {any} */ l) => l.varianceBase === 1),
  ).toBe(true);
  expect(
    (
      await f.call("approver", "/receive-cash", {
        weekId: f.id,
        basisHash: audit.basisHash,
        amountMinor: "100",
        note: "SAMPLE extra cash",
      })
    ).status,
  ).toBe(200);
  const receiptBefore = (await call("checker", `truck-weeks/audit?id=${f.id}`))
    .body.cashReceipt;
  const closed = await f.call("approver", "/close", {
    weekId: f.id,
    checkId: audit.check.id,
  });
  expect(closed.status, JSON.stringify(closed)).toBe(200);
  audit = (await call("checker", `truck-weeks/audit?id=${f.id}`)).body;
  expect(audit.locked).toBe(true);
  expect(audit.status).toBe("Closed");
  expect(audit.cashReceipt.receivedMinor).toBe("100");
  expect(audit.cashReceipt.receivedBy).toBe(receiptBefore.receivedBy);
  await h.db`update profiles set name='SAMPLE renamed cashier' where id=${f.people.approver.id}`;
  const frozenReceipt = (await call("checker", `truck-weeks/audit?id=${f.id}`))
    .body.cashReceipt;
  expect(frozenReceipt.receivedBy).toBe(receiptBefore.receivedBy);
  await h.db`update profiles set name=${receiptBefore.receivedBy} where id=${f.people.approver.id}`;
  expect((await detail()).status).toBe("reviewed");
  for (const report of ["request", "loading", "count", "cashier"]) {
    const printed = await f.call(
      "checker",
      `?id=${f.id}&format=print&report=${report}`,
    );
    expect(printed.status).toBe(200);
    expect(printed.body).not.toMatch(/numerator|legacy weekly sheet|centavos/);
    expect(printed.body).toContain("SAMPLE-SO-383");
    if (report === "request")
      expect(printed.body).toContain(
        '<td>10</td><td class="approved"><strong>8</strong></td>',
      );
    if (report === "count") {
      expect(printed.body).toContain("Checker count");
      expect(printed.body).toContain("1 PC missing");
    }
    if (report === "cashier") {
      expect(printed.body).toContain("Cash received");
      expect(printed.body).toContain("₱1.00");
      expect(printed.body).toContain(receiptBefore.receivedBy);
    }
  }
  expect(
    (
      await f.call("checker", "/check", {
        weekId: f.id,
        basisHash: audit.basisHash,
        lines,
      })
    ).status,
  ).not.toBe(200);
}, 60000);
test("SP-0383 office commands do not grant stock or cash writes to the seller", async () => {
  for (const path of ["check", "receive-cash", "close", "prepare-loading"]) {
    expect(
      (await f.call("seller", `/${path}`, { id: f.id, weekId: f.id })).status,
    ).toBe(403);
  }
});
test("SP-0383 retained stock-in migrates once to main's confirmation without moving stock or changing closed facts", async () => {
  const device = await registerDevice(h, {
    profileId: f.people.seller.id,
    orgUnitId: f.unit,
    key: await deviceKey(),
  });
  await h.db`update van_trips set started_device_id=${device} where id=${f.trip}`;
  await h.db`create table van_stock_in_lines(trip_id uuid,product_id uuid,confirmed_base bigint,expected_base bigint,confirmed_by uuid,created_at timestamptz)`;
  const at = new Date("2026-12-20T17:00:14.462Z");
  await h.db`insert into van_stock_in_lines values(${f.trip},${f.products[0]},7,8,${f.people.seller.id},${at})`;
  const before = await detail();
  const movements = (
    await h.db`select count(*)::int as n from inventory_movements`
  )[0].n;
  const sql = await Bun.file(
    new URL(
      "../../../packages/db/migrations/0881_retained_stock_confirmation.sql",
      import.meta.url,
    ),
  ).text();
  await h.db.unsafe(sql);
  await h.db.unsafe(sql);
  const rows =
    await h.db`select * from route_day_confirmations where trip_id=${f.trip} and kind='stock_in'`;
  expect(rows.length).toBe(1);
  expect(rows[0].captured_at).toEqual(at);
  expect(rows[0].facts.lines).toEqual([
    { productId: f.products[0], actualBase: "7", expectedBase: "8" },
  ]);
  const loading = await loadingDetail(h.db, f.id);
  if (!loading) throw new Error("Expected the retained loading record");
  expect(
    loading.lines.find((/** @type {any} */ l) => l.productId === f.products[0])
      .confirmedBase,
  ).toBe(7);
  expect(
    loading.lines.find((/** @type {any} */ l) => l.productId === f.products[0])
      .loadedBase,
  ).toBe(8);
  expect(
    (await h.db`select count(*)::int as n from inventory_movements`)[0].n,
  ).toBe(movements);
  expect(await detail()).toEqual(before);
});
