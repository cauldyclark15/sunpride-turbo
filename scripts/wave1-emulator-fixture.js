#!/usr/bin/env bun
/** SP-0377: private additive sample data and a real lane service for the opt-in Field emulator check.
 * Never points at production; never substitutes a practice backend, balance write or force-ack.
 */
import { mkdir, chmod } from "node:fs/promises";
import { resolve } from "node:path";
import { createDb, tx } from "../packages/db/src/client.js";
import { createApp } from "../apps/api/src/core/app.js";
import { postMovement } from "../apps/api/src/domains/inventory/posting.js";
import { seedFiscal } from "../packages/db/seed/fiscal.js";
import { ensureCallflowSamples } from "../packages/db/seed/callflow.js";
import { ingestMaster } from "../apps/api/src/domains/integration/replicas.js";
import { sampleMaster } from "../apps/sap-mock/src/sample.js";
import { today } from "../apps/api/src/domains/van/model.js";
import {
  proofEnvironment,
  requireHistoricalCaptureConfiguration,
} from "./wave1-acceptance.js";

const env = proofEnvironment(process.env);
const root = resolve(import.meta.dir, "..");
const output = resolve(process.argv[2] ?? "");
if (!process.argv[2] || output.startsWith(root + "/") || output === root)
  throw Error("Set a private evidence directory outside the repository");
await mkdir(output, { recursive: true, mode: 0o700 });
const db = createDb(env.DATABASE_URL, { max: 4 });
const password = crypto.randomUUID() + "-Sample!377";
const tag = crypto.randomUUID().slice(0, 8);
const unit = crypto.randomUUID(),
  base = crypto.randomUUID(),
  product = crypto.randomUUID();
const depot = crypto.randomUUID(),
  truck = crypto.randomUUID(),
  vehicle = crypto.randomUUID();
const route = crypto.randomUUID(),
  territory = crypto.randomUUID();
const app = createApp({
  db,
  dbUrl: env.DATABASE_URL,
  env: {
    ...env,
    SYNC_CURSOR_SECRET: crypto.randomUUID() + crypto.randomUUID(),
    VAN_APPROVAL_SECRET: crypto.randomUUID() + crypto.randomUUID(),
    FILES_DIR: resolve(output, "files"),
  },
});
/** @type {Record<string,any>} */ const people = {};
const origin = `http://127.0.0.1:${env.PORT}`;
const multiDate = env.SP_WAVE1_MULTI_DATE === "1";
const setupNow = Date.now();
const captureStartMs = setupNow - 10 * 86_400_000 - 600_000;
/** @param {string} who @param {string} path @param {any} [body] */
async function call(who, path, body) {
  const r = await fetch(origin + "/api/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      cookie: people[who].cookie,
      "content-type": "application/json",
      "idempotency-key": crypto.randomUUID(),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await r.json();
  if (!r.ok)
    throw Error(
      `${path}: ${r.status} ${data.error?.message ?? data.message ?? "refused"}`,
    );
  return data;
}
try {
  // Fail before adding SAMPLE rows or touching a phone. Moving the clock before
  // a published definition existed is an invalid fixture, not old-work proof.
  if (multiDate) {
    const [definitions, policies] = await Promise.all([
      db`select effective_from,effective_to from call_flow_definitions where channel_profile='route_sales' and effective_from<=${new Date(setupNow)} and (effective_to is null or effective_to>${new Date(setupNow)})`,
      db`select effective_from,effective_to from call_flow_policies where channel_profile='route_sales' and outlet_class='*' and effective_from<=${new Date(setupNow)} and (effective_to is null or effective_to>${new Date(setupNow)})`,
    ]);
    requireHistoricalCaptureConfiguration(
      definitions,
      policies,
      captureStartMs,
      setupNow,
    );
  }
  await tx(db, async (t) => {
    await t`select set_config('sunpride.actor','system:sp377-sample',true)`;
    await t`insert into org_units(organization_id,code,name,type_code,status,effective_from) values('sunpride','SUNPRIDE','SAMPLE company','national','active','2026-01-01') on conflict(organization_id,code) do nothing`;
    const [rootUnit] =
      await t`select id from org_units where organization_id='sunpride' and code='SUNPRIDE'`;
    // Only this runner's abandoned SAMPLE setup rows, never business-operation repair.
    await t`update org_units set parent_id=${rootUnit.id},type_code='territory' where code like 'SP377-%' and parent_id is null and id in (select row_id::uuid from sample_data_rows where table_name='org_units' and batch like 'sp377-%')`;
    await t`insert into org_units(id,organization_id,code,name,type_code,parent_id,status,effective_from) values(${unit},'sunpride',${"SP377-" + tag},'SAMPLE Wave 1 depot','territory',${rootUnit.id},'active','2026-01-01')`;
    for (const [name, role] of [
      ["office", "admin"],
      ["manager", "super_admin"],
      ["seller", "sales"],
    ]) {
      const email = `${name}-${tag}@sp377.example`;
      const [u] =
        await t`insert into users(email,password_hash) values(${email},${await Bun.password.hash(password)}) returning id`;
      const [p] =
        await t`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id,selling) values(${u.id},${u.id},${"SAMPLE " + name},${email},${role},'active',${unit},true) returning id`;
      await t`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${p.id},${unit},${role},'2026-01-01','system:sp377-sample','SAMPLE emulator proof')`;
      people[name] = { id: p.id, userId: u.id, email };
      await t`insert into sample_data_rows(batch,table_name,row_id,key) values(${"sp377-" + tag},'profiles',${p.id},${name})`;
    }
    await t`insert into units_of_measure(id,organization_id,code,name,dimension,decimal_places,active) values(${base},'sunpride',${"PC" + tag},'Sample piece','count',0,true)`;
    await t`insert into products(id,organization_id,code,name,category,uom,unit_price,active,base_uom_id,quantity_scale) values(${product},'sunpride',${"SP377-" + tag},'SAMPLE route pack','Sample',${"PC" + tag},0,true,${base},1)`;
    for (const [id, code, type] of [
      [depot, "DEPOT", "warehouse"],
      [truck, "VAN", "truck"],
    ])
      await t`insert into inventory_locations(id,organization_id,org_unit_id,site_code,code,name,type,active,allows_picking,allows_receiving,allows_sale,allows_production) values(${id},'sunpride',${unit},'SP377',${code + tag},${"SAMPLE " + code},${type},true,true,true,true,false)`;
    await t`insert into vehicles(id,organization_id,org_unit_id,vehicle_code,plate_number,truck_location_id,home_location_id,status,created_by) values(${vehicle},'sunpride',${unit},${"SP377-" + tag},'SAMPLE',${truck},${depot},'active',${people.office.userId})`;
    for (const [table, id] of [
      ["org_units", unit],
      ["vehicles", vehicle],
    ])
      await t`insert into sample_data_rows(batch,table_name,row_id,key) values(${"sp377-" + tag},${table},${id},${table})`;
    await t`insert into territories(id,organization_id,code,name,status,effective_from,created_by) values(${territory},'sunpride',${"SP377-" + tag},'SAMPLE territory','active','2026-01-01',${people.office.userId})`;
    await t`insert into routes(id,organization_id,code,name,status,effective_from,created_by) values(${route},'sunpride',${"SP377-" + tag},'SAMPLE route','active','2026-01-01',${people.office.userId})`;
    await t`insert into territory_ownerships(territory_id,org_unit_id,effective_from,actor_subject,reason) values(${territory},${unit},'2026-01-01','system:sp377-sample','Sample')`;
    await t`insert into route_territories(route_id,territory_id,effective_from,actor_subject,reason) values(${route},${territory},'2026-01-01','system:sp377-sample','Sample')`;
    for (const [n, name] of ["A", "B", "C", "D"].entries()) {
      const id = crypto.randomUUID();
      await t`insert into outlets(id,organization_id,code,name,status,custodian_org_unit_id,channel,classification,created_by) values(${id},'sunpride',${tag + name},${"SAMPLE Store " + name},'active',${unit},'GT','B','system:sp377-sample')`;
      await t`insert into outlet_pins(outlet_id,latitude,longitude,radius_meters,source,status,effective_from,proposed_by,proposed_at,verified_by,verified_at) values(${id},10.33,123.94,100,'SAMPLE emulator coordinate','verified','2026-01-01','sample-proposer','2026-01-01','sample-verifier','2026-01-01')`;
      await t`insert into outlet_assignments(outlet_id,territory_id,route_id,sequence,effective_from,actor_subject,reason) values(${id},${territory},${route},${n + 1},'2026-01-01','system:sp377-sample','Sample')`;
    }
    for (const [kind, facts] of Object.entries({
      cold_chain: {
        intervalMinutes: 240,
        bands: [
          {
            productId: null,
            label: "SAMPLE storage band",
            minDeciC: -250,
            maxDeciC: -180,
          },
        ],
      },
      variance: { toleranceBasisPoints: 50, escalateAfterHours: 24 },
      returnables: { items: [{ code: "crate", label: "SAMPLE crate" }] },
      return_reasons: { items: [{ code: "damaged", label: "Damaged" }] },
    }))
      await t`insert into van_policy_versions(org_unit_id,kind,effective_from,source_ref,facts,created_by) values(${unit},${kind},'2026-01-01','SAMPLE SP377',${facts},${people.manager.id})`;
    await postMovement(t, {
      kind: "opening_balance",
      sourceType: "sample_fixture",
      sourceId: product,
      idempotencyKey: "sp377-" + tag,
      occurredAt: Date.now(),
      organizationId: "sunpride",
      actor: { profileId: people.office.id, userId: people.office.userId },
      authorizedLocations: [depot],
      lines: [
        {
          productId: product,
          fromLocationId: null,
          toLocationId: depot,
          quantityBase: 12,
          uom: "PC" + tag,
          unitCostMinor: 50,
        },
      ],
    });
  });
  await seedFiscal(db);
  await ensureCallflowSamples(db, Date.parse("2026-01-01"));
  await ingestMaster(
    db,
    sampleMaster("condition", "SP377-" + tag, {
      productCode: "SP377-" + tag,
      uom: "PC" + tag,
      customerCode: null,
      channelKey: null,
      unitPriceCentavos: 100,
      currency: "PHP",
      taxCode: "SAMPLE-VAT",
      taxBasisPoints: 1200,
      taxInclusive: true,
      priceListCode: "SA2-SAP-CONTROL",
      precedence: 1,
    }),
  );
  await app.start({
    port: Number(env.PORT),
    hostname: "127.0.0.1",
    listen: false,
    schedule: false,
  });
  for (const who of ["office", "manager"]) {
    const r = await fetch(origin + "/api/auth/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: people[who].email, password }),
    });
    if (!r.ok) throw Error("Sample office sign-in failed");
    people[who].cookie = r.headers.get("set-cookie")?.split(";")[0];
  }
  // Historical multi-date setup is explicit SAMPLE data, as in truckweek-journey.test.js:
  // the ordinary planner intentionally cannot create past trips. Every operation after
  // this initial trip row (load plan, phone capture and reconnect) uses the real writers.
  let planned;
  if (multiDate) {
    const tripId = crypto.randomUUID();
    await db`insert into van_trips(id,organization_id,org_unit_id,trip_number,vehicle_id,truck_location_id,source_location_id,route_id,service_date,salesperson_profile_id,salesperson_subject,status,created_by,operations_version)
      values(${tripId},'sunpride',${unit},${"SAMPLE-SP377-" + tag},${vehicle},${truck},${depot},${route},${today(captureStartMs)},${people.seller.id},${people.seller.userId},'planned','system:sp377-sample',1)`;
    planned = { tripId };
  } else {
    planned = await call("office", "van/trips/plan", {
      vehicleId: vehicle,
      salespersonProfileId: people.seller.id,
      routeId: route,
      sourceLocationId: depot,
      serviceDate: today(),
      operationsVersion: 1,
    });
  }
  const load = await call("office", "van/loads/plan", {
    tripId: planned.tripId,
    lines: [{ productId: product, expectedBase: "12" }],
  });
  const noPlan =
    await db`select count(*)::int n from coverage_plans where assignee_profile_id=${people.seller.id}`;
  const config = {
    origin,
    ...(multiDate ? { captureStartMs, captureDayOffsets: [0, 5, 10] } : {}),
    email: people.seller.email,
    password,
    tripId: planned.tripId,
    loadId: load.loadId,
    productId: product,
    unitId: unit,
    vehicleId: vehicle,
    depotId: depot,
    truckId: truck,
    latitude: 10.33,
    longitude: 123.94,
  };
  await Bun.write(
    resolve(output, "emulator-private.json"),
    JSON.stringify(config),
  );
  await chmod(resolve(output, "emulator-private.json"), 0o600);
  await Bun.write(
    resolve(output, "office-private.json"),
    JSON.stringify({ origin, people, password }),
  );
  await chmod(resolve(output, "office-private.json"), 0o600);
  await Bun.write(
    resolve(output, "fixture.json"),
    JSON.stringify(
      {
        ...config,
        email: undefined,
        password: undefined,
        coveragePlanCount: noPlan[0].n,
        source:
          "Explicit SAMPLE masters; real lane writers; no SAP endpoint or real printer",
      },
      null,
      2,
    ),
  );
  console.log(
    "SP-0377 sample service ready",
    JSON.stringify({
      port: Number(env.PORT),
      tripId: planned.tripId,
      coveragePlans: noPlan[0].n,
      output,
    }),
  );
} catch (error) {
  console.error(
    "Sample preparation failed:",
    error instanceof Error ? error.message : "unknown",
  );
  await app.stop();
  await db.close();
  process.exit(1);
}
process.on("SIGTERM", async () => {
  await app.stop();
  await db.close();
  process.exit(0);
});
