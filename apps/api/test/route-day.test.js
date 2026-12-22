import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  startHarness,
  profileStore,
  boundDevice,
  signedPost,
} from "./harness.js";
import { install } from "../src/domains/van/index.js";
import { install as callflow } from "../src/domains/callflow/index.js";
import {
  configuration,
  PROFILE_ROUTE,
} from "../src/domains/callflow/engine.js";
import { today } from "../src/domains/van/model.js";
import { collectEarlierInvoice } from "./route-day-collections-proof.js";
import { cancelRouteInvoice } from "./route-day-void-proof.js";
import { stockCountCode } from "../src/domains/van/approvals.js";
const accepted = /** @type {string[]} */ ([]);
const manifest = /** @type {{clientRequestId:string,kind:string}[]} */ ([]);

/** @type {any} */ let h;
/** @type {any} */ let seller;
let week = "",
  vehicle = "",
  truck = "",
  depot = "",
  product = "",
  unit = "";
beforeAll(async () => {
  h = await startHarness({ installers: [install, callflow] });
  const profiles = profileStore(h);
  unit = crypto.randomUUID();
  truck = crypto.randomUUID();
  depot = crypto.randomUUID();
  product = crypto.randomUUID();
  vehicle = crypto.randomUUID();
  week = crypto.randomUUID();
  await h.db`insert into org_units(id,organization_id,code,name,type_code,status,effective_from)
    values(${unit},'sunpride','SP380','Sample route sales','national','active',now()-interval '1 day')`;
  seller = await boundDevice(h, profiles, {
    app: "field-android",
    orgUnitId: unit,
  });
  const p = seller.profile;
  await h.db`insert into profiles(id,user_id,auth_subject,name,email,role,status,org_unit_id,selling,app_mode,app_modes)
    values(${p.id},${seller.userId},${seller.userId},'Sample route salesman',${seller.email},'sales','active',${unit},true,'selling',array['selling'])`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason)
    values(${p.id},${unit},'sales',now()-interval '1 day','fixture','Sample fixture')`;
  const uom = crypto.randomUUID();
  await h.db`insert into units_of_measure(id,organization_id,code,name,dimension,decimal_places,active) values(${uom},'sunpride','PC','Piece','count',0,true)`;
  await h.db`insert into products(id,organization_id,code,name,category,uom,unit_price,active,base_uom_id,quantity_scale)
    values(${product},'sunpride','SAMPLE380','Sample product','Sample','PC',0,true,${uom},1)`;
  for (const [id, code, type] of [
    [depot, "SAMPLE380-DEPOT", "warehouse"],
    [truck, "SAMPLE380-VAN", "truck"],
  ])
    await h.db`insert into inventory_locations(id,organization_id,org_unit_id,site_code,code,name,type,active,allows_picking,allows_receiving,allows_sale,allows_production)
      values(${id},'sunpride',${unit},'SAMPLE380',${code},${code},${type},true,true,true,true,false)`;
  await h.db`insert into vehicles(id,organization_id,org_unit_id,vehicle_code,plate_number,truck_location_id,home_location_id,status,created_by)
    values(${vehicle},'sunpride',${unit},'SAMPLE380','TEST-380',${truck},${depot},'active','fixture')`;
  await h.db`insert into inventory_balances(product_code,warehouse_code,on_hand,reserved,available,as_of,organization_id,product_id,location_id,physical_base,available_base,available_stock_base,damaged_base,weighted_average_cost_minor,inventory_value_minor)
    values('SAMPLE380','SAMPLE380-VAN',20,0,20,now(),'sunpride',${product},${truck},20,20,20,0,100,2000)`;
  const day = today(),
    d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  await h.db`insert into truck_weeks(id,week_start,salesperson_profile_id,org_unit_id,status,created_by,updated_by,request_facts)
    values(${week},${d.toISOString().slice(0, 10)},${p.id},${unit},'open',${p.id},${p.id},${{ vehicleId: vehicle, truckLocationId: truck, depotId: depot, trips: [] }})`;
  await h.db`insert into truck_week_lines(week_id,product_id,requested_base,served_base) values(${week},${product},20,20)`;
}, 30000);
afterAll(async () => {
  await h?.close();
});
async function open() {
  const res = await h.fetch("/api/v1/van/day/open", {
    method: "POST",
    headers: {
      authorization: `Bearer ${seller.access}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ deviceId: seller.deviceId }),
  });
  return { status: res.status, body: await res.json() };
}

test("SP-0380 phone opens loaded stock without any coverage plan or trip; repeat does not reload", async () => {
  const [a, b] = await Promise.all([open(), open()]);
  expect(a.status).toBe(200);
  expect(b.status).toBe(200);
  expect(a.body.tripId).toBe(b.body.tripId);
  const [trip] = await h.db`select * from van_trips where id=${a.body.tripId}`;
  expect(trip.status).toBe("loaded");
  expect(trip.route_id).toBeNull();
  expect((await h.db`select id from coverage_plans`).length).toBe(0);
  expect((await h.db`select id from inventory_movements`).length).toBe(0);
  expect(
    (
      await h.db`select physical_base from inventory_balances where location_id=${truck}`
    )[0].physical_base,
  ).toBe("20");
  expect(
    (
      await h.db`select sum(delta_base)::int as n from van_stock_events where trip_id=${trip.id}`
    )[0].n,
  ).toBe(20);
  expect(
    (await h.db`select trip_id from truck_week_trips where week_id=${week}`)
      .length,
  ).toBe(1);
});

test("SP-0380 seller confirms checker-loaded stock without posting it twice", async () => {
  const tripId = (await open()).body.tripId;
  const at = Date.now(),
    key = crypto.randomUUID();
  const r = await signedPost(h, seller, "/api/sync/push", {
    version: 2,
    app: "field-android",
    deviceId: seller.deviceId,
    scopeId: unit,
    operations: [
      {
        clientOpId: key,
        opType: "route.stock.confirm",
        clientTime: at,
        dependsOn: [],
        payload: {
          tripId,
          deviceTime: at,
          lines: [{ productId: product, actualBase: "20" }],
        },
      },
    ],
  });
  expect(r.body.results[0]).toMatchObject({ status: "applied" });
  expect((await h.db`select id from inventory_movements`).length).toBe(0);
  expect(
    (
      await h.db`select facts from route_day_confirmations where trip_id=${tripId} and kind='stock_in'`
    )[0].facts.lines[0].actualBase,
  ).toBe("20");
  accepted.push(key);
  manifest.push({ clientRequestId: key, kind: "route.stock.confirm" });
});

test("SP-0380 starts with a recorded skip reason and no load document or readings", async () => {
  const opened = await open();
  expect(opened.status).toBe(200);
  const at = Date.now(),
    key = crypto.randomUUID();
  const response = await signedPost(h, seller, "/api/sync/push", {
    version: 2,
    app: "field-android",
    deviceId: seller.deviceId,
    scopeId: unit,
    operations: [
      {
        clientOpId: key,
        opType: "trip.start",
        clientTime: at,
        dependsOn: [],
        payload: {
          tripId: opened.body.tripId,
          vehicleConfirmed: true,
          routeConfirmed: true,
          openingFloatCentavos: 0,
          stockIn: [{productId:product,confirmedBase:19}],
          note: "Checks skipped: No meter",
          deviceTime: at,
        },
      },
    ],
  });
  expect(response.res.status).toBe(200);
  const body = response.body;
  expect(body.results[0].status).toBe("applied");
  accepted.push(key);
  manifest.push({ clientRequestId: key, kind: "trip.start" });
  const [trip] =
    await h.db`select * from van_trips where id=${opened.body.tripId}`;
  expect(trip.status).toBe("active");
  expect(trip.started_device_id).toBe(seller.deviceId);
  expect(trip.start_odometer_km).toBeNull();
  expect(trip.start_note).toBe("Checks skipped: No meter");
  const [stockIn]=await h.db`select * from van_stock_in_lines where trip_id=${trip.id}`;
  expect(stockIn.confirmed_base).toBe("19");
  expect(stockIn.expected_base).toBe("20");
  expect(stockIn.confirmed_by).toBe(seller.profile.id);
  // The independent confirmation must not silently overwrite the office's posted load.
  expect((await h.db`select physical_base from inventory_balances where location_id=${truck}`)[0].physical_base).toBe("20");
});

test("SP-0380 selling withdrawal cannot open or reuse the day", async () => {
  await h.db`update profiles set selling=false where id=${seller.profile.id}`;
  expect((await open()).status).toBe(422);
  await h.db`update profiles set selling=true where id=${seller.profile.id}`;
});

test("SP-0380 a fresh salesman starts and finishes a no-sale visit without office configuration or a pin", async () => {
  const tripId = (await open()).body.tripId;
  const outletId = crypto.randomUUID();
  await h.db`insert into outlets(organization_id,id,code,name,status,custodian_org_unit_id,created_by)
    values('sunpride',${outletId},'SAMPLE380-STORE','Sample store','active',${unit},'fixture')`;
  const [customer] =
    await h.db`insert into customers(code,name,channel,territory,credit_limit,active)
    values('SAMPLE380-ACCOUNT','Sample account','GT','Sample',0,true) returning id`;
  await h.db`insert into outlet_customer_links(outlet_id,customer_id,source,effective_from,actor_subject,reason)
    values(${outletId},${customer.id},'fixture',now()-interval '1 day','fixture','Sample fixture')`;
  const pulled = await signedPost(h, seller, "/api/sync/pull", {
    version: 2,
    app: "field-android",
    deviceId: seller.deviceId,
    since: null,
    pageCursor: null,
    limit: 100,
    scopes: [
      {
        scopeId: unit,
        projection: "van.bundle",
        params: { serviceDate: today(), routeSales: true },
      },
    ],
  });
  expect(pulled.res.status).toBe(200);
  const store = pulled.body.bundles[0].data.customers.find(
    (/** @type {any} */ c) => c.outletId === outletId,
  );
  expect(store.callFlow.definition.channelProfile).toBe(PROFILE_ROUTE);
  const [outlet] = await h.db`select * from outlets where id=${outletId}`;
  const config = await configuration(h.db, PROFILE_ROUTE, outlet, Date.now());
  expect(config.pin).toBeNull();
  expect(config.policy.minDwellMs).toBe(0);
  expect(config.reasons.map((/** @type {any} */ r) => r.label)).toEqual([
    "Store closed",
    "No cash",
    "No order",
  ]);
  const callId = crypto.randomUUID();
  const actions = /** @type {[string, any][]} */ ([
    ["call.start", { flowDefinitionId: config.definition.id }],
    ["call.close", { zeroSaleReason: "closed" }],
  ]);
  for (const [kind, facts] of actions) {
    const key = crypto.randomUUID(),
      at = Date.now();
    const r = await signedPost(h, seller, "/api/sync/push", {
      version: 2,
      app: "field-android",
      deviceId: seller.deviceId,
      scopeId: unit,
      operations: [
        {
          clientOpId: key,
          opType: kind,
          clientTime: at,
          dependsOn: [...accepted],
          payload: {
            tripId,
            outletId,
            clientCallId: callId,
            routeSales: 1,
            deviceTime: at,
            ...facts,
          },
        },
      ],
    });
    expect(r.res.status).toBe(200);
    expect(r.body.results[0]).toMatchObject({ status: "applied" });
    accepted.push(key);
    manifest.push({ clientRequestId: key, kind });
  }
  expect(
    (
      await h.db`select state,zero_sale_reason from call_executions where client_call_id=${callId}`
    )[0],
  ).toMatchObject({
    state: "closed",
    zero_sale_reason: { code: "closed", label: "Store closed" },
  });
  expect((await h.db`select id from coverage_plans`).length).toBe(0);
});

test("SP-0380 new store capture has a stable phone identity, needs no approval, and survives another download", async () => {
  const tripId = (await open()).body.tripId,
    alias = crypto.randomUUID();
  async function send(/** @type {string} */ kind, /** @type {any} */ facts) {
    const key = crypto.randomUUID(),
      at = Date.now();
    const operation = {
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
      operations: [operation],
    });
    expect(r.res.status).toBe(200);
    expect(r.body.results[0]).toMatchObject({ status: "applied" });
    accepted.push(key);
    manifest.push({ clientRequestId: key, kind });
    return r.body.results[0];
  }
  const ack = await send("route.store.capture", {
    outletId: alias,
    name: "Sample new store",
    address: "",
    contactName: "",
  });
  const [capture] =
    await h.db`select * from route_store_captures where client_outlet_id=${alias}`;
  expect(capture.outlet_id).toBe(ack.ack.entityId);
  const [store] =
    await h.db`select status,enrolment_status from outlets where id=${capture.outlet_id}`;
  expect(store).toMatchObject({
    status: "active",
    enrolment_status: "provisional",
  });
  const call = crypto.randomUUID();
  const [outlet] =
    await h.db`select * from outlets where id=${capture.outlet_id}`;
  const config = await configuration(h.db, PROFILE_ROUTE, outlet, Date.now());
  await send("call.start", {
    outletId: alias,
    routeSales: 1,
    clientCallId: call,
    flowDefinitionId: config.definition.id,
  });
  await send("call.close", {
    outletId: alias,
    routeSales: 1,
    clientCallId: call,
    zeroSaleReason: "no_order",
  });
  const r = await signedPost(h, seller, "/api/sync/pull", {
    version: 2,
    app: "field-android",
    deviceId: seller.deviceId,
    since: null,
    pageCursor: null,
    limit: 100,
    scopes: [
      {
        scopeId: unit,
        projection: "van.bundle",
        params: { serviceDate: today(), routeSales: true, routeStores: true },
      },
    ],
  });
  expect(r.res.status).toBe(200);
  const data = r.body.bundles[0].data;
  expect(
    data.customers.filter(
      (/** @type {any} */ c) => c.name === "Sample new store",
    ),
  ).toHaveLength(1);
  expect(
    data.customers.find((/** @type {any} */ c) => c.name === "Sample new store")
      .outletId,
  ).toBe(alias);
  expect(data.policy.routeStore.callFlow.definition.channelProfile).toBe(
    PROFILE_ROUTE,
  );
});

test("SP-0380 a collection-only visit settles an earlier bill with no printer, channel or SAP wait", async () => {
  await collectEarlierInvoice(
    h,
    seller,
    unit,
    (await open()).body.tripId,
    accepted,
    manifest,
  );
});

test("SP-0380 route cancellation restores stock and cash without an office code, once", async () => {
  await cancelRouteInvoice(
    h,
    seller,
    unit,
    (await open()).body.tripId,
    product,
    accepted,
    manifest,
  );
});

test("SP-0380 counts and unloads through the inventory authority without an office cash receipt", async () => {
  const opened = await open();
  expect(opened.status).toBe(200);
  const tripId = opened.body.tripId;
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
    expect(r.res.status).toBe(200);
    expect(r.body.results[0]).toMatchObject({ status: "applied" });
    accepted.push(key);
    manifest.push({ clientRequestId: key, kind });
    return op;
  }
  await apply("cash.reconcile", {
    currency: "PHP",
    reconciliationId: crypto.randomUUID(),
    expectedMinor: "0",
    declaredMinor: "0",
    varianceMinor: "0",
    counts: [],
  });
  const id = crypto.randomUUID();
  const lines = [
    {
      productId: product,
      status: "available",
      expectedBase: "20",
      countedBase: "20",
      reasonCode: null,
    },
    {
      productId: product,
      status: "damaged",
      expectedBase: "0",
      countedBase: "0",
      reasonCode: null,
    },
  ];
  await apply("stock.reconcile", {
    reconciliationId: id,
    countCode: stockCountCode(tripId, id, lines),
    lines,
    varianceLines: 0,
    shortBase: "0",
    overBase: "0",
  });
  const closed = await apply("trip.close", {
    closeId: crypto.randomUUID(),
    operations: [...manifest],
    exceptionsReviewed: false,
  });
  expect(
    (await h.db`select status from van_trips where id=${tripId}`)[0].status,
  ).toBe("closed");
  expect(
    (await h.db`select id from van_cash_remittances where trip_id=${tripId}`)
      .length,
  ).toBe(0);
  expect(
    (
      await h.db`select physical_base from inventory_balances where location_id=${truck}`
    )[0].physical_base,
  ).toBe("0");
  expect(
    (
      await h.db`select physical_base from inventory_balances where location_id=${depot}`
    )[0].physical_base,
  ).toBe("20");
  expect(
    (
      await h.db`select id from inventory_movements where source_document_id=${tripId}`
    ).length,
  ).toBe(1);
  const replay = await signedPost(h, seller, "/api/sync/push", {
    version: 2,
    app: "field-android",
    deviceId: seller.deviceId,
    scopeId: unit,
    operations: [closed],
  });
  expect(replay.body.results[0].status).toBe("duplicate");
  expect(
    (
      await h.db`select physical_base from inventory_balances where location_id=${depot}`
    )[0].physical_base,
  ).toBe("20");
});

test("SP-0380 an older approved request feeds its adjusted quantity into an empty van without a checker or new movement", async () => {
  const nextWeek = crypto.randomUUID();
  await h.db`insert into truck_weeks(id,week_start,salesperson_profile_id,org_unit_id,status,created_by,updated_by,request_status,request_facts)
    select ${nextWeek},week_start-7,salesperson_profile_id,org_unit_id,'open',created_by,updated_by,'approved',request_facts from truck_weeks where id=${week}`;
  await h.db`insert into truck_week_lines(week_id,product_id,requested_base,approved_base,served_base) values(${nextWeek},${product},20,18,0)`;
  const before = await h.db`select id from inventory_movements`;
  const opened = await open();
  expect(opened.status).toBe(200);
  const [sheet] =
    await h.db`select * from route_day_stock_sheets where trip_id=${opened.body.tripId}`;
  expect(sheet.week_id).toBe(nextWeek);
  expect(sheet.lines[0]).toMatchObject({
    productId: product,
    expectedBase: "18",
    currentBase: "0",
  });
  expect(await h.db`select id from inventory_movements`).toHaveLength(
    before.length,
  );
});
