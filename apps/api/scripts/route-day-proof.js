// SP-0380 opt-in SAMPLE fixture and readback. Refuses every database but this lane.
import { createDb } from "@sunpride/db/client";
import { identityHooks } from "../src/domains/org/identity.js";
import { setHooks } from "../src/core/hooks.js";
setHooks(identityHooks({}));
import { postMovement } from "../src/domains/inventory/posting.js";
import { ingestMaster } from "../src/domains/integration/replicas.js";
import { sampleMaster } from "../../sap-mock/src/sample.js";
import { seedFiscal } from "../../../packages/db/seed/fiscal.js";
import { today } from "../src/domains/van/model.js";
import { chmod } from "node:fs/promises";
import {
  auditBasis,
  basisHash,
  captureCheck,
} from "../src/domains/truckweek/audit.js";
import { actorFor } from "../src/core/context.js";
const url = process.env.DATABASE_URL;
if (!url || new URL(url).pathname !== "/sunpride_lane_sp380")
  throw Error("SP-0380 lane only");
const db = createDb(url, { max: 2 });
const [action, file, keyFile] = process.argv.slice(2);
try {
  if (action === "seed") {
    const tag = crypto.randomUUID().slice(0, 8).toUpperCase(),
      id = () => crypto.randomUUID();
    const unit = id(),
      truck = id(),
      depot = id(),
      vehicle = id(),
      product = id(),
      uom = id(),
      week = id();
    await db`insert into org_unit_types(organization_id,code,label,level,active) values('sunpride','national','Company',0,true),('sunpride','area','Area',1,true) on conflict(organization_id,code) do nothing`;
    await db`insert into org_units(organization_id,code,name,type_code,status,effective_from) values('sunpride','SUNPRIDE','Sample Sunpride','national','active',now()-interval '2 days') on conflict(organization_id,code) do nothing`;
    const [root] =
      await db`select id from org_units where organization_id='sunpride' and code='SUNPRIDE'`;
    // Repair only this proof's unfinished sample roots after a failed preparation; retain all rows.
    await db`update org_units set parent_id=${root.id},type_code='area' where code like 'S380-%' and parent_id is null`;
    await db`insert into org_units(id,organization_id,code,name,type_code,parent_id,status,effective_from) values(${unit},'sunpride',${`S380-${tag}`},'Sample route sales','area',${root.id},'active',now()-interval '1 day')`;
    async function person(role, name) {
      const email = `sample380-${role}-${tag.toLowerCase()}@example.invalid`,
        password = crypto.randomUUID();
      const [u] =
        await db`insert into users(email,password_hash) values(${email},${await Bun.password.hash(password)}) returning id`;
      const p = id();
      await db`insert into profiles(id,user_id,auth_subject,name,email,role,status,org_unit_id,selling,app_mode,app_modes)
      values(${p},${u.id},${u.id},${name},${email},${role},'active',${unit},true,'selling',array['selling'])`;
      await db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${p},${unit},${role},now()-interval '1 day',${u.id},'Sample Route Sales proof')`;
      return { id: p, userId: u.id, email, password };
    }
    const admin = await person("super_admin", "Sample route administrator"),
      seller = await person("sales", "Sample route salesman");
    await db`insert into units_of_measure(id,organization_id,code,name,dimension,decimal_places,active) values(${uom},'sunpride',${`PC-${tag}`},'Piece','count',0,true)`;
    const uomCode = `PC-${tag}`;
    await db`insert into products(id,organization_id,code,name,category,uom,unit_price,active,base_uom_id,quantity_scale) values(${product},'sunpride',${`S380-${tag}`},'Sample packs','Sample',${uomCode},0,true,${uom},1)`;
    await db`insert into product_inventory_policies(organization_id,product_id,base_uom_id,quantity_scale,quantity_precision,tracking_mode,allocation_policy,allow_mixed_lots_per_line,allow_negative_stock,quality_release_required,expiry_date_required,manufacture_date_required,minimum_remaining_shelf_life_days,costing_method,version,active)
    values('sunpride',${product},${uom},1,0,'none','fifo',true,false,false,false,false,0,'weighted_average',1,true)`;
    for (const [l, type, code] of [
      [truck, "truck", `VAN-${tag}`],
      [depot, "warehouse", `DEPOT-${tag}`],
    ])
      await db`insert into inventory_locations(id,organization_id,org_unit_id,site_code,code,name,type,active,allows_picking,allows_receiving,allows_sale,allows_production) values(${l},'sunpride',${unit},${tag},${code},${code},${type},true,true,true,true,false)`;
    await db`insert into vehicles(id,organization_id,org_unit_id,vehicle_code,plate_number,truck_location_id,home_location_id,status,created_by) values(${vehicle},'sunpride',${unit},${`S380-${tag}`},'TEST 380',${truck},${depot},'active',${admin.userId})`;
    await db.begin(async (t) => {
      await postMovement(t, {
        kind: "opening_balance",
        sourceType: "sample_fixture",
        sourceId: week,
        idempotencyKey: `sample380:${week}`,
        occurredAt: Date.now(),
        organizationId: "sunpride",
        actor: { profileId: admin.id, userId: admin.userId },
        authorizedLocations: [depot],
        lines: [
          {
            productId: product,
            fromLocationId: null,
            toLocationId: depot,
            quantityBase: 20,
            uom: uomCode,
            unitCostMinor: 50,
          },
        ],
      });
      if (process.env.SP380_UNSERVED !== "1")
        await postMovement(t, {
          kind: "van_load",
          sourceType: "sample_fixture",
          sourceId: week,
          idempotencyKey: `sample380:load:${week}`,
          occurredAt: Date.now(),
          organizationId: "sunpride",
          actor: { profileId: admin.id, userId: admin.userId },
          authorizedLocations: [depot, truck],
          lines: [
            {
              productId: product,
              fromLocationId: depot,
              toLocationId: truck,
              quantityBase: 20,
              uom: uomCode,
            },
          ],
        });
    });
    const day = today(),
      date = new Date(day + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    await db`insert into truck_weeks(id,week_start,salesperson_profile_id,org_unit_id,status,created_by,updated_by,request_facts,request_status) values(${week},${date.toISOString().slice(0, 10)},${seller.id},${unit},'open',${seller.id},${seller.id},${{ vehicleId: vehicle, truckLocationId: truck, depotId: depot, trips: [], products: [{ productId: product, code: `S380-${tag}`, name: "Sample packs", uomCode, quantityScale: "1" }] }},'approved')`;
    await db`insert into truck_week_lines(week_id,product_id,requested_base,served_base) values(${week},${product},20,${process.env.SP380_UNSERVED === "1" ? 0 : 20})`;
    const stores = [];
    for (const [n, name] of [
      [1, "Sample A store"],
      [2, "Sample Z store"],
    ]) {
      const outlet = id(),
        code = `S380-${tag}-${n}`;
      await db`insert into outlets(id,organization_id,code,name,status,custodian_org_unit_id,created_by) values(${outlet},'sunpride',${code},${name},'active',${unit},${admin.userId})`;
      const [c] =
        await db`insert into customers(code,name,channel,territory,credit_limit,active) values(${code},${name},'GT','Sample',0,true) returning id`;
      await db`insert into outlet_customer_links(outlet_id,customer_id,source,effective_from,actor_subject,reason) values(${outlet},${c.id},'sample',now()-interval '1 day',${admin.userId},'Sample proof')`;
      stores.push({ id: outlet, name });
    }
    const previousTrip = id(),
      oldInvoice = id();
    await db`insert into van_trips(id,organization_id,org_unit_id,trip_number,vehicle_id,truck_location_id,source_location_id,service_date,salesperson_profile_id,salesperson_subject,status,created_by)
      values(${previousTrip},'sunpride',${unit},${`OLD-${tag}`},${vehicle},${truck},${depot},current_date-30,${seller.id},${seller.userId},'closed',${admin.userId})`;
    await db`insert into van_sales(id,trip_id,outlet_id,receipt_number,total_centavos,receipt,captured_request)
      values(${oldInvoice},${previousTrip},${stores[1].id},${`SAMPLE-OLD-${tag}`},100,${{ customer: { name: stores[1].name }, payment: { kind: "credit" } }},${{ sample: true }})`;
    for (const [table, row] of [
      ["org_units", unit],
      ["profiles", admin.id],
      ["profiles", seller.id],
      ["vehicles", vehicle],
    ])
      await db`insert into sample_data_rows(batch,table_name,row_id,key) values(${`sp380-${tag}`},${table},${row},${row})`;
    await seedFiscal(db);
    await ingestMaster(
      db,
      sampleMaster("condition", `SP380-${tag}`, {
        productCode: `S380-${tag}`,
        uom: uomCode,
        customerCode: null,
        channelKey: null,
        unitPriceCentavos: 100,
        currency: "PHP",
        taxCode: "SAMPLE-VAT",
        taxBasisPoints: 1200,
        taxInclusive: true,
        priceListCode: `S380-${tag}`,
        precedence: 1,
      }),
    );
    await Bun.write(
      file,
      JSON.stringify({
        origin: "http://127.0.0.1:5000",
        mode: process.env.SP380_MODE === "offline" ? "offline" : "online",
        email: seller.email,
        password: seller.password,
        profileId: seller.id,
        unit,
        vehicle,
        truck,
        depot,
        product,
        week,
        previousTrip,
        oldInvoice,
        adminId: admin.id,
        adminUserId: admin.userId,
        extraCases: process.env.SP380_EXTRA_CASES === "1",
        unserved: process.env.SP380_UNSERVED === "1",
        stores,
        adminEmail: admin.email,
        adminPassword: admin.password,
      }),
    );
    await chmod(file, 0o600);
    console.log(
      "Prepared one sample salesman, loaded van, two stores; no coverage plan or trip.",
    );
  } else {
    const f = await Bun.file(file).json();
    if (action === "register") {
      const k = await Bun.file(keyFile).json();
      const [r] =
        await db`insert into registered_devices(profile_id,app,platform,inventory_tag,public_key_spki,key_id,org_unit_id) values(${f.profileId},'field-android','android',${`S380-${crypto.randomUUID()}`},${k.publicKey},${k.keyId},${f.unit}) returning id`;
      console.log("Registered sample proof key before the day starts.");
    } else if (action === "checker") {
      await db.begin(async (t) => {
        const actor = await actorFor(t, f.adminUserId);
        const [w] =
          await t`select * from truck_weeks where id=${f.week} for update`;
        const basis = await auditBasis(t, w);
        await captureCheck(
          { db: t, actor, now: Date.now() },
          {
            weekId: f.week,
            basisHash: basisHash(basis),
            signature: {
              strokes: [
                [
                  [100, 200],
                  [2000, 5000],
                  [5000, 1500],
                  [9000, 7000],
                ],
              ],
            },
            lines: basis.lines.map((l) => ({
              productId: l.productId,
              unsoldBase: 16,
              damagedBase: f.extraCases ? 1 : 0,
              expiredBase: 0,
              customerReturnsBase: 0,
              empties: 0,
              remainingBase: 0,
              reason: "Sample count after unloading",
            })),
          },
        );
        console.log("Sample checker count saved through the SP-0376 writer.");
      });
    } else if (action === "verify-offline") {
      const [trip] =
        await db`select status from van_trips where salesperson_profile_id=${f.profileId} and id<>${f.previousTrip}`;
      const [sales] =
        await db`select count(*)::int as n from van_sales where trip_id in (select id from van_trips where salesperson_profile_id=${f.profileId} and id<>${f.previousTrip})`;
      const [receipts] =
        await db`select count(*)::int as n from op_receipts where device_id in (select id from registered_devices where profile_id=${f.profileId})`;
      const result = {
        tripStatus: trip?.status,
        sales: sales.n,
        operations: receipts.n,
      };
      await Bun.write(
        file + ".offline-check.json",
        JSON.stringify(result, null, 2),
      );
      if (trip?.status !== "loaded" || sales.n !== 0 || receipts.n !== 0)
        throw Error(
          "Disconnected proof reached the office before reconnection",
        );
      console.log(
        "VERIFIED: phone day finished while office still has only prepared stock; zero sales or operations received.",
      );
    } else if (action === "verify") {
      const trips =
        await db`select id,status,route_id from van_trips where salesperson_profile_id=${f.profileId} and id<>${f.previousTrip}`;
      const trip = trips.find(
        (t) => t.status === "closed" && t.id !== f.previousTrip,
      );
      const sales =
        await db`select receipt_number,total_centavos,receipt from van_sales where trip_id=${trip?.id ?? null}`;
      const returns =
        await db`select id from van_returns where trip_id=${trip?.id ?? null}`;
      const calls =
        await db`select state,zero_sale_reason from call_executions where trip_id=${trip?.id ?? null}`;
      const captures =
        await db`select r.outlet_id,p.completeness from route_store_captures r join customer_profiles p on p.outlet_id=r.outlet_id where r.profile_id=${f.profileId}`;
      const refused =
        await db`select op_type,code from op_receipts where device_id in (select id from registered_devices where profile_id=${f.profileId}) and status<>'applied'`;
      const plans =
        await db`select id from coverage_plans where assignee_profile_id=${f.profileId}`;
      const confirmations =
        await db`select kind,facts from route_day_confirmations where trip_id=${trip?.id ?? null}`;
      const collections =
        await db`select amount_centavos,trip_id from van_payments where sale_id=${f.oldInvoice} and kind='collection'`;
      const stock =
        await db`select location_id,physical_base from inventory_balances where product_id=${f.product} and location_id in (${f.truck},${f.depot})`;
      const voids =
        await db`select sale_id from van_sale_voids where trip_id=${trip?.id ?? null}`;
      const report = {
        voids,
        extraCases: f.extraCases === true,
        trips,
        sales: sales.map((s) => ({
          number: s.receipt_number,
          total: s.total_centavos,
          method: s.receipt.payment.method,
        })),
        returns: returns.length,
        calls,
        captures,
        refused,
        plans: plans.length,
        confirmations,
        collections,
        stock,
      };
      await Bun.write(file + ".result.json", JSON.stringify(report, null, 2));
      if (
        !trip ||
        voids.length !== (f.extraCases ? 1 : 0) ||
        sales.length !== (f.extraCases ? 3 : 2) ||
        returns.length !== (f.extraCases ? 3 : 1) ||
        calls.filter((c) => c.state === "closed").length !==
          (f.extraCases ? 4 : 3) ||
        !calls.some((c) => c.zero_sale_reason) ||
        captures.length !== 1 ||
        refused.length ||
        plans.length ||
        confirmations.length !== 3 ||
        collections.length !== 1 ||
        collections[0].amount_centavos !== "100" ||
        !stock.some(
          (s) => s.location_id === f.truck && String(s.physical_base) === "0",
        ) ||
        !stock.some(
          (s) =>
            s.location_id === f.depot &&
            String(s.physical_base) === (f.extraCases ? "18" : "17"),
        )
      )
        throw Error(
          "Full-day readback did not match acceptance; see result file",
        );
      console.log(
        `VERIFIED: closed day, ${sales.length} saved sales (${voids.length} cancelled), old bill collected, ${returns.length} returns, ${calls.filter((c) => c.state === "closed").length} closed visits, ${captures.length} new store, stock/audit/cash confirmed, ${plans.length} plans, ${refused.length} refusals.`,
      );
    } else throw Error("Use seed, register or verify");
  }
} finally {
  await db.close();
}
