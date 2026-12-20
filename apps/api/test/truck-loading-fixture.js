import { createUser } from "./harness.js";
import { sha256Hex } from "../src/core/util.js";
import { mondayOf, manilaDay } from "../src/domains/truckweek/index.js";
import { postMovement } from "../src/domains/inventory/posting.js";
import { tx } from "@sunpride/db/client";

/** Minimal invented stock-loading company. No coverage plans. @param {any} h @param {string} [serviceDay] */
export async function loadingFixture(h, serviceDay = manilaDay(Date.now())) {
  const db = h.db;
  const unit = crypto.randomUUID();
  await db`insert into org_units(id,organization_id,code,name,type_code,status,effective_from) values(${unit},'sunpride','SUNPRIDE','SAMPLE loading depot','national','active','2020-01-01')`;
  const password = "sample-only-loading-password";
  const people = /** @type {Record<string, any>} */ ({});
  for (const [name, role] of [
    ["checker", "admin"],
    ["approver", "manager"],
    ["seller", "sales"],
  ]) {
    const email = `sample-${name}-${unit}@example.test`;
    const uid = await createUser(h, email, password);
    const [p] =
      await db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id,selling) values(${uid},${uid},${"SAMPLE " + name},${email},${role},'active',${unit},${role === "sales"}) returning id`;
    await db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${p.id},${unit},${role},'2020-01-01','SAMPLE','SAMPLE')`;
    const token = `sps_sample_loading_${crypto.randomUUID()}`;
    await db`insert into sessions(user_id,token_hash,app,expires_at) values(${uid},${sha256Hex(token)},'web',now()+interval '1 day')`;
    people[name] = {
      id: p.id,
      uid,
      email,
      cookie: `sp_session=${token}`,
      actor: {
        profileId: p.id,
        userId: uid,
        role,
        orgUnitId: unit,
        name: "SAMPLE " + name,
      },
    };
  }
  const depot = crypto.randomUUID(),
    van = crypto.randomUUID(),
    vehicle = crypto.randomUUID(),
    trip = crypto.randomUUID();
  for (const [id, type, code, name] of [
    [depot, "warehouse", "SAMPLE-DEPOT", "SAMPLE depot"],
    [van, "truck", "SAMPLE-VAN", "SAMPLE van"],
  ])
    await db`insert into inventory_locations(id,organization_id,org_unit_id,site_code,code,name,type,active,allows_picking,allows_receiving,allows_sale,allows_production) values(${id},'sunpride',${unit},'SMP',${code},${name},${type},true,true,true,true,false)`;
  await db`insert into vehicles(id,organization_id,org_unit_id,vehicle_code,plate_number,truck_location_id,home_location_id,status,created_by) values(${vehicle},'sunpride',${unit},'SAMPLE loading van','SAMPLE',${van},${depot},'active','SAMPLE')`;
  const day = serviceDay,
    start = mondayOf(day);
  await db`insert into van_trips(id,organization_id,org_unit_id,trip_number,vehicle_id,truck_location_id,source_location_id,service_date,salesperson_profile_id,salesperson_subject,status,created_by) values(${trip},'sunpride',${unit},'SAMPLE loading trip',${vehicle},${van},${depot},${day},${people.seller.id},${people.seller.uid},'planned','SAMPLE')`;
  const products = /** @type {string[]} */ ([]);
  const [uom] =
    await db`insert into units_of_measure(organization_id,code,name,dimension,decimal_places,active) values('sunpride','PC','Piece','count',0,true) on conflict(organization_id,code) do update set name=excluded.name returning id`;
  for (const code of ["SAMPLE-A", "SAMPLE-B"]) {
    const [p] =
      await db`insert into products(organization_id,code,name,category,uom,unit_price,active,base_uom_id,quantity_scale,tracking_mode) values('sunpride',${code},${code === "SAMPLE-A" ? "SAMPLE corned beef" : "SAMPLE meat loaf"},'Sample','PC',0,true,${uom.id},1,'none') returning id`;
    products.push(p.id);
  }
  await tx(db, (t) =>
    postMovement(t, {
      kind: "opening_balance",
      sourceType: "sample",
      sourceId: "SP-0375 sample",
      idempotencyKey: "SP-0375 opening",
      organizationId: "sunpride",
      actor: people.checker.actor,
      occurredAt: Date.now(),
      lines: products.map((productId) => ({
        productId,
        fromLocationId: null,
        toLocationId: depot,
        quantityBase: 20,
        uom: "PC",
      })),
    }),
  );
  /** @param {string} name @param {string} path @param {any} [body] @param {string} [key] */
  async function call(name, path, body, key = crypto.randomUUID()) {
    const r = await h.fetch(`/api/v1/truck-weeks${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        cookie: people[name].cookie,
        "content-type": "application/json",
        "idempotency-key": key,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await r.text();
    return {
      status: r.status,
      body: r.headers.get("content-type")?.includes("json")
        ? JSON.parse(text)
        : text,
    };
  }
  const request = {
    salespersonProfileId: people.seller.id,
    weekStart: start,
    vehicleId: vehicle,
    tripIds: [trip],
    lines: products.map((productId) => ({
      productId,
      requestedBase: 10,
      servedBase: 0,
    })),
  };
  const saved = await call("checker", "/save", request);
  if (saved.status !== 200)
    throw new Error(`Sample request: ${JSON.stringify(saved)}`);
  return {
    people,
    password,
    unit,
    depot,
    van,
    vehicle,
    trip,
    products,
    day,
    start,
    id: saved.body.id,
    request,
    call,
  };
}
