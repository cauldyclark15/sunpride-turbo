import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import {
  startHarness,
  createUser,
  registerDevice,
  deviceKey,
} from "./harness.js";
import { bundle as vanBundle } from "../src/domains/van/projection.js";
import { recordDeviceAssessment } from "../src/domains/integrity/governance.js";
import { domainInstallers } from "../src/domains/index.js";
import { actorFor } from "../src/core/context.js";
import { resolvePrice } from "../src/domains/orders/pricing.js";
import {
  priceHierarchy,
  DEFAULT_PRICE_HIERARCHY,
} from "../src/domains/orders/price-hierarchy.js";
import { quote } from "../src/domains/orders/service.js";
import { ingestMaster } from "../src/domains/integration/replicas.js";
import { configureSap } from "../src/domains/integration/transport.js";
import { sampleMaster } from "../../sap-mock/src/sample.js";
import { installProjections } from "../src/domains/fieldsync/projections.js";
import { checkDayManifest } from "../src/domains/fieldsync/manifest.js";
import {
  readCustomer,
  saveCustomer,
} from "../src/domains/masters/customers.js";
import { tx } from "@sunpride/db/client";

/** Real persisted roles, HTTP and PostgreSQL. Every material/customer is clearly sample-only. */
/** @type {import('./harness.js').Harness} */ let h;
let cookie = "",
  user = "",
  outlet = "",
  product = "",
  root = "",
  area = "";
const at = Date.now(),
  from = at - 2 * 86400000,
  to = at + 2 * 86400000;
/** @param {string} path @param {any} [body] @param {string} [key] */
async function api(path, body, key = crypto.randomUUID()) {
  const res = await h.fetch(`/api/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      cookie,
      "content-type": "application/json",
      "idempotency-key": key,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json() };
}
/** @param {string} role @param {string} [unit] */
async function role(role, unit = root) {
  await h.db`update profiles set role=${role},org_unit_id=${unit} where user_id=${user}`;
  await h.db`update employee_assignments set role=${role},org_unit_id=${unit} where profile_id=(select id from profiles where user_id=${user})`;
}
/** @param {string} [combination] @param {any} [extra] */
function input(combination = "general", extra = {}) {
  return {
    combination,
    vatBasis: "inclusive",
    salesOrgCode: "1000",
    distributionChannelCode: "10",
    productId: product,
    uom: "PC",
    unitPriceCentavos: 1250,
    source: "sample",
    effectiveFrom: from,
    effectiveTo: to,
    ...(combination === "customer" ? { outletId: outlet } : {}),
    ...(combination === "price_list"
      ? { priceListCode: "SAMPLE-SP317-LIST" }
      : {}),
    ...(combination === "plant" ? { plantCode: "1000" } : {}),
    ...extra,
  };
}
/** @param {string} combination @param {any} [extra] */
async function create(combination, extra = {}) {
  const res = await api("pricing/conditions/create", input(combination, extra));
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.row;
}
/** @param {any} [extra] */
const q = (extra = {}) => ({
  organizationId: "sunpride",
  outletId: outlet,
  productId: product,
  uom: "PC",
  channelKey: "untrusted",
  customerCode: "SAMPLE-SP317-CUSTOMER",
  at,
  ...extra,
});
async function context() {
  return {
    db: h.db,
    actor: await actorFor(h.db, user),
    env: h.env,
    now: at,
    publish: async () => {},
    req: new Request(h.origin),
  };
}
beforeAll(async () => {
  h = await startHarness({
    installers: domainInstallers,
    env: { SAP_MODE: "mock" },
  });
  user = await createUser(
    h,
    "boss@example.com",
    "SAMPLE SP-0317 password only",
  );
  const login = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "boss@example.com",
      password: "SAMPLE SP-0317 password only",
    }),
  });
  expect(login.status).toBe(200);
  cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  await api("org/permissions");
  const actor = await actorFor(h.db, user);
  if (!actor?.orgUnitId) throw new Error("SAMPLE SP-0317 owner scope missing");
  root = actor.orgUnitId;
  const [unit] =
    await h.db`insert into org_units(organization_id,code,name,type_code,status,parent_id,effective_from) values('sunpride','SAMPLE-SP317-AREA','SAMPLE SP-0317 area','region','active',${root},now()-interval '1 day') returning id`;
  area = unit.id;
  const [pc] =
    await h.db`insert into units_of_measure(organization_id,code,name,dimension,decimal_places,active) values('sunpride','PC','SAMPLE SP-0317 piece','count',0,true) returning id`;
  const [cs] =
    await h.db`insert into units_of_measure(organization_id,code,name,dimension,decimal_places,active) values('sunpride','CS','SAMPLE SP-0317 case','count',0,true) returning id`;
  const [p] =
    await h.db`insert into products(organization_id,code,name,category,uom,unit_price,active,base_uom_id,quantity_scale) values('sunpride','SAMPLE-SP317-MATERIAL','SAMPLE SP-0317 material','Sample','PC',0,true,${pc.id},1) returning id`;
  product = p.id;
  await h.db`insert into product_selling_uoms(product_id,ordinal,uom_id) values(${product},0,${cs.id})`;
  await h.db`insert into uom_conversions(organization_id,product_id,from_uom_id,to_uom_id,numerator,denominator,rounding_mode,active,effective_from) values('sunpride',${product},${cs.id},${pc.id},24,1,'exact',true,${new Date(from)})`;
  const [o] =
    await h.db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,channel,created_by) values('sunpride','SAMPLE-SP317-CUSTOMER','SAMPLE SP-0317 customer','active',${root},'legacy-store-channel',${user}) returning id`;
  outlet = o.id;
  await h.db`insert into customer_profiles(outlet_id,sales_org_code,distribution_channel_code,delivering_plant_code,pricing_procedure_code,updated_by) values(${outlet},'1000','10','1000','2',${user})`;
  const [account] =
    await h.db`insert into customers(code,name,channel,territory,credit_limit,active) values('SAMPLE-SP317-CUSTOMER','SAMPLE SP-0317 account','legacy-store-channel','SAMPLE',1000,true) returning id`;
  await h.db`insert into outlet_customer_links(outlet_id,customer_id,source,effective_from,actor_subject,reason) values(${outlet},${account.id},'sample',${new Date(from)},${user},'SAMPLE SP-0317')`;
  const list = await api("pricing/price-lists/create", {
    code: "SAMPLE-SP317-LIST",
    name: "SAMPLE SP-0317 list",
    effectiveFrom: from,
    source: "sample",
  });
  expect(list.status, JSON.stringify(list.body)).toBe(200);
  await h.db`update price_lists set source='sample' where code='SAMPLE-SP317-LIST'`;
  const [sheet] =
    await h.db`insert into call_sheet_accounts(organization_id,outlet_id,revision,header_account_name,updated_by) values('sunpride',${outlet},1,'SAMPLE SP-0317',${user}) returning id`;
  await h.db`insert into call_sheet_account_lines(call_sheet_account_id,ordinal,product_id) values(${sheet.id},0,${product})`;
  configureSap(h.db, h.env);
  const fallback = sampleMaster("condition", "SAMPLE-SP317-FALLBACK", {
    productCode: "SAMPLE-SP317-MATERIAL",
    uom: "PC",
    customerCode: null,
    channelKey: "legacy-store-channel",
    currency: "PHP",
    unitPriceCentavos: 9000,
    taxCode: "SAMPLE",
    taxBasisPoints: 0,
    taxInclusive: true,
    precedence: 10,
    priceListCode: "SAMPLE-FALLBACK",
  });
  fallback.effectiveFrom = from;
  await ingestMaster(h.db, fallback);
}, 120000);
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await role("super_admin");
  await h.db`delete from price_conditions`;
  await h.db`update outlets set status='active',enrolment_status=null where id=${outlet}`;
  await h.db`update customer_profiles set sales_org_code='1000',distribution_channel_code='10',pricing_procedure_code='2',delivering_plant_code='1000',price_list_code='SAMPLE-SP317-LIST' where outlet_id=${outlet}`;
});

test("four levels win in the supplied order, with general before Plant, for both VAT bases", async () => {
  expect(DEFAULT_PRICE_HIERARCHY.order).toEqual([
    "customer",
    "price_list",
    "general",
    "plant",
  ]);
  for (const vat of ["inclusive", "exclusive"]) {
    await h.db`update customer_profiles set pricing_procedure_code=${vat === "inclusive" ? "2" : "1"} where outlet_id=${outlet}`;
    const ids = [];
    for (const [i, k] of DEFAULT_PRICE_HIERARCHY.order.entries())
      ids.push(
        (await create(k, { vatBasis: vat, unitPriceCentavos: 1000 + i * 100 }))
          .id,
      );
    for (const [i, k] of DEFAULT_PRICE_HIERARCHY.order.entries()) {
      const price = await resolvePrice(h.db, q());
      expect(price).toMatchObject({
        conditionId: ids[i],
        combination: k,
        unitPriceCentavos: 1000 + i * 100,
        vatBasis: vat,
        taxInclusive: vat === "inclusive",
        source: "hierarchy_sample",
        priceListId: null,
      });
      expect(price.taxBasisPoints).toBeUndefined();
      expect(price.taxCode).toBeUndefined();
      expect(price.sourceLabel).toContain(
        vat === "exclusive" ? "before VAT" : "VAT inclusive",
      );
      await h.db`delete from price_conditions where id=${ids[i]}`;
    }
    expect((await resolvePrice(h.db, q())).unitPriceCentavos).toBe(9000);
  }
});

test("exact units, date boundaries, replacement and end-date retain history", async () => {
  const original = await create("general", {
    uom: "CS",
    unitPriceCentavos: 2400,
  });
  expect((await resolvePrice(h.db, q())).source).not.toContain("hierarchy");
  expect(
    (await resolvePrice(h.db, q({ uom: "CS", at: from - 1 })))
      .unitPriceCentavos,
  ).toBeNull();
  expect(
    (await resolvePrice(h.db, q({ uom: "CS", at: from }))).unitPriceCentavos,
  ).toBe(2400);
  expect(
    (await resolvePrice(h.db, q({ uom: "CS", at: to }))).unitPriceCentavos,
  ).toBeNull();
  const replacement = await api(
    "pricing/conditions/replace",
    input("general", {
      replaceId: original.id,
      uom: "CS",
      unitPriceCentavos: 2500,
      effectiveFrom: at,
    }),
  );
  expect(replacement.status, JSON.stringify(replacement.body)).toBe(200);
  expect(
    (await resolvePrice(h.db, q({ uom: "CS", at: at - 1 }))).conditionId,
  ).toBe(original.id);
  expect((await resolvePrice(h.db, q({ uom: "CS" }))).unitPriceCentavos).toBe(
    2500,
  );
  const end = await api("pricing/conditions/end", {
    id: replacement.body.row.id,
    effectiveTo: at + 1000,
  });
  expect(end.status).toBe(200);
  expect(
    (await resolvePrice(h.db, q({ uom: "CS", at: at + 1000 })))
      .unitPriceCentavos,
  ).toBeNull();
  const history =
    await h.db`select unit_price_minor,effective_from,effective_to from price_conditions order by effective_from`;
  expect(history).toHaveLength(2);
  expect(Number(history[0].unit_price_minor)).toBe(2400);
  expect(+new Date(history[0].effective_to)).toBe(at);
  const [a] =
    await h.db`select count(*)::int as n from audit_logs where entity_type='price_condition'`;
  expect(a.n).toBeGreaterThanOrEqual(4);
});

test("no profile, unknown procedure, missing list assignment and nonmatching customer keys fall through", async () => {
  await create("price_list");
  await h.db`update customer_profiles set price_list_code=null where outlet_id=${outlet}`;
  expect((await priceHierarchy(h.db, q())).attempts[1].reason).toContain(
    "no price-list",
  );
  expect((await resolvePrice(h.db, q())).unitPriceCentavos).toBe(9000);
  await create("general");
  for (const procedure of [null, "unconfirmed"]) {
    await h.db`update customer_profiles set pricing_procedure_code=${procedure} where outlet_id=${outlet}`;
    expect((await priceHierarchy(h.db, q())).reason).toContain("VAT basis");
    expect((await resolvePrice(h.db, q())).unitPriceCentavos).toBe(9000);
  }
  await h.db`update customer_profiles set pricing_procedure_code='2',distribution_channel_code='20' where outlet_id=${outlet}`;
  expect((await resolvePrice(h.db, q())).unitPriceCentavos).toBe(9000);
  expect((await priceHierarchy(h.db, q({ outletId: null }))).reason).toContain(
    "No customer",
  );
});

test("national admins and operations can maintain; area editors and sales cannot create, replace, end-date, import or assign", async () => {
  for (const r of ["admin", "operations"]) {
    await role(r);
    const start = from + (r === "admin" ? 0 : 1000);
    const created = await create("general", {
      effectiveFrom: start,
      effectiveTo: start + 1000,
    });
    expect(
      (
        await api("pricing/conditions/end", {
          id: created.id,
          effectiveTo: start + 500,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await api("pricing/conditions/import", {
          rows: [
            input("plant", { effectiveFrom: start, effectiveTo: start + 1000 }),
          ],
        })
      ).status,
    ).toBe(200);
  }
  const [row] = await h.db`select id from price_conditions limit 1`;
  for (const [r, unit] of [
    ["admin", area],
    ["operations", area],
    ["sales", root],
    ["viewer", root],
  ]) {
    await role(r, unit);
    for (const [action, body] of [
      ["create", input()],
      ["replace", input("general", { replaceId: row.id })],
      ["end", { id: row.id, effectiveTo: at }],
      ["import", { rows: [input()] }],
      ["assign", { outletId: outlet, priceListCode: null }],
    ]) {
      const denied = await api(`pricing/conditions/${action}`, body);
      expect(
        denied.status,
        `${r}/${unit}/${action}: ${JSON.stringify(denied.body)}`,
      ).toBe(403);
    }
  }
  await role("viewer");
  const list = await api("pricing/conditions");
  expect(list.status).toBe(200);
  expect(list.body.canEdit).toBe(false);
  await role("admin", area);
  expect((await api("pricing/conditions")).status).toBe(403);
  expect(
    (
      await api(
        `pricing/conditions/check?outletId=${outlet}&productId=${product}&uom=PC`,
      )
    ).status,
  ).toBe(403);
});

test("approved reference keys, product unit, overlaps and all-or-nothing imports are enforced", async () => {
  for (const extra of [
    { salesOrgCode: "9999" },
    { distributionChannelCode: "99" },
    { combination: "plant", plantCode: "NOT-A-PLANT" },
    { uom: "UNKNOWN" },
    { unitPriceCentavos: -1 },
    { combination: "general", outletId: outlet },
  ])
    expect(
      (await api("pricing/conditions/create", input("general", extra))).status,
    ).toBe(422);
  expect(
    (
      await api(
        "pricing/conditions/create",
        input("price_list", { priceListCode: "NOT-A-LIST" }),
      )
    ).status,
  ).toBe(422);
  expect(
    (
      await api("pricing/conditions/import", {
        rows: [input(), input("plant", { plantCode: "BAD" })],
      })
    ).status,
  ).toBe(422);
  expect(
    (await h.db`select count(*)::int as n from price_conditions`)[0].n,
  ).toBe(0);
  const imported = await api("pricing/conditions/import", {
    rows: [input("general"), input("plant", { plantCode: " 1000 " })],
  });
  expect(imported.status).toBe(200);
  expect(imported.body.rows[1].plantCode).toBe("1000");
  expect((await api("pricing/conditions/create", input())).status).toBe(422);
  const id = imported.body.rows[0].id;
  expect(
    (
      await api(
        "pricing/conditions/replace",
        input("general", { replaceId: id, effectiveFrom: at, uom: "CS" }),
      )
    ).status,
  ).toBe(422);
  expect((await resolvePrice(h.db, q())).unitPriceCentavos).toBe(1250);
  h.env.SAP_MODE = "real";
  try {
    expect(
      (await api("pricing/conditions/create", input("customer"))).status,
    ).toBe(422);
  } finally {
    h.env.SAP_MODE = "mock";
  }
});

test("office customer price-list assignment can be set, cleared, read back and restored, without changing old prices", async () => {
  await api("pricing/conditions/assign", {
    outletId: outlet,
    priceListCode: null,
  });
  expect(
    (await api(`pricing/conditions/customer?outletId=${outlet}`)).body
      .priceListCode,
  ).toBeNull();
  const key = crypto.randomUUID();
  const saved = await api(
    "pricing/conditions/assign",
    { outletId: outlet, priceListCode: "SAMPLE-SP317-LIST" },
    key,
  );
  expect(saved.status).toBe(200);
  expect(
    (
      await api(
        "pricing/conditions/assign",
        { outletId: outlet, priceListCode: "SAMPLE-SP317-LIST" },
        key,
      )
    ).body,
  ).toEqual(saved.body);
  expect((await readCustomer(h.db, outlet)).priceListCode).toBe(
    "SAMPLE-SP317-LIST",
  );
  expect(
    (
      await api("pricing/conditions/assign", {
        outletId: outlet,
        priceListCode: "BAD",
      })
    ).status,
  ).toBe(422);
  // The upload caller uses the same canonical writer; no enrollment rules are waived.
  const c = await context();
  await h.db`update outlets set status='prospect',enrolment_status='provisional' where id=${outlet}`;
  await tx(h.db, (db) =>
    saveCustomer(
      { ...c, db },
      { customer: { priceListCode: null }, reason: "SAMPLE SP-0317 import" },
      { outletId: outlet, fromUpload: true, saveAsDraft: true },
    ),
  );
  expect((await readCustomer(h.db, outlet)).priceListCode).toBeNull();
  await tx(h.db, (db) =>
    saveCustomer(
      { ...c, db },
      {
        customer: { priceListCode: "SAMPLE-SP317-LIST" },
        reason: "SAMPLE SP-0317 import",
      },
      { outletId: outlet, fromUpload: true, saveAsDraft: true },
    ),
  );
  expect((await readCustomer(h.db, outlet)).priceListCode).toBe(
    "SAMPLE-SP317-LIST",
  );
  const [assignmentAudit] =
    await h.db`select details from audit_logs where entity_id=${outlet} and action='customer.update' and details like '%priceListCode%' order by created_at desc limit 1`;
  expect(JSON.parse(assignmentAudit.details).changes).toContainEqual({
    field: "priceListCode",
    label: "Customer price list",
    before: null,
    after: "SAMPLE-SP317-LIST",
  });
  await tx(h.db, (db) =>
    saveCustomer(
      { ...c, db },
      { customer: {}, reason: "SAMPLE SP-0317 old request" },
      { outletId: outlet, saveAsDraft: true },
    ),
  );
  expect((await readCustomer(h.db, outlet)).priceListCode).toBe(
    "SAMPLE-SP317-LIST",
  );
});

test("Check a price explains the order and every match, and filters return the exact conditions", async () => {
  const general = await create("general"),
    plant = await create("plant");
  const checked = await api(
    `pricing/conditions/check?outletId=${outlet}&productId=${product}&uom=PC&at=${at}`,
  );
  expect(checked.status, JSON.stringify(checked.body)).toBe(200);
  expect(
    checked.body.attempts.map((/** @type {any} */ a) => a.combination),
  ).toEqual(DEFAULT_PRICE_HIERARCHY.order);
  expect(checked.body.attempts[2].matched).toBe(true);
  expect(checked.body.attempts[3].reason).toContain("higher");
  expect(checked.body.applied.conditionId).toBe(general.id);
  const filtered = await api(
    `pricing/conditions?vatBasis=inclusive&combination=plant&salesOrgCode=1000&distributionChannelCode=10&productId=${product}&at=${at}`,
  );
  expect(filtered.body.rows.map((/** @type {any} */ r) => r.id)).toEqual([
    plant.id,
  ]);
  const [p] =
    await h.db`select change_seq from price_conditions where id=${general.id}`;
  await api("pricing/conditions/end", { id: general.id, effectiveTo: at + 1 });
  expect(
    Number(
      (
        await h.db`select change_seq from price_conditions where id=${general.id}`
      )[0].change_seq,
    ),
  ).toBeGreaterThan(Number(p.change_seq));
});

test("price checker follows the dated accounting link rather than treating the store code as its account code", async () => {
  const alias = "SAMPLE-SP317-ACCOUNT-ALIAS";
  const specific = sampleMaster("condition", "SAMPLE-SP317-ALIASED-FALLBACK", {
    productCode: "SAMPLE-SP317-MATERIAL",
    uom: "PC",
    customerCode: alias,
    channelKey: "legacy-store-channel",
    currency: "PHP",
    unitPriceCentavos: 8500,
    taxCode: "SAMPLE",
    taxBasisPoints: 0,
    taxInclusive: true,
    precedence: 10,
    priceListCode: "SAMPLE-ACCOUNT-FALLBACK",
  });
  specific.effectiveFrom = from;
  await ingestMaster(h.db, specific);
  await h.db`update customers set code=${alias} where code='SAMPLE-SP317-CUSTOMER'`;
  try {
    const checked = await api(
      `pricing/conditions/check?outletId=${outlet}&productId=${product}&uom=PC&at=${at}`,
    );
    expect(checked.status, JSON.stringify(checked.body)).toBe(200);
    expect(checked.body.applied.unitPriceCentavos).toBe(8500);
    expect(checked.body.applied).toEqual(
      await resolvePrice(h.db, q({ customerCode: alias })),
    );
  } finally {
    await h.db`update customers set code='SAMPLE-SP317-CUSTOMER' where code=${alias}`;
  }
});

test("web and quantity-only Field orders use the shared price; exclusive totals never certify credit or approve as gross", async () => {
  await create("customer", { vatBasis: "exclusive", unitPriceCentavos: 1000 });
  await h.db`update customer_profiles set pricing_procedure_code='1' where outlet_id=${outlet}`;
  const price = await quote(await context(), {
    outletId: outlet,
    customerCode: "SAMPLE-SP317-CUSTOMER",
    at,
    lines: [{ productId: product, uom: "PC", quantity: 2 }],
  });
  expect(price.lines[0].unitPriceCentavos).toBe(1000);
  expect(price.totalCentavos).toBe(2000);
  expect(price.credit.status).toBe("unknown");
  expect(price.requiresVatCalculation).toBe(true);
  const order = await api("orders/create", {
    customerCode: "SAMPLE-SP317-CUSTOMER",
    outletId: outlet,
    at,
    lines: [{ productId: product, uom: "PC", quantity: 2 }],
  });
  expect(order.status, JSON.stringify(order.body)).toBe(200);
  const [row] = await h.db`select * from orders where id=${order.body.id}`;
  expect(row.pricing_snapshot.lines[0].vatBasis).toBe("exclusive");
  const approval = await api("orders/transition", {
    id: row.id,
    status: "approved",
    reason: "SAMPLE SP-0317 approval",
  });
  expect(approval.status).toBe(422);
  expect(approval.body.error.message).toContain("VAT");
});

test("unchanged Van projection skips hierarchy-only prices instead of inventing fiscal tax facts", async () => {
  const c = await context();
  if (!c.actor) throw new Error("Missing sample actor");
  const deviceId = await registerDevice(h, {
    profileId: c.actor.profileId,
    orgUnitId: root,
    app: "van-android",
    key: await deviceKey(),
  });
  await h.db`update registered_devices set bound_subject=${c.actor.subject},credential_id=${crypto.randomUUID()},bound_at=now() where id=${deviceId}`;
  await recordDeviceAssessment(
    h.db,
    { id: deviceId },
    { rooted: false, tampered: false },
  ); // Simulated OS report, not handset attestation.
  const locations = [];
  for (const type of ["warehouse", "truck"]) {
    const [l] =
      await h.db`insert into inventory_locations(organization_id,org_unit_id,site_code,code,name,type,active,allows_picking,allows_receiving,allows_sale,allows_production)
      values('sunpride',${root},'SAMPLE',${"SAMPLE-SP317-" + type},'SAMPLE SP-0317 location',${type},true,true,true,true,false) returning id`;
    locations.push(l.id);
  }
  const [vehicle] =
    await h.db`insert into vehicles(organization_id,org_unit_id,vehicle_code,plate_number,truck_location_id,home_location_id,status,created_by)
    values('sunpride',${root},'SAMPLE-SP317-VAN','SAMPLE',${locations[1]},${locations[0]},'active',${user}) returning id`;
  const date = new Date(at + 8 * 3600000).toISOString().slice(0, 10);
  await h.db`insert into van_trips(organization_id,org_unit_id,trip_number,vehicle_id,truck_location_id,source_location_id,service_date,salesperson_profile_id,salesperson_subject,status,created_by)
    values('sunpride',${root},'SAMPLE-SP317-TRIP',${vehicle.id},${locations[1]},${locations[0]},${date},${c.actor.profileId},${c.actor.subject},'active',${user})`;
  await h.db`insert into inventory_balances(product_code,warehouse_code,on_hand,reserved,available,as_of,organization_id,product_id,location_id,physical_base,available_base,damaged_base)
    values('SAMPLE-SP317-MATERIAL','SAMPLE-SP317-truck',1,0,1,now(),'sunpride',${product},${locations[1]},1,1,0)`;
  const ctx = {
    ...c,
    device: { id: deviceId },
    params: { serviceDate: date, schemeEngine: 1 },
  };
  const before = await vanBundle(ctx, h.env);
  expect(before.priceLines).toHaveLength(1);
  await create("general");
  /** @type {any} */ const after = await vanBundle(ctx, h.env);
  expect(after.products).toEqual(before.products);
  expect(after.priceLines).toEqual([]);
  expect(after.policy.fiscal.taxQuotes).toEqual([]);
  expect(after.customers[0].priceListId).toBeNull();
  expect(after.policy.schemes.outlets[0].prices).toEqual([]);
});

test("real Field projection exports additive source facts, unchanged priceLines and well-formed list; timed changes fence the manifest", async () => {
  const row = await create("general");
  /** @type {Map<string,any>} */ const registry = new Map();
  installProjections({
    registerProjection: (
      /** @type {string} */ key,
      /** @type {any} */ handler,
    ) => registry.set(key, handler),
  });
  /** @type {any} */ const c = {
    ...(await context()),
    app: "field-android",
    device: { id: crypto.randomUUID() },
    scope: { orgUnitIds: [root] },
    params: {
      dayFrom: new Date(at + 8 * 3600000).toISOString().slice(0, 10),
      schemeEngine: 1,
    },
    limit: 1000,
    state: null,
  };
  const result = await registry.get("field.bundle").snapshot(c);
  const terms = result.data.orderTerms.find(
    (/** @type {any} */ t) => t.outletId === outlet,
  );
  expect(terms.priceList.name).toBe("Price conditions");
  expect(terms.priceList.sample).toBe(true);
  expect(terms.lines[0]).toEqual({
    productId: product,
    uom: "PC",
    unitPriceMinor: 1250,
  });
  expect(terms.schemes.prices[0]).toMatchObject({
    conditionId: row.id,
    vatBasis: "inclusive",
    combination: "general",
    sourceLabel: "Sample · Material price · VAT inclusive",
  });
  await checkDayManifest(c);
  await expect(checkDayManifest({ ...c, now: to + 1 })).rejects.toThrow();
});
