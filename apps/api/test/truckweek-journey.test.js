// SP-0376 acceptance journey: one authenticated sample week from loading to the locked, signed audit.
//
// load (weekly request + approval + real stock posting)
//   -> sell (signed Van-app phone, `sale.record`, fiscal receipt, cash payment)
//   -> unload (`unload.record`, local trip completion, office warehouse receipt, settlement sign-off)
//   -> seller's signed weekly count -> checker's signed count (signed Checker phone)
//   -> cash remittance with receipt photo (signed Field-app phone) confirmed by Finance
//   -> variance report -> manager lock -> SAP acknowledgement through the real outbox.
//
// Every source fact below is written by the product's own workflow: HTTP office routes and signed device pushes
// against real Postgres and the real stock writer. Nothing in this file inserts into van_sales, van_sale_lines,
// van_payments, van_stock_events, files, field_cash_remittances, van_settlements or van_sap_requests.
// Fixture setup only (labelled SAMPLE): org units, people/devices, product, locations, vehicle, outlet, fiscal series,
// route policies, the SAP price condition, the SAP location masters, the planned van_trips row (the planner refuses past
// days and the weekly audit covers Monday-Saturday only, so the trip is planted on the week's Monday, as in the other
// SP-0376 test) and the opening depot balance (posted through postMovement).
// The SAP side is the repo's sap-mock process driven by the real integration outbox (no hand-written acknowledgement).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { encode } from "jpeg-js";
import { tx } from "@sunpride/db/client";
import {
  startHarness,
  deviceKey,
  registerDevice,
  nativeSignIn,
  bind,
  signedPost,
} from "./harness.js";
import { domainInstallers } from "../src/domains/index.js";
import { actorFor } from "../src/core/context.js";
import { capabilitiesFor } from "../src/core/capabilities.js";
import { sha256Hex } from "../src/core/util.js";
import { postMovement } from "../src/domains/inventory/posting.js";
import { mondayOf } from "../src/domains/truckweek/index.js";
import { today, PAYMENT_METHODS } from "../src/domains/van/model.js";
import { expectedStock } from "../src/domains/van/facts.js";
import { stockCountCode } from "../src/domains/van/approvals.js";
import { allocateDocumentNumber } from "../src/domains/fiscal/series.js";
import { ingestMaster } from "../src/domains/integration/replicas.js";
import { runOutbox } from "../src/domains/integration/outbox.js";
import { weeklySettlements } from "../src/domains/decide/index.js";
import { sampleMaster } from "../../sap-mock/src/sample.js";
import { startMock } from "../../sap-mock/src/server.js";
import {
  deviceProofDir,
  inviteDevice,
  waitForDevice,
  deviceProofTimeout,
} from "./weekly-audit-device.js";

const PASSWORD = "sample-journey-password";
const SIGN = {
  strokes: [
    [
      [100, 200],
      [2000, 5000],
      [5000, 1500],
      [9000, 7000],
    ],
  ],
};
const PRICE = 100; // centavos per piece (SAMPLE SAP condition)
const LOADED = 100;
const SOLD = 70;
const RETURNED = 30;
const CASH = String(SOLD * PRICE);

/** @type {import("./harness.js").Harness} */ let h;
/** @type {Record<string, any>} */ const people = {};
/** @type {any} */ let sap = null;
/** @type {any[]} */ const accepted = [];
/** @type {Record<string, any>} */ const s = {};
const unit = crypto.randomUUID();
const root = crypto.randomUUID();
const depot = crypto.randomUUID();
const truck = crypto.randomUUID();
const vehicle = crypto.randomUUID();
const outlet = crypto.randomUUID();
// The weekly audit covers Monday-Saturday trips and the planner refuses past days, so the journey runs on the Monday of
// a week more than 30 days ago. SP-0377: delivery age cannot refuse retained work.
// Phone operations carry sample capture times, not the reconnection time.
const weekStart = mondayOf(today(Date.now() - 45 * 86_400_000));
let tick = 0;
const clock = () => Date.parse(`${weekStart}T09:00:00+08:00`) + ++tick * 60_000;

function receiptPhoto() {
  const width = 64,
    height = 64,
    data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (i * 7) % 255;
    data[i + 1] = 120;
    data[i + 2] = 200;
    data[i + 3] = 255;
  }
  const bytes = Buffer.from(encode({ data, width, height }, 80).data);
  return {
    mimeType: "image/jpeg",
    bytesBase64: bytes.toString("base64"),
    sha256: sha256Hex(bytes),
  };
}

/** @param {string} name @param {string} role @param {string} orgUnitId @param {{device?: string, selling?: boolean, settlementDevice?: boolean}} [o] */
async function person(name, role, orgUnitId, o = {}) {
  const email = `${name}@example.test`;
  const hash = await Bun.password.hash(PASSWORD, { algorithm: "argon2id" });
  const [u] =
    await h.db`insert into users(email,password_hash) values(${email},${hash}) returning id`;
  const [p] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id,selling) values(${u.id},${u.id},${"SAMPLE " + name},${email},${role},'active',${orgUnitId},${o.selling ?? false}) returning id`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${p.id},${orgUnitId},${role},'2020-01-01','SAMPLE','SAMPLE')`;
  const token = "sps_sample_journey_" + name;
  await h.db`insert into sessions(user_id,token_hash,app,expires_at) values(${u.id},${sha256Hex(token)},'web',now()+interval '1 day')`;
  /** @type {Record<string, any>} */
  const who = {
    profileId: p.id,
    userId: u.id,
    subject: u.id,
    name: "SAMPLE " + name,
    role,
    orgUnitId,
    capabilities: new Set(capabilitiesFor(role)),
    cookie: "sp_session=" + token,
    email,
  };
  // Field Route Sales now closes directly (SP-0380). Keep this strict Van
  // settlement journey, while weekly counts still use the seller's Field phone.
  for (const app of o.device
    ? [o.device, ...(o.settlementDevice ? ["van-android"] : [])]
    : []) {
    const key = await deviceKey();
    const deviceId = await registerDevice(h, {
      profileId: p.id,
      orgUnitId,
      key,
      app,
    });
    await h.db`insert into device_integrity_assessments(device_id,rooted,tampered,source,observed_at,expires_at,evidence) values (${deviceId},false,false,'android-self-report',now()-interval '1 day',now()+interval '30 days',${{ verified: false }})`;
    const login = await nativeSignIn(h, email, PASSWORD, app, {
      keyId: key.keyId,
      publicKeySpki: key.publicKeySpki,
    });
    expect(typeof login.body.accessToken, JSON.stringify(login.body)).toBe(
      "string",
    );
    const bound = await bind(h, login.body.accessToken, deviceId, key);
    expect(bound.body.bindingStatus, JSON.stringify(bound.body)).toBe("bound");
    who[app === o.device ? "phone" : "tripPhone"] = {
      access: login.body.accessToken,
      deviceId,
      key,
      app,
    };
  }
  return who;
}

/** @param {string} name @param {string} base @param {string} path @param {any} [body] @param {string} [key] */
async function http(name, base, path, body, key = crypto.randomUUID()) {
  const res = await h.fetch(`/api/v1/${base}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      cookie: people[name].cookie,
      "content-type": "application/json",
      "idempotency-key": key,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  const type = res.headers.get("content-type") ?? "";
  return {
    status: res.status,
    body: type.includes("json") ? JSON.parse(text) : text,
  };
}
/** @param {string} name @param {string} path @param {any} [body] @param {string} [key] */
const week = (name, path, body, key) =>
  http(name, "truck-weeks/", path, body, key);
/** @param {string} name @param {string} path @param {any} [body] */
const van = (name, path, body) => http(name, "van/", path, body);

/** Signed device push of one operation. @param {string} name @param {string} type @param {any} payload @param {{trip?: boolean}} [o] */
async function phoneOp(name, type, payload, o = {}) {
  const at = o.trip ? clock() : Date.now();
  const operation = {
    clientOpId: crypto.randomUUID(),
    opType: type,
    clientTime: at,
    dependsOn: [],
    payload: o.trip
      ? { tripId: s.tripId, settlementVersion: 1, deviceTime: at, ...payload }
      : { deviceTime: at, ...payload },
  };
  const who = o.trip
    ? (people[name].tripPhone ?? people[name].phone)
    : people[name].phone;
  const r = await signedPost(h, who, "/api/sync/push", {
    version: 2,
    app: who.app,
    deviceId: who.deviceId,
    scopeId: unit,
    operations: [operation],
  });
  expect(r.res.status, JSON.stringify(r.body)).toBe(200);
  return { operation, result: r.body.results[0] };
}
/** A van operation of the seller's trip that must be accepted; kept for the trip.close manifest. @param {string} type @param {any} payload */
async function tripOp(type, payload) {
  const { operation, result } = await phoneOp("seller", type, payload, {
    trip: true,
  });
  expect(result.status, `${type}: ${JSON.stringify(result)}`).toBe("applied");
  accepted.push(operation);
  return operation;
}
const reading = (
  /** @type {string} */ checkpoint,
  /** @type {string|null} */ store = null,
) => ({
  observationId: crypto.randomUUID(),
  checkpoint,
  deciC: -200,
  method: "manual",
  ...(store ? { outletId: store } : {}),
});
const audit = async () => (await week("manager", `audit?id=${s.weekId}`)).body;
const trucks = async () =>
  Number(
    (
      await h.db`select coalesce(sum(physical_base),0)::text as q from inventory_balances where location_id=${truck} and product_id=${s.product}`
    )[0].q,
  );
const depotQty = async () =>
  Number(
    (
      await h.db`select coalesce(sum(physical_base),0)::text as q from inventory_balances where location_id=${depot} and product_id=${s.product}`
    )[0].q,
  );

beforeAll(async () => {
  h = await startHarness({ installers: domainInstallers });
  const db = h.db;
  await db`insert into org_units(id,organization_id,code,name,type_code,status,effective_from) values(${root},'sunpride','SUNPRIDE','SAMPLE company','national','active','2020-01-01')`;
  await db`insert into org_units(id,organization_id,code,name,type_code,parent_id,status,effective_from) values(${unit},'sunpride','SAMPLE','SAMPLE branch','branch',${root},'active','2020-01-01')`;
  await db`insert into sample_data_rows(batch,table_name,row_id,key) values('sp376-journey','org_units',${unit},'branch')`;
  people.seller = await person("seller", "sales", unit, {
    device: "field-android",
    selling: true,
    settlementDevice: true,
  });
  people.checker = await person("checker", "checker", unit, {
    device: "field-android",
  });
  // The USB run uses additional, real Android Keystore keys on these SAMPLE accounts only.
  if (deviceProofDir)
    await db`update profiles set phone_auto_approve=true where id in (${people.seller.profileId},${people.checker.profileId})`;
  people.manager = await person("manager", "admin", unit);
  people.approver = await person("approver", "manager", unit);
  people.finance = await person("finance", "approver", unit);
  // SAMPLE catalogue, locations, vehicle, store, route policies and SAP price (fixtures, not workflow evidence).
  const [uom] =
    await db`insert into units_of_measure(organization_id,code,name,dimension,decimal_places,active) values('sunpride','PC','Piece','count',0,true) returning id`;
  const [product] =
    await db`insert into products(code,name,category,uom,unit_price,active,organization_id,base_uom_id,quantity_scale,tracking_mode) values('SAMPLE-JOURNEY','SAMPLE weekly stock','Sample','PC',0,true,'sunpride',${uom.id},1,'none') returning id`;
  s.product = product.id;
  for (const [id, type] of [
    [depot, "warehouse"],
    [truck, "truck"],
  ])
    await db`insert into inventory_locations(id,organization_id,org_unit_id,site_code,code,name,type,active,allows_picking,allows_receiving,allows_sale,allows_production) values(${id},'sunpride',${unit},'SAMPLE',${id},'SAMPLE location',${type},true,true,true,true,false)`;
  await db`insert into vehicles(id,organization_id,org_unit_id,vehicle_code,plate_number,truck_location_id,home_location_id,status,created_by) values(${vehicle},'sunpride',${unit},'SAMPLE-JOURNEY-VAN','SAMPLE',${truck},${depot},'active','sample')`;
  await db`insert into outlets(id,organization_id,code,name,status,custodian_org_unit_id,channel,created_by) values(${outlet},'sunpride','SAMPLE-STORE','SAMPLE store','active',${unit},'GT','sample')`;
  for (const [kind, facts] of Object.entries({
    cold_chain: {
      intervalMinutes: 60,
      bands: [
        {
          productId: null,
          label: "SAMPLE frozen",
          minDeciC: -250,
          maxDeciC: -180,
        },
      ],
    },
    variance: { toleranceBasisPoints: 50, escalateAfterHours: 24 },
    returnables: { items: [{ code: "crate", label: "SAMPLE crate" }] },
    return_reasons: { items: [{ code: "damaged", label: "SAMPLE damaged" }] },
  }))
    await db`insert into van_policy_versions(org_unit_id,kind,effective_from,source_ref,facts,created_by) values(${unit},${kind},'2020-01-01','SAMPLE',${facts},${people.manager.profileId})`;
  for (const method of PAYMENT_METHODS)
    await db`insert into fiscal_tender_rules(org_unit_id,method,label,reference_label,enabled,effective_from,sample,entered_by) values(${unit},${method.code},${method.label},${method.referenceLabel},true,'2020-01-01',true,${people.manager.profileId})`;
  const [reg] =
    await db`insert into fiscal_registrations(org_unit_id,entity_name,branch_name,tin,address,document_type,status,effective_from,entered_by,sample) values(${unit},'SAMPLE','SAMPLE branch','SAMPLE TIN','SAMPLE address','sales_invoice','sample_not_filed','2020-01-01',${people.manager.profileId},true) returning id`;
  const [series] =
    await db`insert into fiscal_series(registration_id,prefix,first_serial,last_serial,next_allocate,effective_from) values(${reg.id},'SAMPLE-JNY',1,1000,1,'2020-01-01') returning id`;
  s.series = series.id;
  await ingestMaster(
    db,
    sampleMaster("condition", "SP376-JOURNEY-PRICE", {
      productCode: "SAMPLE-JOURNEY",
      uom: "PC",
      customerCode: null,
      channelKey: null,
      unitPriceCentavos: PRICE,
      currency: "PHP",
      taxCode: "SAMPLE-VAT",
      taxBasisPoints: 1200,
      taxInclusive: true,
      priceListCode: "SP376-SAP-CONTROL",
      precedence: 1,
    }),
  );
  // Opening depot stock, posted by the canonical writer (setup, as in the other SP-0376 test).
  await tx(db, (t) =>
    postMovement(t, {
      kind: "opening_balance",
      sourceType: "sample",
      sourceId: "SP-0376 journey opening",
      idempotencyKey: "SP-0376 journey opening",
      occurredAt: Date.now(),
      organizationId: "sunpride",
      actor: people.manager,
      lines: [
        {
          productId: s.product,
          fromLocationId: null,
          toLocationId: depot,
          quantityBase: LOADED,
          uom: "PC",
        },
      ],
    }),
  );
}, 90000);

afterAll(async () => {
  sap?.stop();
  await h?.close();
});

test("the checker completes first sync without visit-writing or selling permission", async () => {
  const checker = people.checker.phone;
  const params = { dayFrom: today(), includeWorkforce: true, schemeEngine: 1 };
  const request = {
    version: 2,
    app: "field-android",
    deviceId: checker.deviceId,
    since: null,
    pageCursor: null,
    scopes: [{ scopeId: unit, projection: "field.bundle", params }],
    limit: 100,
  };
  const first = await signedPost(h, checker, "/api/sync/pull", request);
  expect(first.res.status, JSON.stringify(first.body)).toBe(200);
  const data = first.body.bundles[0].data;
  expect(data.employee).toMatchObject({
    id: people.checker.profileId,
    role: "checker",
    selling: false,
  });
  expect(data.permissions).not.toContain("visit.record");
  expect(data.permissions).not.toContain("van.operate");
  expect(data.permissions).not.toContain("van.week.lock");
  for (const field of [
    "plannedVisits",
    "outlets",
    "localCustomers",
    "tasks",
    "productCatalog",
    "inventoryAvailability",
    "callSheets",
    "orderTerms",
    "accountSummaries",
    "visitExecutions",
  ])
    expect(data[field], field).toEqual([]);
  const delta = await signedPost(h, checker, "/api/sync/pull", {
    ...request,
    since: first.body.nextCursor,
  });
  expect(delta.res.status, JSON.stringify(delta.body)).toBe(200);
  expect(delta.body.bundles[0].changes).toEqual([]);
  const forbiddenVisit = await phoneOp("checker", "visit.checkIn", {
    clientVisitId: crypto.randomUUID(),
    outletId: outlet,
    serviceDate: today(),
    intents: ["sell"],
  });
  expect(forbiddenVisit.result.status).toBe("rejected");
  // The visit adapter deliberately maps capability refusals to its out_of_scope wire code.
  expect(forbiddenVisit.result.code).toBe("out_of_scope");
  expect(
    (
      await h.db`select id from visit_executions where assignee_profile_id=${people.checker.profileId}`
    ).length,
  ).toBe(0);
});

test("office requests the week, a second person approves; the depot clerk loads (real stock posting)", async () => {
  // The planner refuses past days, so the trip row itself is a labelled SAMPLE fixture (as in the other SP-0376 test);
  // everything after it (request, approval, loading, selling, unload) runs through the workflows.
  s.tripId = crypto.randomUUID();
  await h.db`insert into van_trips(id,organization_id,org_unit_id,trip_number,vehicle_id,truck_location_id,source_location_id,service_date,salesperson_profile_id,salesperson_subject,status,created_by,operations_version) values(${s.tripId},'sunpride',${unit},'SAMPLE-JOURNEY-T',${vehicle},${truck},${depot},${weekStart},${people.seller.profileId},${people.seller.subject},'planned','sample',1)`;
  const saved = await week("manager", "save", {
    weekStart,
    salespersonProfileId: people.seller.profileId,
    vehicleId: vehicle,
    tripIds: [s.tripId],
    lines: [{ productId: s.product, requestedBase: LOADED, servedBase: 0 }],
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  s.weekId = saved.body.id;
  const current = (await week("manager", `?id=${s.weekId}`)).body;
  const approved = await week("approver", "approve-loading", {
    id: s.weekId,
    tripId: s.tripId,
    baseUpdatedAt: current.updatedAt,
  });
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  const loaded = await week("manager", "load", {
    id: s.weekId,
    lines: [{ productId: s.product, loadedBase: LOADED }],
  });
  expect(loaded.status, JSON.stringify(loaded.body)).toBe(200);
  expect(loaded.body.status).toBe("closed");
  expect(await trucks()).toBe(LOADED);
  expect(await depotQty()).toBe(0);
  const [trip] = await h.db`select status from van_trips where id=${s.tripId}`;
  expect(trip.status).toBe("loaded");
  const events =
    await h.db`select kind,delta_base::int as delta from van_stock_events where trip_id=${s.tripId}`;
  expect(events).toEqual([{ kind: "load", delta: LOADED }]);
});

test("the seller's signed Van-app phone starts the trip and sells for cash with a fiscal receipt", async () => {
  await tripOp("temperature.record", reading("load_out"));
  await tripOp("trip.start", {
    vehicleConfirmed: true,
    routeConfirmed: true,
    odometerKm: 1000,
  });
  await tripOp("temperature.record", reading("delivery", outlet));
  const allocation = await tx(h.db, async (db) =>
    allocateDocumentNumber(db, {
      actor: await actorFor(db, people.seller.userId),
      deviceId: people.seller.tripPhone.deviceId,
      seriesId: s.series,
      requestKey: crypto.randomUUID(),
      count: 10,
    }),
  );
  const [a] =
    await h.db`select a.id,a.next_issue,s.prefix from fiscal_allocations a join fiscal_series s on s.id=a.series_id where a.id=${allocation.allocationId}`;
  s.saleId = crypto.randomUUID();
  s.receiptNumber = `${a.prefix}-${String(a.next_issue).padStart(9, "0")}`;
  const sale = await tripOp("sale.record", {
    saleId: s.saleId,
    receiptNumber: s.receiptNumber,
    fiscal: { allocationId: a.id, serial: String(a.next_issue) },
    customer: { outletId: outlet },
    currency: "PHP",
    totalMinor: CASH,
    lines: [
      {
        productId: s.product,
        quantityBase: String(SOLD),
        paidBase: String(SOLD),
        freeBase: "0",
        unitPriceMinor: String(PRICE),
        grossMinor: CASH,
        discountMinor: "0",
        totalMinor: CASH,
      },
    ],
    payment: {
      method: "cash",
      kind: "cash",
      amountMinor: CASH,
      tenderedMinor: CASH,
      changeMinor: "0",
      status: "paid",
    },
  });
  const [doc] =
    await h.db`select document_number,source_type from fiscal_documents where source_id=${s.saleId}`;
  expect(doc).toMatchObject({
    document_number: s.receiptNumber,
    source_type: "van_sale",
  });
  const [line] =
    await h.db`select quantity_base::int as q from van_sale_lines where sale_id=${s.saleId}`;
  expect(line.q).toBe(SOLD);
  const [pay] =
    await h.db`select method,amount_centavos::text as amount from van_payments where sale_id=${s.saleId}`;
  expect(pay).toEqual({ method: "cash", amount: CASH });
  expect(await trucks()).toBe(LOADED - SOLD);
  const [savedSale] =
    await h.db`select captured_request,receipt from van_sales where id=${s.saleId}`;
  expect(savedSale.captured_request.deviceTime).toBe(sale.clientTime);
  expect(savedSale.receipt.soldAt).toBe(sale.clientTime);
  expect(Date.now() - savedSale.captured_request.deviceTime).toBeGreaterThan(
    30 * 86_400_000,
  );
});

test("the seller counts cash and stock, scans the unsold stock for unload and completes the trip locally", async () => {
  await tripOp("returnable.record", {
    observationId: crypto.randomUUID(),
    action: "count",
    typeCode: "crate",
    quantity: "0",
  });
  await tripOp("cash.reconcile", {
    reconciliationId: crypto.randomUUID(),
    currency: "PHP",
    expectedMinor: CASH,
    declaredMinor: CASH,
    counts: [{ denominationMinor: String(PRICE), count: String(SOLD) }],
    approval: { method: "none" },
  });
  const countId = crypto.randomUUID();
  const expected = await expectedStock(h.db, s.tripId);
  const lines = expected.map((e) => ({
    productId: e.productId,
    status: e.status,
    expectedBase: String(e.expectedBase),
    countedBase: String(e.expectedBase),
    reasonCode: "",
  }));
  expect(lines.find((l) => l.status === "available")?.expectedBase).toBe(
    String(RETURNED),
  );
  // Every stock status on the truck is scanned (the damaged bucket is empty here).
  s.unload = expected.map((e) => ({
    productId: e.productId,
    status: e.status,
    quantityBase: String(e.expectedBase),
    partition: e.status === "damaged" ? "customer_return" : "unsold",
    uomCode: "PC",
  }));
  await tripOp("stock.reconcile", {
    reconciliationId: countId,
    lines,
    lotLines: [],
    countCode: stockCountCode(s.tripId, countId, lines),
    varianceLines: 0,
    shortBase: "0",
    overBase: "0",
    approval: { method: "none" },
  });
  await tripOp("temperature.record", reading("interval"));
  const unload = await tripOp("unload.record", {
    observationId: crypto.randomUUID(),
    lines: s.unload,
    empties: [{ typeCode: "crate", quantity: "0" }],
  });
  s.unloadId = unload.payload.observationId;
  await tripOp("trip.close", {
    closeId: crypto.randomUUID(),
    endOdometerKm: 1020,
    exceptionsReviewed: true,
    operations: accepted.map((o) => ({
      clientRequestId: o.clientOpId,
      kind: o.opType,
    })),
  });
  const [trip] = await h.db`select status from van_trips where id=${s.tripId}`;
  expect(trip.status).toBe("closing");
  // This separate Van settlement device preserves the checker/warehouse journey.
  expect(await trucks()).toBe(RETURNED);
  expect(await depotQty()).toBe(0);
});

test("the office receives the Van settlement unload, takes cash and signs off without an external acknowledgement", async () => {
  const received = await van("finance", "observations/decide", {
    tripId: s.tripId,
    observationId: s.unloadId,
    decision: "received",
    lines: s.unload.map((/** @type {any} */ l) => ({
      productId: l.productId,
      status: l.status,
      receivedBase: l.quantityBase,
    })),
    empties: [{ typeCode: "crate", quantity: "0" }],
    note: "SAMPLE warehouse physical receipt",
  });
  expect(received.status, JSON.stringify(received.body)).toBe(200);
  expect(await trucks()).toBe(0);
  expect(await depotQty()).toBe(RETURNED);
  const remit = await van("finance", "cash/remit", {
    tripId: s.tripId,
    amountMinor: CASH,
    reference: "SAMPLE-HANDIN",
  });
  expect(remit.status, JSON.stringify(remit.body)).toBe(200);
  const [settlement] =
    await h.db`select id,content_hash from van_settlements where trip_id=${s.tripId}`;
  s.settlementId = settlement.id;
  const decided = await van("finance", "settlements/decide", {
    tripId: s.tripId,
    settlementId: settlement.id,
    contentHash: settlement.content_hash,
    decision: "approved",
    note: "SAMPLE supervisor sign-off",
  });
  expect(decided.status, JSON.stringify(decided.body)).toBe(200);
  const [trip] = await h.db`select status from van_trips where id=${s.tripId}`;
  expect(trip.status).toBe("closed");
  expect(await h.db`select id from van_sap_requests`).toHaveLength(0);
  const events =
    await h.db`select kind,delta_base::int as delta from van_stock_events where trip_id=${s.tripId} and kind in ('load','unload') order by kind,delta_base`;
  expect(events).toEqual([
    { kind: "load", delta: LOADED },
    { kind: "unload", delta: -RETURNED },
  ]);
});

test(
  "the salesman signs the weekly count on the phone; the audit basis comes from the real sale and unload",
  async () => {
    if (deviceProofDir) {
      await inviteDevice("seller", s.weekId, PASSWORD);
      await waitForDevice(
        async () =>
          (
            await h.db`select 1 from truck_weeks where id=${s.weekId} and salesman_signature is not null`
          ).length === 1,
      );
    } else {
      const counted = await phoneOp("seller", "truckweek.capture", {
        weekId: s.weekId,
        signature: SIGN,
        lines: [{ productId: s.product, countedBase: RETURNED + 1 }],
      });
      expect(counted.result.status, JSON.stringify(counted.result)).toBe(
        "applied",
      );
    }
    const a = await audit();
    expect(a.status).toBe("Awaiting checker");
    expect(a.basis.lines[0]).toMatchObject({
      loadedBase: LOADED,
      soldBase: SOLD,
      returnedBase: RETURNED,
      salesmanBase: deviceProofDir ? RETURNED : RETURNED + 1,
    });
    expect(a.basis.cashMinor).toBe(CASH);
    expect(a.basis.trips).toEqual([{ id: s.tripId, status: "closed" }]);
    s.basisHash = a.basisHash;
  },
  deviceProofTimeout,
);

test(
  "the checker's signed phone pulls the week and pushes a signed count; a stale or unexplained count is refused",
  async () => {
    const checker = people.checker.phone;
    const pull = await signedPost(h, checker, "/api/sync/pull", {
      version: 2,
      app: "field-android",
      deviceId: checker.deviceId,
      since: null,
      pageCursor: null,
      scopes: [
        {
          scopeId: unit,
          projection: "field.truckweek",
          params: { serviceDate: today() },
        },
      ],
      limit: 128,
    });
    expect(pull.res.status, JSON.stringify(pull.body)).toBe(200);
    expect(pull.body.bundles[0].data.canCheck).toBe(true);
    expect(pull.body.bundles[0].data.checks[0].weekId).toBe(s.weekId);
    const payload = {
      weekId: s.weekId,
      basisHash: s.basisHash,
      signature: SIGN,
      lines: [
        {
          productId: s.product,
          unsoldBase: 25,
          damagedBase: 3,
          expiredBase: 2,
          customerReturnsBase: 4,
          empties: 6,
          remainingBase: 0,
          reason: "SAMPLE salesman counted one extra",
        },
      ],
    };
    const push = (/** @type {any} */ p, /** @type {any} */ op = undefined) =>
      signedPost(h, checker, "/api/sync/push", {
        version: 2,
        app: "field-android",
        deviceId: checker.deviceId,
        scopeId: unit,
        operations: [
          op ?? {
            clientOpId: crypto.randomUUID(),
            opType: "truckweek.check",
            clientTime: clock(),
            dependsOn: [],
            payload: p,
          },
        ],
      });
    expect(
      (await push({ ...payload, basisHash: "stale" })).body.results[0].status,
    ).toBe("rejected");
    expect(
      (
        await push({
          ...payload,
          lines: [{ ...payload.lines[0], remainingBase: 1, reason: "" }],
        })
      ).body.results[0].status,
    ).toBe("rejected");
    const op = {
      clientOpId: crypto.randomUUID(),
      opType: "truckweek.check",
      clientTime: clock(),
      dependsOn: [],
      payload,
    };
    if (deviceProofDir) {
      await inviteDevice("checker", s.weekId, PASSWORD);
      await waitForDevice(
        async () =>
          (
            await h.db`select 1 from truck_week_checks where week_id=${s.weekId}`
          ).length === 1,
      );
    } else {
      expect((await push(null, op)).body.results[0].status).toBe("applied");
      expect((await push(null, op)).body.results[0].status).toBe("duplicate");
    }
    const checked = await audit();
    expect(checked.status).toBe("Count checked");
    expect(checked.facts.lines[0]).toMatchObject({
      loadedBase: LOADED,
      soldBase: SOLD,
      salesmanBase: deviceProofDir ? RETURNED : RETURNED + 1,
      checkerBase: RETURNED,
      varianceBase: 0,
      remainingBase: 0,
      customerReturnsBase: 4,
      empties: 6,
    });
    s.checkId = checked.check.id;
    // The week is open for sign-off in the settlements queue; nothing is locked yet.
    expect(
      (
        await weeklySettlements(
          { db: h.db, actor: people.manager },
          people.manager,
        )
      )[0],
    ).toMatchObject({
      ref: s.weekId,
      openOnly: true,
      kind: "weekly_settlement",
    });
  },
  deviceProofTimeout,
);

test("the salesman remits the cash from the phone with a receipt photo; Finance confirms it", async () => {
  s.remittanceId = crypto.randomUUID();
  const { result } = await phoneOp("seller", "remittance.submit", {
    remittanceId: s.remittanceId,
    amountMinor: Number(CASH),
    channel: "palawan",
    referenceNumber: "SAMPLE-PALAWAN-REF",
    remittedAt: clock(),
    note: "SAMPLE week cash",
    photo: receiptPhoto(),
  });
  expect(result.status, JSON.stringify(result)).toBe("applied");
  const [row] =
    await h.db`select status,photo_file_id,amount_minor::text as amount from field_cash_remittances where id=${s.remittanceId}`;
  expect(row).toMatchObject({ status: "submitted", amount: CASH });
  const [file] =
    await h.db`select purpose,status from files where id=${row.photo_file_id}`;
  expect(file).toEqual({ purpose: "remittance-receipt", status: "stored" });
  const confirmed = await http(
    "finance",
    "",
    `remittances/${s.remittanceId}/confirm`,
    {},
  );
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
  expect(confirmed.body.status).toBe("confirmed");
});

test("only another approver locks the week, with the confirmed remittance; the report is signed, immutable and printable", async () => {
  const lock = {
    weekId: s.weekId,
    checkId: s.checkId,
    signature: SIGN,
    remittanceIds: [],
  };
  // The checker cannot approve; cash must match the confirmed remittance.
  expect((await week("checker", "lock", lock)).status).toBe(403);
  expect((await week("manager", "lock", lock)).status).toBe(400);
  const key = crypto.randomUUID();
  const final = { ...lock, remittanceIds: [s.remittanceId] };
  const locked = await week("manager", "lock", final, key);
  expect(locked.status, JSON.stringify(locked.body)).toBe(200);
  expect((await week("manager", "lock", final, key)).body).toEqual(locked.body);
  const report = await audit();
  expect(report.locked).toBe(true);
  expect(report.status).toBe("Approved");
  expect(report.contentHash).toBe(locked.body.contentHash);
  expect(report.facts.lines[0]).toMatchObject({
    loadedBase: LOADED,
    soldBase: SOLD,
    returnedBase: RETURNED,
    varianceBase: 0,
  });
  expect(report.facts.remittances[0]).toMatchObject({
    channel: "palawan",
    reference_number: "SAMPLE-PALAWAN-REF",
    amount_minor: CASH,
  });
  expect(
    await weeklySettlements(
      { db: h.db, actor: people.manager },
      people.manager,
    ),
  ).toHaveLength(0);
  for (const sql of [
    (/** @type {any} */ t) =>
      t`update truck_week_locks set facts=${{}} where week_id=${s.weekId}`,
    (/** @type {any} */ t) =>
      t`update truck_week_lines set served_base=999 where week_id=${s.weekId}`,
    (/** @type {any} */ t) =>
      t`update truck_weeks set status='open' where id=${s.weekId}`,
    (/** @type {any} */ t) =>
      t`delete from truck_week_trips where week_id=${s.weekId}`,
  ])
    await expect(tx(h.db, async (t) => void (await sql(t)))).rejects.toThrow();
  const amended = await week("manager", "amend", {
    weekId: s.weekId,
    note: "SAMPLE correction: receipt reference checked",
  });
  expect(amended.status, JSON.stringify(amended.body)).toBe(200);
  const after = await audit();
  expect(after.facts).toEqual(report.facts);
  expect(after.contentHash).toBe(report.contentHash);
  expect(after.amendments).toHaveLength(1);
  const print = await week("manager", `audit?id=${s.weekId}&format=print`);
  expect(print.status).toBe(200);
  expect(print.body).toContain("Drawn signature");
  expect(print.body).toContain("Warehouse manager");
  if (process.env.SP_AUDIT_PROOF_DIR) {
    await Bun.write(
      process.env.SP_AUDIT_PROOF_DIR + "/journey-variance.html",
      print.body,
    );
    await Bun.write(
      process.env.SP_AUDIT_PROOF_DIR + "/journey-audit.json",
      JSON.stringify(after, null, 2),
    );
  }
});

test("office approval ends the flow without an external acknowledgement; signed report facts and stock stay unchanged", async () => {
  const before = await audit();
  expect(before.status).toBe("Approved");
  expect(await h.db`select id from van_sap_requests`).toHaveLength(0);
  const after = await audit();
  expect(after.status).toBe("Approved");
  expect(after.facts).toEqual(before.facts);
  expect(after.contentHash).toBe(before.contentHash);
  const audits =
    await h.db`select action from audit_logs where entity_id=${s.weekId}`;
  for (const action of [
    "truckweek.saved",
    "truckweek.counted",
    "truckweek.checked",
    "truckweek.locked",
    "truckweek.amended",
  ])
    expect(audits.map((/** @type {any} */ r) => r.action)).toContain(action);
  // Every stock movement came from a product writer (no direct balance writes), once each.
  /** @type {any} */ const movements =
    await h.db`select movement_type,source_type,count(*)::int as n from inventory_movements group by 1,2 order by 1`;
  expect(Array.from(movements)).toEqual([
    { movement_type: "opening_balance", source_type: "sample", n: 1 },
    { movement_type: "pos_sale", source_type: "van_sale", n: 1 },
    { movement_type: "van_load", source_type: "truck_week_loading", n: 1 },
    { movement_type: "van_unload", source_type: "van_unload_receipt", n: 1 },
  ]);
  // Stock stayed physically consistent end to end: all of it is back in the depot or sold, none on the truck.
  expect(await trucks()).toBe(0);
  expect(await depotQty()).toBe(RETURNED);
});

test("loading, independent signed count, weekly lock, remittance link and amendment each enter the shared safe audit index", async () => {
  const expected = [
    ["truck_week_loading", s.weekId, people.approver.subject],
    [
      "truck_week_loaded_lines",
      `${s.weekId}:${s.product}`,
      people.approver.subject,
    ],
    ["truck_week_checks", s.checkId, people.checker.subject],
    ["truck_week_locks", s.weekId, people.manager.subject],
    ["truck_week_remittances", s.remittanceId, people.manager.subject],
  ];
  const [amendment] =
    await h.db`select id from truck_week_amendments where week_id=${s.weekId}`;
  expected.push([
    "truck_week_amendments",
    amendment.id,
    people.manager.subject,
  ]);
  for (const [table, id, author] of expected) {
    const rows =
      await h.db`select * from audit_logs where entity_type=${table} and entity_id=${id} and action='data.insert'`;
    expect(rows, table).toHaveLength(1);
    expect(rows[0].subject, table).toBe(author);
    const facts = JSON.parse(rows[0].details);
    expect(facts.after.week_id, table).toBe(s.weekId);
    expect(facts.after).not.toHaveProperty("signature");
    expect(facts.after).not.toHaveProperty("facts");
    expect(facts.after).not.toHaveProperty("note");
    const [source] =
      await h.db`select * from fiscal_audit_events where id=${facts.fiscalAuditId}`;
    expect(source.table_name).toBe(table);
    expect(source.row_id).toBe(id);
    expect(+new Date(source.created_at)).toBe(+new Date(rows[0].created_at));
  }
  const lines =
    await h.db`select details,subject from audit_logs where entity_type='truck_week_loaded_lines' and entity_id=${s.weekId + ":" + s.product} and action='data.update'`;
  const loaded = lines
    .map((/** @type {any} */ r) => ({
      ...JSON.parse(r.details),
      subject: r.subject,
    }))
    .find((/** @type {any} */ r) => r.after.loaded_base === LOADED);
  expect(loaded).toBeDefined();
  expect(loaded.subject).toBe(people.manager.subject);
  expect(loaded.before.loaded_base).toBeNull();
  expect(loaded.after.movement_id).toBeTruthy();
});
