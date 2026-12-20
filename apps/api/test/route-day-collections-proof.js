import { expect } from "bun:test";
import { signedPost } from "./harness.js";
import {
  configuration,
  PROFILE_ROUTE,
} from "../src/domains/callflow/engine.js";

/** Additional assertions run in route-day.test's real authenticated harness, before closing.
 * @param {any} h @param {any} seller @param {string} unit @param {string} tripId @param {string[]} accepted @param {any[]} manifest */
export async function collectEarlierInvoice(
  h,
  seller,
  unit,
  tripId,
  accepted,
  manifest,
) {
  const [store] =
    await h.db`select * from outlets where code='SAMPLE380-STORE'`;
  const [trip] = await h.db`select * from van_trips where id=${tripId}`;
  const old = crypto.randomUUID(),
    sale = crypto.randomUUID();
  await h.db`insert into van_trips(id,organization_id,org_unit_id,trip_number,vehicle_id,truck_location_id,source_location_id,service_date,salesperson_profile_id,salesperson_subject,status,created_by)
    values(${old},${trip.organization_id},${unit},${"OLD-" + old},${trip.vehicle_id},${trip.truck_location_id},${trip.source_location_id},current_date-30,${seller.profile.id},${seller.userId},'closed',${seller.userId})`;
  await h.db`insert into van_sales(id,trip_id,outlet_id,receipt_number,total_centavos,receipt,captured_request)
    values(${sale},${old},${store.id},${"SAMPLE-OLD-" + sale},1000,${{ customer: { name: store.name }, payment: { kind: "credit" } }},${{ sample: true }})`;
  await h.db`insert into fiscal_tender_rules(org_unit_id,method,label,reference_label,enabled,effective_from,sample,entered_by) values(${unit},'gcash','GCash','Reference',true,now()-interval '1 day',true,${seller.profile.id})`;
  const config = await configuration(h.db, PROFILE_ROUTE, store, Date.now()),
    call = crypto.randomUUID();
  async function apply(/** @type {string} */ kind, /** @type {any} */ facts) {
    const key = crypto.randomUUID(),
      at = Date.now();
    const op = {
      clientOpId: key,
      opType: kind,
      clientTime: at,
      dependsOn: [...accepted],
      payload: { tripId, deviceTime: at, ...facts },
    };
    const r = await signedPost(h, seller, "/api/sync/push", {
      version: 2,
      app: "field-android",
      deviceId: seller.deviceId,
      scopeId: unit,
      operations: [op],
    });
    expect(r.body.results[0], JSON.stringify(r.body.results[0])).toMatchObject({
      status: "applied",
    });
    accepted.push(key);
    manifest.push({ clientRequestId: key, kind });
    return op;
  }
  await apply("call.start", {
    outletId: store.id,
    routeSales: 1,
    clientCallId: call,
    flowDefinitionId: config.definition.id,
  });
  const op = await apply("payment.record", {
    outletId: store.id,
    routeSales: 1,
    clientCallId: call,
    saleId: sale,
    paymentId: crypto.randomUUID(),
    method: "gcash",
    reference: "SAMPLE-380-OLD",
    amountMinor: "1000",
    receiptNumber: "SAMPLE-COLLECTION-380",
  });
  await apply("call.close", {
    outletId: store.id,
    routeSales: 1,
    clientCallId: call,
    note: "Collected old bill",
  });
  expect(
    (
      await h.db`select amount_centavos,trip_id from van_payments where sale_id=${sale}`
    )[0],
  ).toMatchObject({ amount_centavos: "1000", trip_id: tripId });
  expect(
    (
      await h.db`select id from fiscal_documents where source_id=${op.payload.paymentId}`
    ).length,
  ).toBe(0);
  expect(
    (
      await h.db`select state,zero_sale_reason from call_executions where client_call_id=${call}`
    )[0],
  ).toMatchObject({ state: "closed", zero_sale_reason: null });
  const replay = await signedPost(h, seller, "/api/sync/push", {
    version: 2,
    app: "field-android",
    deviceId: seller.deviceId,
    scopeId: unit,
    operations: [op],
  });
  expect(replay.body.results[0].status).toBe("duplicate");
  expect(
    (await h.db`select id from van_payments where sale_id=${sale}`).length,
  ).toBe(1);
}
