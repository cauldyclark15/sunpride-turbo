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
import { resolvePrice, creditCheck } from "../src/domains/orders/pricing.js";
import {
  priceHierarchy,
  PRICE_HIERARCHY,
  conditionTax,
} from "../src/domains/orders/price-hierarchy.js";
import { VAT_POLICY, vatRateAt } from "../src/domains/orders/vat-policy.js";
import { invoiceTaxSnapshot } from "../src/domains/fiscal/taxes.js";
import {
  saveRegistration,
  createSeries,
  allocateDocumentNumber,
} from "../src/domains/fiscal/series.js";
import { invoiceForSale } from "../src/domains/fiscal/transactions.js";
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
import { CONDITION_HEADERS } from "@sunpride/import-templates/price-conditions";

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
  await h.db`update products set vat_exempt=false where id=${product}`;
  await h.db`update outlets set status='active',enrolment_status=null where id=${outlet}`;
  await h.db`update customer_profiles set sales_org_code='1000',distribution_channel_code='10',pricing_procedure_code='2',delivering_plant_code='1000',price_list_code='SAMPLE-SP317-LIST' where outlet_id=${outlet}`;
});

/** SP-0351 CSV examples use existing, explicitly sample-only authorities. */
/** @param {Record<string,string>[]} [overrides] */
function uploadCsv(overrides = []) {
  /** @type {Record<string,string>[]} */
  const rows = overrides.length
    ? overrides
    : ["inclusive", "exclusive"].flatMap((vat) =>
        ["customer", "price_list", "material", "plant"].map((level) => ({
          level,
          vat_basis: vat,
        })),
      );
  return (
    CONDITION_HEADERS.join(",") +
    "\n" +
    rows
      .map((extra) => {
        const level = extra.level ?? "material";
        /** @type {Record<string,string>} */
        const values = {
          level,
          vat_basis: "inclusive",
          sales_org_code: "1000",
          distribution_channel_code: "10",
          customer_code: level === "customer" ? "SAMPLE-SP317-CUSTOMER" : "",
          price_list_code: level === "price_list" ? "SAMPLE-SP317-LIST" : "",
          material_code: "SAMPLE-SP317-MATERIAL",
          plant_code: level === "plant" ? "1000" : "",
          unit: "PC",
          price_pesos: "12.50",
          effective_from: "2026-12-01",
          effective_to: "2027-01-01",
          source: "sample",
          ...extra,
        };
        return CONDITION_HEADERS.map((k) => values[k]).join(",");
      })
      .join("\n")
  );
}
async function uploadCounts() {
  return {
    prices: (await h.db`select count(*)::int as n from price_conditions`)[0].n,
    audits: (await h.db`select count(*)::int as n from audit_logs`)[0].n,
    creates: (
      await h.db`select count(*)::int as n from audit_logs where action='price_condition.created'`
    )[0].n,
    changes: (await h.db`select count(*)::int as n from change_log`)[0].n,
    commands: (await h.db`select count(*)::int as n from orders_commands`)[0].n,
  };
}
test("SP-0351 checks every CSV row without writes, uploads all four levels and VAT bases, and safely replays exact files", async () => {
  const csv = uploadCsv();
  const before = await uploadCounts();
  const preview = await api("pricing/conditions/upload-preview", { csv });
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  expect(preview.body).toMatchObject({
    ok: true,
    total: 8,
    imported: 0,
    fileErrors: [],
  });
  expect(preview.body.rows.map((/** @type {any} */ r) => r.rowNumber)).toEqual([
    2, 3, 4, 5, 6, 7, 8, 9,
  ]);
  expect(await uploadCounts()).toEqual(before);
  const result = await api("pricing/conditions/upload", { csv });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(result.body).toMatchObject({ ok: true, total: 8, imported: 8 });
  const saved = await uploadCounts();
  expect(saved.prices).toBe(8);
  // The shared index now also records the underlying source-row changes.
  // Count the business event separately, retaining full-log no-write/replay checks.
  expect(saved.creates - before.creates).toBe(8);
  expect(saved.audits - before.audits).toBe(24);
  expect((await api("pricing/conditions/upload", { csv })).body).toEqual(
    result.body,
  );
  expect(await uploadCounts()).toEqual(saved);
  /** @type {any[]} */
  const rows = await h.db`select * from price_conditions`;
  expect(new Set(rows.map((r) => `${r.combination}:${r.vat_basis}`)).size).toBe(
    8,
  );
  expect(
    rows.every(
      (r) =>
        Number(r.unit_price_minor) === 1250 &&
        +new Date(r.effective_from) === Date.parse("2026-12-01T00:00:00+08:00"),
    ),
  ).toBe(true);
  const check = await api(
    `pricing/conditions/check?outletId=${outlet}&productId=${product}&uom=PC&at=${Date.parse("2026-12-15T00:00:00+08:00")}`,
  );
  expect(check.status).toBe(200);
  expect(check.body.applied).toMatchObject({
    combination: "customer",
    unitPriceCentavos: 1250,
  });
});
test("SP-0351 reports multiple bad rows, within-file overlaps and stale previews without partial price/audit writes", async () => {
  const csv = uploadCsv([
    { level: "material" },
    { level: "plant", plant_code: "MISSING" },
    { level: "customer", customer_code: "MISSING" },
    { level: "material" },
    { level: "material", price_pesos: "12.501" },
    { level: "material", effective_from: "2026-02-30" },
    { level: "material", unit: "MISSING" },
  ]);
  const before = await uploadCounts();
  const preview = await api("pricing/conditions/upload-preview", { csv });
  expect(preview.body.rows.map((/** @type {any} */ r) => r.status)).toEqual([
    "ready",
    "fix",
    "fix",
    "fix",
    "fix",
    "fix",
    "fix",
  ]);
  expect(preview.body.rows[3].message).toContain("already covers");
  expect(preview.body.rows[4].message).toContain("pesos");
  expect(preview.body.rows[5].message).toContain("date");
  const refused = await api("pricing/conditions/upload", { csv });
  expect(refused.status).toBe(422);
  expect(refused.body.error.details.report).toMatchObject({
    ok: false,
    imported: 0,
    total: 7,
  });
  expect(await uploadCounts()).toEqual(before);
  const good = uploadCsv([{ level: "material" }]);
  expect(
    (await api("pricing/conditions/upload-preview", { csv: good })).body.ok,
  ).toBe(true);
  await create("general", {
    effectiveFrom: Date.parse("2026-12-01T00:00:00+08:00"),
    effectiveTo: null,
  });
  const stale = await api("pricing/conditions/upload", { csv: good });
  expect(stale.status).toBe(422);
  expect(stale.body.error.details.report.rows[0].message).toContain(
    "already covers",
  );
  expect((await uploadCounts()).prices).toBe(1);
});
test("SP-0351 rejects bad headers, extra or missing cells, empty/oversized files and reauthorizes previews and replay", async () => {
  for (const csv of [
    "level,material_code\nmaterial,SAMPLE",
    CONDITION_HEADERS.join(","),
    uploadCsv().replace("source\n", "source,other\n"),
  ]) {
    const response = await api("pricing/conditions/upload-preview", { csv });
    expect(response.body.ok).toBe(false);
    expect(response.body.fileErrors.length).toBeGreaterThan(0);
  }
  const csv = uploadCsv([{ level: "material" }]);
  expect((await api("pricing/conditions/upload", { csv })).status).toBe(200);
  await role("analyst");
  expect((await api("pricing/conditions/upload-preview", { csv })).status).toBe(
    403,
  );
  expect((await api("pricing/conditions/upload", { csv })).status).toBe(403);
  await role("admin", area);
  expect((await api("pricing/conditions/upload", { csv })).status).toBe(403);
  await role("admin");
  h.env.SAP_MODE = "live";
  try {
    expect(
      (await api("pricing/conditions/upload-preview", { csv })).status,
    ).not.toBe(200);
  } finally {
    h.env.SAP_MODE = "mock";
  }
});

test("four levels win in the confirmed order, with general before Plant, for both VAT bases, exempt and not", async () => {
  expect(PRICE_HIERARCHY.order).toEqual([
    "customer",
    "price_list",
    "general",
    "plant",
  ]);
  for (const exempt of [false, true]) {
    await h.db`update products set vat_exempt=${exempt} where id=${product}`;
    for (const vat of ["inclusive", "exclusive"]) {
      await h.db`delete from price_conditions`;
      await h.db`update customer_profiles set pricing_procedure_code=${vat === "inclusive" ? "2" : "1"} where outlet_id=${outlet}`;
      const ids = [];
      for (const [i, k] of PRICE_HIERARCHY.order.entries())
        ids.push(
          (
            await create(k, {
              vatBasis: vat,
              unitPriceCentavos: 1000 + i * 100,
            })
          ).id,
        );
      for (const [i, k] of PRICE_HIERARCHY.order.entries()) {
        const amount = 1000 + i * 100;
        // 12% half-up per unit: 1000→120, 1100→132, 1200→144, 1300→156.
        const vatAdded =
          vat === "exclusive" && !exempt ? (amount * 12) / 100 : 0;
        const price = await resolvePrice(h.db, q());
        expect(price).toMatchObject({
          conditionId: ids[i],
          combination: k,
          unitPriceCentavos: amount + vatAdded,
          sourceUnitPriceCentavos: amount,
          vatBasis: vat,
          vatExempt: exempt,
          grossKnown: true,
          taxInclusive: true,
          sourceTaxInclusive: vat === "inclusive",
          taxTreatment: exempt ? "exempt" : "vatable",
          taxBasisPoints: exempt ? 0 : 1200,
          taxCode: exempt ? VAT_POLICY.exemptTaxCode : VAT_POLICY.taxCode,
          source: "hierarchy_sample",
          priceListId: null,
        });
        expect(price.unitVatCentavos).toBe(
          exempt
            ? 0
            : vat === "exclusive"
              ? vatAdded
              : amount - Math.round((amount * 100) / 112),
        );
        expect(price.sourceLabel).toContain(
          exempt
            ? "VAT exempt"
            : vat === "exclusive"
              ? "before VAT + 12% VAT"
              : "VAT inclusive",
        );
        if (vat === "exclusive")
          expect(price.sourceLabel).toContain("before VAT");
        await h.db`delete from price_conditions where id=${ids[i]}`;
      }
      expect((await resolvePrice(h.db, q())).unitPriceCentavos).toBe(9000);
    }
  }
});

test("12% is one dated governed rate with half-up centavo rounding; a date without a rate keeps the old safety refusal", async () => {
  expect(VAT_POLICY.rates).toHaveLength(1);
  expect(VAT_POLICY.rates[0].rateBasisPoints).toBe(1200);
  expect(vatRateAt(at)).toBe(1200);
  expect(vatRateAt(Date.parse("2000-01-01T00:00:00+08:00"))).toBeNull();
  const ex = (/** @type {number} */ amount, exempt = false, when = at) =>
    conditionTax({ amount, vatBasis: "exclusive", exempt, at: when });
  // 0.48 rounds down, 0.60 up, 125.04 down, 1.08 down; exempt adds nothing.
  for (const [net, vat] of [
    [4, 0],
    [5, 1],
    [1042, 125],
    [9, 1],
    [1250, 150],
    [0, 0],
  ]) {
    expect(ex(net)).toMatchObject({
      unitPriceCentavos: net + vat,
      unitVatCentavos: vat,
      grossKnown: true,
      taxTreatment: "vatable",
      taxBasisPoints: 1200,
    });
    expect(ex(net, true)).toMatchObject({
      unitPriceCentavos: net,
      unitVatCentavos: 0,
      taxTreatment: "exempt",
      taxBasisPoints: 0,
    });
  }
  // Inclusive: unchanged gross, VAT portion derived 12/112 exactly as receipts do.
  expect(
    conditionTax({ amount: 1120, vatBasis: "inclusive", exempt: false, at }),
  ).toMatchObject({ unitPriceCentavos: 1120, unitVatCentavos: 120 });
  const old = ex(1000, false, Date.parse("2000-01-01T00:00:00+08:00"));
  expect(old).toMatchObject({
    unitPriceCentavos: 1000,
    grossKnown: false,
    taxTreatment: null,
  });
  // A quote dated before any governed rate is still captured but never certified.
  await create("general", {
    vatBasis: "exclusive",
    effectiveFrom: Date.parse("1999-01-01T00:00:00+08:00"),
    effectiveTo: to,
  });
  await h.db`update customer_profiles set pricing_procedure_code='1' where outlet_id=${outlet}`;
  const early = await quote(await context(), {
    outletId: outlet,
    customerCode: "SAMPLE-SP317-CUSTOMER",
    at: Date.parse("2000-01-01T00:00:00+08:00"),
    lines: [{ productId: product, uom: "PC", quantity: 1 }],
  });
  expect(early.requiresVatCalculation).toBe(true);
  expect(early.credit.status).toBe("unknown");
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
    expect((await priceHierarchy(h.db, q())).reason).toContain(
      "pricing procedure",
    );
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
    for (const vatExempt of [true, false]) {
      const marked = await api("pricing/conditions/vat-exempt", {
        productId: product,
        vatExempt,
      });
      expect(marked.status, JSON.stringify(marked.body)).toBe(200);
      const listed = await api("pricing/conditions/vat-exempt");
      expect(
        listed.body.rows.some((/** @type {any} */ r) => r.id === product),
      ).toBe(vatExempt);
      expect(listed.body.canEdit).toBe(true);
    }
  }
  const [exemptAudit] =
    await h.db`select count(*)::int as n from audit_logs where action='product.vat_exempt' and entity_id=${product}`;
  expect(exemptAudit.n).toBe(4);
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
      ["vat-exempt", { productId: product, vatExempt: true }],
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
  const exemptList = await api("pricing/conditions/vat-exempt");
  expect(exemptList.status).toBe(200);
  expect(exemptList.body.canEdit).toBe(false);
  expect(
    (await h.db`select vat_exempt from products where id=${product}`)[0]
      .vat_exempt,
  ).toBe(false);
  await role("admin", area);
  expect((await api("pricing/conditions")).status).toBe(403);
  expect((await api("pricing/conditions/vat-exempt")).status).toBe(403);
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
  ).toEqual(PRICE_HIERARCHY.order);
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

test("exclusive orders count their gross (net + 12%, exempt none) for credit and approval; orders saved earlier are never rewritten", async () => {
  await create("customer", { vatBasis: "exclusive", unitPriceCentavos: 1000 });
  await h.db`update customer_profiles set pricing_procedure_code='1' where outlet_id=${outlet}`;
  const line = [{ productId: product, uom: "PC", quantity: 2 }];
  const price = await quote(await context(), {
    outletId: outlet,
    customerCode: "SAMPLE-SP317-CUSTOMER",
    at,
    lines: line,
  });
  expect(price.lines[0].unitPriceCentavos).toBe(1120);
  expect(price.lines[0].sourceUnitPriceCentavos).toBe(1000);
  expect(price.totalCentavos).toBe(2240);
  expect(price.requiresVatCalculation).toBeUndefined();
  expect(price.credit).toEqual(
    await creditCheck(h.db, {
      customerCode: "SAMPLE-SP317-CUSTOMER",
      addCentavos: 2240,
    }),
  );
  await h.db`update products set vat_exempt=true where id=${product}`;
  const exempt = await quote(await context(), {
    outletId: outlet,
    customerCode: "SAMPLE-SP317-CUSTOMER",
    at,
    lines: line,
  });
  expect(exempt.totalCentavos).toBe(2000);
  expect(exempt.lines[0]).toMatchObject({
    taxTreatment: "exempt",
    taxBasisPoints: 0,
    unitVatCentavos: 0,
  });
  await h.db`update products set vat_exempt=false where id=${product}`;
  const order = await api("orders/create", {
    customerCode: "SAMPLE-SP317-CUSTOMER",
    outletId: outlet,
    at,
    lines: line,
  });
  expect(order.status, JSON.stringify(order.body)).toBe(200);
  const [row] = await h.db`select * from orders where id=${order.body.id}`;
  expect(row.pricing_snapshot.lines[0]).toMatchObject({
    vatBasis: "exclusive",
    grossKnown: true,
    unitPriceCentavos: 1120,
  });
  expect(row.pricing_snapshot.requiresVatCalculation).toBeUndefined();
  expect(Number(row.total_centavos)).toBe(2240);
  const approval = await api("orders/transition", {
    id: row.id,
    status: "approved",
    reason: "SAMPLE SP-0317 approval",
  });
  expect(JSON.stringify(approval.body)).not.toContain("before-VAT");
  expect(JSON.stringify(approval.body)).not.toContain("price_unknown");
  // An order saved under the old before-VAT handling keeps its frozen amounts and stays held.
  const legacy = await api("orders/create", {
    customerCode: "SAMPLE-SP317-CUSTOMER",
    outletId: outlet,
    at,
    lines: line,
  });
  await h.db`update orders set pricing_snapshot=jsonb_set(pricing_snapshot,'{requiresVatCalculation}','true'::jsonb) where id=${legacy.body.id}`;
  const [frozen] =
    await h.db`select total_centavos,pricing_snapshot from orders where id=${legacy.body.id}`;
  const held = await api("orders/transition", {
    id: legacy.body.id,
    status: "approved",
    reason: "SAMPLE SP-0317 approval",
  });
  expect(held.status).toBe(422);
  expect(held.body.error.message).toContain("corrected order");
  const [after] =
    await h.db`select total_centavos,pricing_snapshot from orders where id=${legacy.body.id}`;
  expect(after).toEqual(frozen);
});

test("Van uses the same prices: projection, receipt source, 12%/exempt tax quotes and the issued fiscal record", async () => {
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
  const [trip] =
    await h.db`insert into van_trips(organization_id,org_unit_id,trip_number,vehicle_id,truck_location_id,source_location_id,service_date,salesperson_profile_id,salesperson_subject,status,created_by)
    values('sunpride',${root},'SAMPLE-SP317-TRIP',${vehicle.id},${locations[1]},${locations[0]},${date},${c.actor.profileId},${c.actor.subject},'active',${user}) returning *`;
  const [pc] =
    await h.db`select id from units_of_measure where organization_id='sunpride' and code='PC'`;
  const [exemptProduct] =
    await h.db`insert into products(organization_id,code,name,category,uom,unit_price,active,base_uom_id,quantity_scale) values('sunpride','SAMPLE-SP317-EXEMPT','SAMPLE SP-0317 VAT-exempt material','Sample','PC',0,true,${pc.id},1) returning id`;
  for (const [code, id] of [
    ["SAMPLE-SP317-MATERIAL", product],
    ["SAMPLE-SP317-EXEMPT", exemptProduct.id],
  ])
    await h.db`insert into inventory_balances(product_code,warehouse_code,on_hand,reserved,available,as_of,organization_id,product_id,location_id,physical_base,available_base,damaged_base)
    values(${code},'SAMPLE-SP317-truck',9,0,9,now(),'sunpride',${id},${locations[1]},9,9,0)`;
  const marked = await api("pricing/conditions/vat-exempt", {
    productId: exemptProduct.id,
    vatExempt: true,
  });
  expect(marked.status, JSON.stringify(marked.body)).toBe(200);
  const ctx = {
    ...c,
    device: { id: deviceId },
    params: { serviceDate: date, schemeEngine: 1 },
  };
  // Exclusive customer: ₱12.50 before VAT + 12% = ₱14.00; exempt ₱10.00 has no VAT.
  await h.db`update customer_profiles set pricing_procedure_code='1' where outlet_id=${outlet}`;
  const taxed = await create("general", {
    vatBasis: "exclusive",
    unitPriceCentavos: 1250,
  });
  const free = await create("general", {
    vatBasis: "exclusive",
    unitPriceCentavos: 1000,
    productId: exemptProduct.id,
  });
  /** @type {any} */ const b = await vanBundle(ctx, h.env);
  const byProduct = (/** @type {any[]} */ rows) =>
    Object.fromEntries(rows.map((r) => [r.productId, r]));
  const lines = byProduct(b.priceLines),
    quotes = byProduct(b.policy.fiscal.taxQuotes);
  expect(lines[product]).toMatchObject({
    unitPriceMinor: "1400",
    priceListCode: "Sample · Material price",
  });
  expect(lines[exemptProduct.id]).toMatchObject({
    unitPriceMinor: "1000",
    priceListCode: "Sample · Material price",
  });
  // The frozen Van/Field codecs accept exactly these priceLine keys (≤40-character code).
  for (const l of b.priceLines) {
    expect(Object.keys(l).sort()).toEqual(
      [
        "currency",
        "effectiveFrom",
        "effectiveTo",
        "priceListCode",
        "priceListId",
        "productId",
        "uomCode",
        "unitPriceMinor",
      ].sort(),
    );
    expect(l.priceListCode.length).toBeLessThanOrEqual(40);
  }
  expect(b.customers[0].priceListId).toBe(lines[product].priceListId);
  expect(quotes[product]).toMatchObject({
    treatment: "vatable",
    taxCode: "VAT12",
    taxBasisPoints: 1200,
    sourceTaxInclusive: false,
    sourceNetUnitMinor: "1250",
    sourceSellingUnitMinor: "1400",
    sourceKey: taxed.id,
  });
  expect(quotes[exemptProduct.id]).toMatchObject({
    treatment: "exempt",
    taxCode: "VAT-EXEMPT",
    taxBasisPoints: 0,
    sourceKey: free.id,
  });
  expect(byProduct(b.policy.schemes.outlets[0].prices)[product]).toMatchObject({
    unitPriceCentavos: 1400,
    vatBasis: "exclusive",
    grossKnown: true,
    netUnitCentavos: 1250,
    vatRateBasisPoints: 1200,
  });
  // Receipt lines are built exactly as the Van sale writer does (resolvePrice → quoted line).
  /** @type {any[]} */ const receiptLines = [];
  for (const [id, qty] of [
    [product, 3n],
    [exemptProduct.id, 2n],
  ]) {
    const price = await resolvePrice(h.db, { ...q(), productId: id, at });
    const gross = BigInt(Number(price.unitPriceCentavos)) * qty;
    receiptLines.push({
      productId: id,
      quantityBase: String(qty),
      unitPriceMinor: String(price.unitPriceCentavos),
      grossMinor: String(gross),
      discountMinor: "0",
      totalMinor: String(gross),
      priceListId: price.priceListId,
      priceSource: price.source,
      priceConditionId: price.conditionId,
      priceCombination: price.combination,
      priceVatBasis: price.vatBasis,
      priceSourceLabel: price.sourceLabel,
      taxCode: price.taxCode ?? null,
      taxBasisPoints: price.taxBasisPoints ?? null,
      taxTreatment: price.taxTreatment ?? null,
      sourceTaxInclusive: price.sourceTaxInclusive ?? null,
      sourceNetUnitMinor: String(price.sourceUnitPriceCentavos),
      sourceSellingUnitMinor: String(price.unitPriceCentavos),
      taxInclusive: price.taxInclusive ?? null,
      sapConditionKey: price.sapKey ?? null,
      sapConditionVersion: price.sapVersion ?? null,
    });
  }
  const tax = invoiceTaxSnapshot(receiptLines, "6200");
  // Same numbers as the Field Android HierarchyPriceTaxTest (first two lines).
  expect(tax).toMatchObject({
    totalMinor: "6200",
    vatableSalesMinor: "3750",
    vatMinor: "450",
    vatExemptMinor: "2000",
    rateBasisPoints: 1200,
  });
  expect(tax.lines[1]).toMatchObject({
    treatment: "exempt",
    rateBasisPoints: 0,
    vatMinor: "0",
  });
  expect(tax.lines.map((/** @type {any} */ l) => l.sourceKey)).toEqual([
    taxed.id,
    free.id,
  ]);
  // Issue the sales invoice: the fiscal record keeps the tax split and the price source.
  // Isolated test database only: the branch is marked sample so a sample (unfiled) series is allowed.
  await h.db`insert into sample_data_rows(batch,table_name,row_id,key) values('sp317','org_units',${root},'SAMPLE SP-0317')`;
  const reg = await tx(h.db, (db) =>
    saveRegistration(db, c.actor, {
      orgUnitId: root,
      entityName: "SAMPLE",
      branchName: "SAMPLE",
      tin: "SAMPLE",
      address: "SAMPLE",
      documentType: "sales_invoice",
      status: "sample_not_filed",
      effectiveFrom: "2026-01-01T00:00:00Z",
    }),
  );
  const series = await tx(h.db, (db) =>
    createSeries(db, c.actor, {
      registrationId: reg.id,
      prefix: "SAMPLE-SP317",
      firstSerial: "3170",
      lastSerial: "3171",
      effectiveFrom: "2026-01-01T00:00:00Z",
    }),
  );
  const range = await tx(h.db, (db) =>
    allocateDocumentNumber(db, {
      actor: c.actor,
      deviceId,
      seriesId: series.id,
      requestKey: crypto.randomUUID(),
      count: 1,
    }),
  );
  const document = await tx(h.db, (db) =>
    invoiceForSale(
      db,
      c.actor,
      trip,
      {
        saleId: crypto.randomUUID(),
        deviceTime: at,
        fiscal: { allocationId: range.allocationId, serial: "3170", tax },
      },
      { totalMinor: "6200", lines: receiptLines },
      deviceId,
    ),
  );
  const [stored] =
    await h.db`select snapshot from fiscal_documents where id=${document.id}`;
  expect(stored.snapshot.tax).toEqual(tax);
  expect(stored.snapshot.lines[0]).toMatchObject({
    priceSource: "hierarchy_sample",
    priceConditionId: taxed.id,
    priceSourceLabel: "Sample · Material price · ₱12.50 before VAT + 12% VAT",
  });
  // Inclusive customer: the amount is used as entered and the VAT portion is derived.
  await h.db`update customer_profiles set pricing_procedure_code='2' where outlet_id=${outlet}`;
  await create("general", { vatBasis: "inclusive", unitPriceCentavos: 1120 });
  /** @type {any} */ const inclusive = await vanBundle(ctx, h.env);
  expect(byProduct(inclusive.priceLines)[product].unitPriceMinor).toBe("1120");
  expect(byProduct(inclusive.policy.fiscal.taxQuotes)[product]).toMatchObject({
    treatment: "vatable",
    taxBasisPoints: 1200,
    sourceTaxInclusive: true,
  });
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
    grossKnown: true,
    netUnitCentavos: null,
    vatRateBasisPoints: 1200,
  });
  await checkDayManifest(c);
  await expect(checkDayManifest({ ...c, now: to + 1 })).rejects.toThrow();
  // Exclusive customer: the old line DTO keeps its keys but now carries the gross,
  // and the new condition fences the earlier phone snapshot.
  await h.db`update customer_profiles set pricing_procedure_code='1' where outlet_id=${outlet}`;
  const exclusive = await create("general", { vatBasis: "exclusive" });
  await expect(checkDayManifest(c)).rejects.toThrow();
  const c2 = { ...c, device: { id: crypto.randomUUID() } };
  const again = (
    await registry.get("field.bundle").snapshot(c2)
  ).data.orderTerms.find((/** @type {any} */ t) => t.outletId === outlet);
  expect(again.lines[0]).toEqual({
    productId: product,
    uom: "PC",
    unitPriceMinor: 1400,
  });
  expect(again.schemes.prices[0]).toMatchObject({
    conditionId: exclusive.id,
    vatBasis: "exclusive",
    unitPriceCentavos: 1400,
    grossKnown: true,
    vatExempt: false,
    netUnitCentavos: 1250,
    vatRateBasisPoints: 1200,
    sourceLabel: "Sample · Material price · ₱12.50 before VAT + 12% VAT",
  });
  // Marking the material VAT exempt changes its gross, so the phone snapshot is fenced too.
  await checkDayManifest(c2);
  expect(
    (
      await api("pricing/conditions/vat-exempt", {
        productId: product,
        vatExempt: true,
      })
    ).status,
  ).toBe(200);
  await expect(checkDayManifest(c2)).rejects.toThrow();
});
