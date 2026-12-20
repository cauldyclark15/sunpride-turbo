// SP-0385: opt-in SAMPLE phone fixture; never production, another lane or client records.
import { createDb } from "@sunpride/db/client";
import { postMovement } from "../src/domains/inventory/posting.js";
import { ingestMaster } from "../src/domains/integration/replicas.js";
import { sampleMaster } from "../../sap-mock/src/sample.js";
import { seedFiscal } from "../../../packages/db/seed/fiscal.js";
import { today } from "../src/domains/van/model.js";
import { setHooks } from "../src/core/hooks.js";
import { identityHooks } from "../src/domains/org/identity.js";
import { chmod } from "node:fs/promises";
setHooks(identityHooks({}));
const url = process.env.DATABASE_URL;
if (
  process.env.SP_LANE !== "sp385" ||
  !url ||
  new URL(url).pathname !== "/sunpride_lane_sp385"
)
  throw Error("SP-0385 sample lane only");
const db = createDb(url, { max: 2 });
const [action, path, keyPath] = process.argv.slice(2);
try {
  if (action === "seed") {
    const id = () => crypto.randomUUID();
    const tag = id().slice(0, 8).toUpperCase(),
      unit = id(),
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
    await db`insert into org_units(id,organization_id,code,name,type_code,parent_id,status,effective_from) values(${unit},'sunpride',${`S385-${tag}`},'Sample phone walkthrough','area',${root.id},'active',now()-interval '1 day')`;
    async function person(role, name, selling) {
      const email = `sample385-${role}-${tag.toLowerCase()}@example.invalid`,
        password = id();
      const [user] =
        await db`insert into users(email,password_hash) values(${email},${await Bun.password.hash(password)}) returning id`;
      const profile = id();
      await db`insert into profiles(id,user_id,auth_subject,name,email,role,status,org_unit_id,selling,app_mode,app_modes) values(${profile},${user.id},${user.id},${name},${email},${role},'active',${unit},${selling},${selling ? "selling" : "visits"},${selling ? "{selling,mapping,visits}" : "{visits}"}::text[])`;
      await db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${profile},${unit},${role},now()-interval '1 day',${user.id},'Sample usability walkthrough')`;
      await db`insert into sample_data_rows(batch,table_name,row_id,key) values(${`sp385-${tag}`},'profiles',${profile},${profile})`;
      return { id: profile, userId: user.id, email, password };
    }
    const admin = await person(
      "super_admin",
      "Sample phone administrator",
      false,
    );
    const seller = await person("sales", "Sample phone salesman", true);
    const checker = await person("checker", "Sample phone checker", false);
    const uomCode = `PC-${tag}`,
      productCode = `S385-${tag}`;
    await db`insert into units_of_measure(id,organization_id,code,name,dimension,decimal_places,active) values(${uom},'sunpride',${uomCode},'Piece','count',0,true)`;
    await db`insert into products(id,organization_id,code,name,category,uom,unit_price,active,base_uom_id,quantity_scale) values(${product},'sunpride',${productCode},'Sample packs','Sample',${uomCode},0,true,${uom},1)`;
    await db`insert into product_inventory_policies(organization_id,product_id,base_uom_id,quantity_scale,quantity_precision,tracking_mode,allocation_policy,allow_mixed_lots_per_line,allow_negative_stock,quality_release_required,expiry_date_required,manufacture_date_required,minimum_remaining_shelf_life_days,costing_method,version,active) values('sunpride',${product},${uom},1,0,'none','fifo',true,false,false,false,false,0,'weighted_average',1,true)`;
    for (const [location, type, code] of [
      [truck, "truck", `VAN-${tag}`],
      [depot, "warehouse", `DEPOT-${tag}`],
    ])
      await db`insert into inventory_locations(id,organization_id,org_unit_id,site_code,code,name,type,active,allows_picking,allows_receiving,allows_sale,allows_production) values(${location},'sunpride',${unit},${tag},${code},${type === "truck" ? "Sample van" : "Sample depot"},${type},true,true,true,true,false)`;
    await db`insert into vehicles(id,organization_id,org_unit_id,vehicle_code,plate_number,truck_location_id,home_location_id,status,created_by) values(${vehicle},'sunpride',${unit},${`S385-${tag}`},'SAMPLE 385',${truck},${depot},'active',${admin.userId})`;
    await db.begin(async (t) => {
      const actor = { profileId: admin.id, userId: admin.userId };
      await postMovement(t, {
        kind: "opening_balance",
        sourceType: "sample_fixture",
        sourceId: week,
        idempotencyKey: `sample385:${week}`,
        occurredAt: Date.now(),
        organizationId: "sunpride",
        actor,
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
      await postMovement(t, {
        kind: "van_load",
        sourceType: "sample_fixture",
        sourceId: week,
        idempotencyKey: `sample385:load:${week}`,
        occurredAt: Date.now(),
        organizationId: "sunpride",
        actor,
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
    const date = new Date(today() + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    await db`insert into truck_weeks(id,week_start,salesperson_profile_id,org_unit_id,status,created_by,updated_by,request_facts) values(${week},${date.toISOString().slice(0, 10)},${seller.id},${unit},'open',${seller.id},${seller.id},${{ vehicleId: vehicle, truckLocationId: truck, depotId: depot, trips: [] }})`;
    await db`insert into truck_week_lines(week_id,product_id,requested_base,served_base) values(${week},${product},20,20)`;
    const stores = [];
    for (const [n, name] of [
      [1, "Sample A store"],
      [2, "Sample Z store"],
    ]) {
      const outlet = id(),
        code = `S385-${tag}-${n}`;
      await db`insert into outlets(id,organization_id,code,name,status,custodian_org_unit_id,created_by) values(${outlet},'sunpride',${code},${name},'active',${unit},${admin.userId})`;
      const [customer] =
        await db`insert into customers(code,name,channel,territory,credit_limit,active) values(${code},${name},'GT','Sample',0,true) returning id`;
      await db`insert into outlet_customer_links(outlet_id,customer_id,source,effective_from,actor_subject,reason) values(${outlet},${customer.id},'sample',now()-interval '1 day',${admin.userId},'Sample proof')`;
      stores.push({ id: outlet, name });
    }
    for (const [table, row] of [
      ["org_units", unit],
      ["vehicles", vehicle],
    ])
      await db`insert into sample_data_rows(batch,table_name,row_id,key) values(${`sp385-${tag}`},${table},${row},${row})`;
    await seedFiscal(db);
    await ingestMaster(
      db,
      sampleMaster("condition", `SP385-${tag}`, {
        productCode,
        uom: uomCode,
        customerCode: null,
        channelKey: null,
        unitPriceCentavos: 100,
        currency: "PHP",
        taxCode: "SAMPLE-VAT",
        taxBasisPoints: 1200,
        taxInclusive: true,
        priceListCode: `S385-${tag}`,
        precedence: 1,
      }),
    );
    await Bun.write(
      path,
      JSON.stringify({
        origin: "http://127.0.0.1:5050",
        ...seller,
        profileId: seller.id,
        unit,
        vehicle,
        truck,
        depot,
        product,
        productCode,
        weekId: week,
        stores,
        checker,
        admin,
      }),
    );
    await chmod(path, 0o600);
    console.log(
      "Prepared sample salesman, checker, loaded van and two stores; no coverage plan.",
    );
  } else if (action === "register") {
    const f = await Bun.file(path).json(),
      key = await Bun.file(keyPath).json();
    const [sample] =
      await db`select p.id,s.batch from profiles p join sample_data_rows s on s.table_name='profiles' and s.row_id=p.id::text where p.id=${f.profileId} and p.org_unit_id=${f.unit} and p.email like 'sample385-%@example.invalid' and s.batch like 'sp385-%'`;
    if (!sample) throw Error("Not this proof's sample salesman");
    for (const [method, label, reference] of [
      ["cash", "Cash", null],
      ["gcash", "GCash", "GCash reference"],
    ]) {
      const [prior] =
        await db`select id from fiscal_tender_rules where org_unit_id=${f.unit} and method=${method}`;
      if (!prior) {
        const [rule] =
          await db`insert into fiscal_tender_rules(org_unit_id,method,label,reference_label,enabled,effective_from,sample,entered_by) values(${f.unit},${method},${label},${reference},true,now()-interval '1 day',true,${f.admin.id}) returning id`;
        await db`insert into sample_data_rows(batch,table_name,row_id,key) values(${sample.batch},'fiscal_tender_rules',${rule.id},${rule.id})`;
      }
    }
    const [existing] =
      await db`select id from registered_devices where profile_id=${f.profileId} and app='field-android' and status='active'`;
    // Only this generated sample's enrollment is replaced on a proof retry; preserve the DEV install and its other accounts.
    if (existing)
      await db`update registered_devices set public_key_spki=${key.publicKey},key_id=${key.keyId} where id=${existing.id} and profile_id=${f.profileId}`;
    else
      await db`insert into registered_devices(profile_id,app,platform,inventory_tag,public_key_spki,key_id,org_unit_id) values(${f.profileId},'field-android','android',${`S385-${crypto.randomUUID()}`},${key.publicKey},${key.keyId},${f.unit})`;
    const [registered] =
      await db`select public_key_spki,key_id from registered_devices where profile_id=${f.profileId} and app='field-android' and status='active'`;
    if (
      registered.public_key_spki !== key.publicKey ||
      registered.key_id !== key.keyId
    )
      throw Error("Sample enrollment readback differs");
    console.log("Sample phone enrollment verified.");
  } else if (action === "verify") {
    const f = await Bun.file(path).json();
    const trips =
      await db`select id,status,route_id from van_trips where salesperson_profile_id=${f.profileId}`;
    const trip = trips.find((t) => t.status === "closed");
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
    const stock =
      await db`select location_id,physical_base from inventory_balances where product_id=${f.product} and location_id in (${f.truck},${f.depot})`;
    const result = {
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
      stock,
    };
    await Bun.write(path + ".result.json", JSON.stringify(result, null, 2));
    if (
      !trip ||
      sales.length !== 2 ||
      returns.length !== 1 ||
      calls.filter((c) => c.state === "closed").length !== 3 ||
      !calls.some((c) => c.zero_sale_reason) ||
      captures.length !== 1 ||
      refused.length ||
      !stock.some(
        (s) => s.location_id === f.truck && String(s.physical_base) === "0",
      ) ||
      !stock.some(
        (s) => s.location_id === f.depot && String(s.physical_base) === "17",
      )
    )
      throw Error("Sample phone readback differs; see private result artifact");
    console.log(
      "Verified: closed day, two receipts, one return, three visits, one new store, zero refused operations, zero left in van.",
    );
  } else throw Error("Use seed, register or verify");
} finally {
  await db.close();
}
