// SP-0387: small owned performance fixture, only in this issue's database.
import { createDb } from "@sunpride/db/client";
import { postMovement } from "../src/domains/inventory/posting.js";
import { identityHooks } from "../src/domains/org/identity.js";
import { setHooks } from "../src/core/hooks.js";
import { chmod } from "node:fs/promises";
setHooks(identityHooks({}));
const url = process.env.DATABASE_URL;
if (
  process.env.SP_LANE !== "sp387" ||
  !url ||
  new URL(url).pathname !== "/sunpride_lane_sp387"
)
  throw Error("SP-0387 sample database only");
const db = createDb(url, { max: 2 });
const [action, path, keyFile] = process.argv.slice(2);
try {
  if (action === "seed") {
    const id = () => crypto.randomUUID(),
      tag = id().slice(0, 8),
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
    await db`insert into org_units(id,organization_id,code,name,type_code,parent_id,status,effective_from) values(${unit},'sunpride',${"PERF387-" + tag},'Sample performance area','area',${root.id},'active',now()-interval '1 day')`;
    const password = id(),
      email = `sample387-${tag}@example.invalid`;
    const [user] =
      await db`insert into users(email,password_hash) values(${email},${await Bun.password.hash(password)}) returning id`;
    const profile = id();
    await db`insert into profiles(id,user_id,auth_subject,name,email,role,status,org_unit_id,selling,app_mode,app_modes) values(${profile},${user.id},${user.id},'Sample performance salesman',${email},'sales','active',${unit},true,'selling',array['selling'])`;
    await db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${profile},${unit},'sales',now()-interval '1 day',${user.id},'SP-0387 sample performance')`;
    const code = "PERF387-" + tag;
    await db`insert into units_of_measure(id,organization_id,code,name,dimension,decimal_places,active) values(${uom},'sunpride',${code},'Piece','count',0,true)`;
    await db`insert into products(id,organization_id,code,name,category,uom,unit_price,active,base_uom_id,quantity_scale) values(${product},'sunpride',${code},'Sample performance pack','Sample',${code},0,true,${uom},1)`;
    await db`insert into product_inventory_policies(organization_id,product_id,base_uom_id,quantity_scale,quantity_precision,tracking_mode,allocation_policy,allow_mixed_lots_per_line,allow_negative_stock,quality_release_required,expiry_date_required,manufacture_date_required,minimum_remaining_shelf_life_days,costing_method,version,active) values('sunpride',${product},${uom},1,0,'none','fifo',true,false,false,false,false,0,'weighted_average',1,true)`;
    for (const [location, type] of [
      [truck, "truck"],
      [depot, "warehouse"],
    ])
      await db`insert into inventory_locations(id,organization_id,org_unit_id,site_code,code,name,type,active,allows_picking,allows_receiving,allows_sale,allows_production) values(${location},'sunpride',${unit},${tag},${type + "-" + tag},${"Sample " + type},${type},true,true,true,true,false)`;
    await db`insert into vehicles(id,organization_id,org_unit_id,vehicle_code,plate_number,truck_location_id,home_location_id,status,created_by) values(${vehicle},'sunpride',${unit},${code},'SAMPLE 387',${truck},${depot},'active',${user.id})`;
    await db.begin(async (t) => {
      const actor = { profileId: profile, userId: user.id };
      await postMovement(t, {
        kind: "opening_balance",
        sourceType: "sample_fixture",
        sourceId: week,
        idempotencyKey: `sample387:${week}`,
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
            uom: code,
            unitCostMinor: 50,
          },
        ],
      });
      await postMovement(t, {
        kind: "van_load",
        sourceType: "sample_fixture",
        sourceId: week,
        idempotencyKey: `sample387:load:${week}`,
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
            uom: code,
          },
        ],
      });
    });
    const date = new Date();
    const monday = new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
    );
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    await db`insert into truck_weeks(id,week_start,salesperson_profile_id,org_unit_id,status,created_by,updated_by,request_facts) values(${week},${monday.toISOString().slice(0, 10)},${profile},${unit},'open',${profile},${profile},${{ vehicleId: vehicle, truckLocationId: truck, depotId: depot, trips: [] }})`;
    await db`insert into truck_week_lines(week_id,product_id,requested_base,served_base) values(${week},${product},20,20)`;
    const stores = [];
    for (let n = 1; n <= 5; n++) {
      const outlet = id(),
        name = `Sample performance store ${n}`,
        c = code + "-" + n;
      await db`insert into outlets(id,organization_id,code,name,status,enrolment_status,custodian_org_unit_id,created_by) values(${outlet},'sunpride',${c},${name},'active','approved',${unit},${user.id})`;
      await db`insert into outlet_enrolments(organization_id,outlet_id,org_unit_id,status,provisional_code,client_request_id,proposed_by,proposed_by_profile_id,proposed_at)
        values('sunpride',${outlet},${unit},'approved',${c},${"sample387:" + outlet},${user.id},${profile},now())`;
      const [customer] =
        await db`insert into customers(code,name,channel,territory,credit_limit,active) values(${c},${name},'GT','Sample',0,true) returning id`;
      await db`insert into outlet_customer_links(outlet_id,customer_id,source,effective_from,actor_subject,reason) values(${outlet},${customer.id},'sample',now()-interval '1 day',${user.id},'SP-0387 sample performance')`;
      stores.push(outlet);
    }
    await Bun.write(
      path,
      JSON.stringify({
        origin: "http://127.0.0.1:5000",
        email,
        password,
        profileId: profile,
        unit,
        vehicle,
        truck,
        depot,
        week,
        stores,
      }),
    );
    await chmod(path, 0o600);
    console.log(
      "Prepared one sample salesman, five stores and one loaded van.",
    );
  } else if (action === "register") {
    const f = await Bun.file(path).json(),
      key = await Bun.file(keyFile).json();
    const [p] =
      await db`select id,user_id from profiles where id=${f.profileId} and email=${f.email} and email like 'sample387-%@example.invalid'`;
    if (!p) throw Error("Not this sample person");
    await db`insert into fiscal_tender_rules(org_unit_id,method,label,enabled,effective_from,sample,entered_by)
      select ${f.unit},'cash','Cash',true,now()-interval '1 day',true,${p.id}
      where not exists(select 1 from fiscal_tender_rules where org_unit_id=${f.unit} and method='cash')`;
    // Repair only this fixture's first revision: a creator alone is not the field roster.
    // Approved enrolments are the real no-plan authorization path, not a fake download.
    for (const outlet of f.stores) {
      await db`update outlets set enrolment_status='approved' where id=${outlet} and custodian_org_unit_id=${f.unit} and code like 'PERF387-%'`;
      await db`insert into outlet_enrolments(organization_id,outlet_id,org_unit_id,status,provisional_code,client_request_id,proposed_by,proposed_by_profile_id,proposed_at)
        select organization_id,id,${f.unit},'approved',code,${"sample387:" + outlet},${p.user_id},${p.id},now()
        from outlets where id=${outlet} and custodian_org_unit_id=${f.unit} and code like 'PERF387-%'
        on conflict(proposed_by,client_request_id) do nothing`;
    }
    const [existing] =
      await db`select id from registered_devices where profile_id=${p.id} and app='field-android' and status='active'`;
    if (existing)
      await db`update registered_devices set public_key_spki=${key.publicKey},key_id=${key.keyId} where id=${existing.id}`;
    else
      await db`insert into registered_devices(profile_id,app,platform,inventory_tag,public_key_spki,key_id,org_unit_id) values(${p.id},'field-android','android',${"PERF387-" + crypto.randomUUID()},${key.publicKey},${key.keyId},${f.unit})`;
    const [read] =
      await db`select key_id,public_key_spki from registered_devices where profile_id=${p.id} and app='field-android' and status='active'`;
    if (read.key_id !== key.keyId || read.public_key_spki !== key.publicKey)
      throw Error("Phone registration differs");
    console.log("Sample phone registration read back and verified.");
  } else throw Error("Use seed or register");
} finally {
  await db.close();
}
