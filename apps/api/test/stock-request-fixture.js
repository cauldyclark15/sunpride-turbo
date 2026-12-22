import {
  createUser,
  deviceKey,
  registerDevice,
  nativeSignIn,
  bind,
} from "./harness.js";
import { sha256Hex } from "../src/core/util.js";

/** Minimal invented stock-request company: no coverage plans, no balances.
 * @param {import('./harness.js').Harness} h */
export async function stockRequestFixture(h) {
  const root = crypto.randomUUID(),
    unit = crypto.randomUUID(),
    foreign = crypto.randomUUID();
  await h.db`insert into org_units(id,organization_id,code,name,type_code,status,effective_from) values(${root},'sunpride','SUNPRIDE','SAMPLE company','national','active','2020-01-01')`;
  for (const [id, code] of [
    [unit, "SAMPLE-CEB"],
    [foreign, "SAMPLE-DVO"],
  ])
    await h.db`insert into org_units(id,organization_id,code,name,parent_id,type_code,status,effective_from) values(${id},'sunpride',${code},${code},${root},'region','active','2020-01-01')`;
  const password = "SAMPLE-stock-request-only";
  /** @type {Record<string,{id:string,user:string,cookie:string}>} */
  const people = {};
  for (const [name, role, org] of [
    ["seller", "sales", unit],
    ["other", "sales", unit],
    ["cdm", "manager", unit],
    ["foreign", "manager", foreign],
    ["owner", "super_admin", root],
  ]) {
    const user = await createUser(h, `${name}@stock.example.test`, password);
    const [p] =
      await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id) values(${user},${user},${"SAMPLE " + name},${name + "@stock.example.test"},${role},'active',${org}) returning id`;
    await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${p.id},${org},${role},'2020-01-01','SAMPLE','SAMPLE')`;
    const token = `sps_SAMPLE_stock_${name}`;
    await h.db`insert into sessions(user_id,token_hash,app,expires_at) values(${user},${sha256Hex(token)},'web',now()+interval '1 day')`;
    people[name] = { id: p.id, user, cookie: `sp_session=${token}` };
  }
  const depot = crypto.randomUUID(),
    truck = crypto.randomUUID(),
    vehicle = crypto.randomUUID();
  for (const [id, type, code] of [
    [depot, "warehouse", "SAMPLE-DEPOT"],
    [truck, "truck", "SAMPLE-VAN"],
  ])
    await h.db`insert into inventory_locations(id,organization_id,org_unit_id,site_code,code,name,type,active,allows_picking,allows_receiving,allows_sale,allows_production) values(${id},'sunpride',${unit},'CEB',${code},${code},${type},true,true,true,true,false)`;
  await h.db`insert into vehicles(id,organization_id,org_unit_id,vehicle_code,plate_number,truck_location_id,home_location_id,status,created_by) values(${vehicle},'sunpride',${unit},'SAMPLE Van 1','SAMPLE',${truck},${depot},'active','SAMPLE')`;
  const [product] =
    await h.db`insert into products(code,name,category,uom,unit_price,active,organization_id) values('SAMPLE-STOCK','SAMPLE canned goods','SAMPLE','PC',0,true,'sunpride') returning id`;
  const key = await deviceKey();
  const deviceId = await registerDevice(h, {
    profileId: people.seller.id,
    orgUnitId: unit,
    key,
  });
  const login = await nativeSignIn(
    h,
    "seller@stock.example.test",
    password,
    "field-android",
    { keyId: key.keyId, publicKeySpki: key.publicKeySpki },
  );
  if (login.res.status !== 200) throw Error("SAMPLE sign-in failed");
  const access = login.body.accessToken;
  const binding = await bind(h, access, deviceId, key);
  if (binding.body.bindingStatus !== "bound")
    throw Error(
      `SAMPLE binding failed (${binding.res.status}; ${binding.body.error?.code ?? binding.body.bindingStatus})`,
    );
  const me = await (
    await h.fetch("/api/me", {
      headers: {
        authorization: "Bearer " + access,
        "x-app": "field-android",
        "x-device-key-id": key.keyId,
      },
    })
  ).json();
  return {
    people,
    unit,
    foreign,
    root,
    vehicle,
    productId: product.id,
    who: { access, deviceId, key },
    scopeId: me.scope.id,
  };
}
