import { expect } from "bun:test";
import { signedPost } from "./harness.js";
import { postMovement } from "../src/domains/inventory/posting.js";
import { explainStock, cashExpectation } from "../src/domains/van/facts.js";

/** SP-0192: a Route Sales receipt carries no invoice series, so its refund takes no credit memo range.
 * Sale and refund cancel out, so the counts later in route-day.test are unchanged.
 * @param {any} h @param {any} seller @param {string} unit @param {string} tripId @param {string} product @param {string[]} accepted @param {any[]} manifest */
export async function refundRouteSale(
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
    number = `${trip.trip_number}-0A1B2C3D-0001`;
  const line = {
    productId: product,
    name: "Sample product",
    quantityBase: "1",
    uomCode: "PC",
    quantityScale: "1",
    unitPriceMinor: "100",
    grossMinor: "100",
    discountMinor: "0",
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
  const refundId = crypto.randomUUID();
  const send = async (/** @type {string} */ creditNumber) => {
    const at = Date.now(),
      key = crypto.randomUUID();
    const op = {
      clientOpId: key,
      opType: "refund.record",
      clientTime: at,
      dependsOn: [...accepted],
      payload: {
        tripId,
        deviceTime: at,
        refundId,
        originalSale: { saleId: id, receiptNumber: number },
        lines: [{ lineIndex: 0, productId: product, quantityBase: "1" }],
        reasonCode: "RF-CHANGED-MIND",
        expectedMinor: "100",
        tenders: [{ method: "cash", amountCentavos: "100" }],
        creditNumber,
        refundNumber: 1,
        approval: { method: "none" },
      },
    };
    const r = await signedPost(h, seller, "/api/sync/push", {
      version: 2,
      app: "field-android",
      deviceId: seller.deviceId,
      scopeId: unit,
      operations: [op],
    });
    return { key, result: r.body.results[0] };
  };
  expect((await send("MADE-UP-1")).result.status).not.toBe("applied");
  const good = await send(`${trip.trip_number}-0A1B2C3D-0002`);
  expect(good.result, JSON.stringify(good.result)).toMatchObject({
    status: "applied",
  });
  accepted.push(good.key);
  manifest.push({ clientRequestId: good.key, kind: "refund.record" });
  const [saved] = await h.db`select * from sale_refunds where id=${refundId}`;
  expect(saved.fiscal_document_id).toBeNull();
  expect(saved.credit_number).toBe(`${trip.trip_number}-0A1B2C3D-0002`);
  expect(String(await cashExpectation(h.db, trip.id))).toBe("0");
}
