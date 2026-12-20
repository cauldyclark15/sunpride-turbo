import { expect } from "bun:test";
import { signedPost } from "./harness.js";
import { postMovement } from "../src/domains/inventory/posting.js";
import { explainStock, cashExpectation } from "../src/domains/van/facts.js";

/** Seed only the original sample invoice; cancellation/replay use the real signed phone gateway.
 * @param {any} h @param {any} seller @param {string} unit @param {string} tripId @param {string} product @param {string[]} accepted @param {any[]} manifest */
export async function cancelRouteInvoice(
  h,
  seller,
  unit,
  tripId,
  product,
  accepted,
  manifest,
) {
  const [trip] = await h.db`select * from van_trips where id=${tripId}`;
  const [store] =
    await h.db`select * from outlets where code='SAMPLE380-STORE'`;
  const id = crypto.randomUUID(),
    number = `SAMPLE-CANCEL-${id}`;
  const line = {
    productId: product,
    quantityBase: "1",
    uomCode: "PC",
    quantityScale: "1",
    unitPriceMinor: "100",
    totalMinor: "100",
  };
  const tender = {
    method: "cash",
    kind: "cash",
    amountMinor: "100",
    tenderedMinor: "100",
    changeMinor: "0",
    status: "paid",
  };
  await h.db.begin(async (/** @type {any} */ db) => {
    await db`insert into van_sales(id,trip_id,outlet_id,receipt_number,total_centavos,receipt,captured_request) values(${id},${tripId},${store.id},${number},100,${{ lines: [line], payment: tender }},${{ sample: true }})`;
    await postMovement(db, {
      kind: "pos_sale",
      sourceType: "van_sale",
      sourceId: id,
      idempotencyKey: `sample:${id}`,
      occurredAt: Date.now(),
      organizationId: "sunpride",
      actor: { profileId: seller.profile.id, userId: seller.userId },
      authorizedLocations: [trip.truck_location_id],
      lines: [
        {
          productId: product,
          fromLocationId: trip.truck_location_id,
          toLocationId: null,
          quantityBase: 1,
          uom: "PC",
        },
      ],
    });
    await explainStock(db, trip, id, "sale", [
      { productId: product, delta: -1n },
    ]);
    await db`insert into van_payments(id,trip_id,sale_id,kind,method,amount_centavos,facts) values(${crypto.randomUUID()},${tripId},${id},'sale','cash',100,${tender})`;
  });
  const at = Date.now(),
    key = crypto.randomUUID();
  const op = {
    clientOpId: key,
    opType: "sale.void",
    clientTime: at,
    dependsOn: [...accepted],
    payload: {
      tripId,
      deviceTime: at,
      saleId: id,
      receiptNumber: number,
      totalMinor: "100",
      reasonCode: "wrong_items",
      approval: { method: "none" },
    },
  };
  const send = () =>
    signedPost(h, seller, "/api/sync/push", {
      version: 2,
      app: "field-android",
      deviceId: seller.deviceId,
      scopeId: unit,
      operations: [op],
    });
  const r = await send();
  expect(r.body.results[0], JSON.stringify(r.body)).toMatchObject({
    status: "applied",
  });
  accepted.push(key);
  manifest.push({ clientRequestId: key, kind: "sale.void" });
  expect(
    await h.db`select approval_id from van_sale_voids where sale_id=${id}`,
  ).toEqual([{ approval_id: null }]);
  expect(
    (
      await h.db`select physical_base,weighted_average_cost_minor from inventory_balances where location_id=${trip.truck_location_id} and product_id=${product}`
    )[0],
  ).toMatchObject({ physical_base: "20", weighted_average_cost_minor: "100" });
  expect(await cashExpectation(h.db, tripId)).toBe(0n);
  expect((await send()).body.results[0].status).toBe("duplicate");
  expect(
    await h.db`select id from van_sale_voids where sale_id=${id}`,
  ).toHaveLength(1);
  expect(
    await h.db`select id from van_payments where sale_id=${id} and kind='void_refund'`,
  ).toHaveLength(1);
}
