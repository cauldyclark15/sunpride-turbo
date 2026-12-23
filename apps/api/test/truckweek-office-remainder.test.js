import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "./harness.js";
import { loadingFixture } from "./truck-loading-fixture.js";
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

/** @param {string} path @param {any} [body] @param {string} [key] */
const call = (path, body, key) => f.call("checker", path, body, key);
const audit = async () => (await call(`/audit?id=${f.id}`)).body;

test("office count closes with explained stock still on the van without moving or erasing it (SP-0383)", async () => {
  const w = (await call(`?id=${f.id}`)).body;
  expect(
    (
      await f.call("approver", "/approve-loading", {
        id: f.id,
        baseUpdatedAt: w.updatedAt,
        tripId: f.trip,
      })
    ).status,
  ).toBe(200);
  // Loading more than the depot owns must leave all stock and load lines unchanged.
  const insufficient = await call("/load", {
    id: f.id,
    lines: f.products.map((productId) => ({ productId, loadedBase: 21 })),
  });
  expect(insufficient.status).toBe(422);
  expect(insufficient.body.error).toMatchObject({
    code: "negative_stock",
    message: "Insufficient available stock",
  });
  expect(
    (
      await h.db`select count(*)::int as n from truck_week_loaded_lines where week_id=${f.id} and loaded_base is not null`
    )[0].n,
  ).toBe(0);
  expect(
    (
      await call("/load", {
        id: f.id,
        lines: f.products.map((productId) => ({ productId, loadedBase: 10 })),
      })
    ).status,
  ).toBe(200);
  // Fixture boundary: a completed day with carried stock; not a phone/day-closure proof.
  await h.db`update van_trips set status='closed' where id=${f.trip}`;
  const before =
    await h.db`select product_id,physical_base::text,available_base::text,version from inventory_balances where location_id=${f.van} order by product_id`;
  expect(before.map((/** @type {any} */ r) => r.physical_base)).toEqual([
    "10",
    "10",
  ]);
  const basis = await audit();
  const lines = f.products.map((productId) => ({
    productId,
    countedBase: 10,
    remainingBase: 0,
    unsoldBase: 0,
    damagedBase: 0,
    expiredBase: 0,
    customerReturnsBase: 0,
    empties: 0,
    reason: "",
  }));
  expect(
    (await call("/check", { weekId: f.id, basisHash: basis.basisHash, lines }))
      .status,
  ).toBe(200);
  expect(
    (
      await f.call("approver", "/receive-cash", {
        weekId: f.id,
        basisHash: basis.basisHash,
        amountMinor: "0",
      })
    ).status,
  ).toBe(200);
  let a = await audit();
  const refused = await call("/close", { weekId: f.id, checkId: a.check.id });
  expect(refused.status).toBe(400);
  expect(refused.body.error.message).toBe(
    "Explain the van's remaining stock before signing.",
  );
  expect((await audit()).locked).toBe(false);
  // A reason without the matching remainder must not conceal the count mistake.
  const noteOnly = lines.map((l) => ({
    ...l,
    reason: "Sample sealed carry-over",
  }));
  expect(
    (
      await call("/check", {
        weekId: f.id,
        basisHash: basis.basisHash,
        lines: noteOnly,
      })
    ).status,
  ).toBe(200);
  a = await audit();
  expect(
    (await call("/close", { weekId: f.id, checkId: a.check.id })).status,
  ).toBe(400);
  // Same total checker count: 0 unloaded + 10 left, not 10 + 10.
  const corrected = lines.map((l) => ({
    ...l,
    countedBase: 0,
    remainingBase: 10,
    reason: "Sample sealed carry-over",
  }));
  expect(
    (
      await call("/check", {
        weekId: f.id,
        basisHash: basis.basisHash,
        lines: corrected,
      })
    ).status,
  ).toBe(200);
  a = await audit();
  for (const l of a.facts.lines)
    expect(l).toMatchObject({
      checkerBase: 10,
      returnedBase: 0,
      remainingBase: 10,
      varianceBase: 0,
      reason: "Sample sealed carry-over",
    });
  const payload = { weekId: f.id, checkId: a.check.id },
    key = crypto.randomUUID();
  expect((await call("/close", payload, key)).status).toBe(200);
  expect((await call("/close", payload, key)).status).toBe(200);
  a = await audit();
  expect(a.locked).toBe(true);
  expect(a.status).toBe("Closed");
  expect(
    a.facts.lines.every(
      (/** @type {any} */ l) =>
        l.remainingBase === 10 &&
        l.checkerBase === 10 &&
        l.reason === "Sample sealed carry-over",
    ),
  ).toBe(true);
  expect(
    await h.db`select product_id,physical_base::text,available_base::text,version from inventory_balances where location_id=${f.van} order by product_id`,
  ).toEqual(before);
  expect(
    (
      await h.db`select count(*)::int as n from truck_week_locks where week_id=${f.id}`
    )[0].n,
  ).toBe(1);
}, 60000);
