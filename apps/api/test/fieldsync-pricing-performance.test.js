import { afterAll, beforeAll, expect, setSystemTime, test } from "bun:test";
import {
  boundDevice,
  profileStore,
  signedPost,
  startHarness,
} from "./harness.js";
import { catalogueMetadata } from "../src/domains/masters/catalogue.js";
import { productUnits } from "../src/domains/masters/product-units.js";
import { install as installOrg } from "../src/domains/org/index.js";
import { ensureRoot } from "../src/domains/org/identity.js";
import { install as installField } from "../src/domains/fieldsync/index.js";
import { resolvePrice, resolvePrices } from "../src/domains/orders/pricing.js";
import { ingestMaster } from "../src/domains/integration/replicas.js";
import { sampleMaster } from "../../sap-mock/src/sample.js";
import {
  priceHierarchy,
  priceHierarchies,
} from "../src/domains/orders/price-hierarchy.js";
import {
  DAY_MS,
  manilaDate,
  midnight,
} from "../src/domains/fieldsync/model.js";

// Small synthetic route, real signed HTTP and PostgreSQL. No phone or live data.
/** @type {import('./harness.js').Harness} */ let h;
/** @type {Awaited<ReturnType<typeof boundDevice>>} */ let who;
let date = "",
  root = "";
/** @type {string[]} */ const outlets = [];
/** @type {string[]} */ const products = [];
/** @type {string[]} */ let statements = [];
const wrapped = new WeakSet();
let pricingDelayMs = 0;
let productDelayMs = 0;
// Include the separate manifest read; the product facts themselves take five reads.
const productRead = (/** @type {string} */ sql) =>
  /^select /.test(sql) &&
  /\b(units_of_measure|uom_conversions|product_barcodes|product_catalogue_versions)\b/.test(
    sql,
  );
// Only standalone pricing SELECTs; never turn a nested SQL fragment into a Promise.
const pricingRead =
  /^select (?:channel from outlets where id|p\.\* from customer_profiles p join outlets o|\* from price_conditions where organization_id|(?:id,)?vat_exempt from products where id)/;
/** Preserve lazy fragments and transaction serialization while counting reads.
 * @param {any} db @returns {any} */
function traced(db) {
  if (wrapped.has(db)) return db;
  const proxy = new Proxy(db, {
    apply(target, self, args) {
      const sql =
        Array.isArray(args[0]) && Object.hasOwn(args[0], "raw")
          ? args[0].join("?").replace(/\s+/g, " ").trim()
          : "";
      if (sql) statements.push(sql);
      const query = Reflect.apply(target, self, args);
      // Synthetic round-trip cost, not an assertion about production network latency.
      const delay =
        pricingDelayMs && pricingRead.test(sql)
          ? pricingDelayMs
          : productDelayMs && productRead(sql)
            ? productDelayMs
            : 0;
      return delay ? Bun.sleep(delay).then(() => query) : query;
    },
    get(target, key) {
      if (["begin", "transaction", "savepoint"].includes(String(key)))
        return (/** @type {any} */ a, /** @type {any} */ b) => {
          const fn = typeof a === "function" ? a : b;
          const callback = (/** @type {any} */ t) => fn(traced(t));
          return typeof a === "function"
            ? target[key](callback)
            : target[key](a, callback);
        };
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  wrapped.add(proxy);
  return proxy;
}

beforeAll(async () => {
  const real = Date.now();
  const noon = midnight(manilaDate(real)) + 12 * 3_600_000;
  setSystemTime(new Date(noon > real ? noon : noon + DAY_MS));
  date = manilaDate(Date.now());
  h = await startHarness({
    installers: [
      installOrg,
      installField,
      (/** @type {any} */ router) => {
        const match = router.match("POST", "/api/sync/pull");
        const original = match.route.handler;
        match.route.handler = (/** @type {any} */ c) =>
          original({ ...c, db: traced(c.db) });
      },
    ],
  });
  root = await ensureRoot(h.db);
  const profiles = profileStore(h);
  who = await boundDevice(h, profiles, { orgUnitId: root });
  await h.db`insert into profiles(id,user_id,auth_subject,name,email,role,status,org_unit_id)
    values(${who.profile.id},${who.userId},${who.userId},'Synthetic sync reader',${who.email},'sales','active',${root})`;
  const [piece] =
    await h.db`insert into units_of_measure(organization_id,code,name,dimension,decimal_places,active)
    values('sunpride','PC','Piece','count',0,true) returning id`;
  const [pack] =
    await h.db`insert into units_of_measure(organization_id,code,name,dimension,decimal_places,active)
    values('sunpride','CS','Case','count',0,true) returning id`;
  for (let i = 0; i < 12; i++) {
    const [p] =
      await h.db`insert into products(organization_id,code,name,category,uom,unit_price,active,base_uom_id,quantity_scale,vat_exempt)
      values('sunpride',${`SYNC-P${i}`},${`Synthetic product ${i}`},'Sample','PC',0,true,${piece.id},1,${i === 0}) returning id`;
    products.push(p.id);
    await h.db`insert into product_catalogue_versions(product_id,revision,source,source_reference,description,ingredients,allergens,storage,shelf_life_days,case_specifications,effective_from)
      values(${p.id},1,'sample','SP-0394 synthetic',${`Synthetic details ${i}`},'Sample only','Sample only','Sample only',30,'Sample only','2026-01-01')`;
    await h.db`insert into product_barcodes(organization_id,product_id,barcode,uom_id,active,source)
      values('sunpride',${p.id},${`SYNTH-${i}-PC`},${piece.id},true,'sample'),('sunpride',${p.id},${`SYNTH-${i}-CS`},${pack.id},true,'sample')`;
    await h.db`insert into product_selling_uoms(product_id,ordinal,uom_id) values(${p.id},0,${piece.id}),(${p.id},1,${pack.id})`;
    await h.db`insert into uom_conversions(organization_id,product_id,from_uom_id,to_uom_id,numerator,denominator,rounding_mode,active,effective_from)
      values('sunpride',${p.id},${pack.id},${piece.id},12,1,'exact',true,'2026-01-01')`;
    for (const [uom, amount] of [
      ["PC", 1000],
      ["CS", 12000],
    ])
      await h.db`insert into price_conditions(organization_id,combination,vat_basis,sales_org_code,distribution_channel_code,product_id,uom,unit_price_minor,source,effective_from,created_by,updated_by)
        values('sunpride','general','exclusive','1000','10',${p.id},${uom},${amount},'sample','2026-01-01','fixture','fixture')`;
  }
  const [plan] =
    await h.db`insert into coverage_plans(organization_id,assignee_profile_id,local_month,version,cycle_type,org_unit_id,requested_from,requested_to,effective_from,effective_to,status,prepared_by,prepared_at,approval_signature,content_hash,content_revision,created_by,updated_by)
    values('sunpride',${who.profile.id},${date.slice(0, 7)},1,'monthly',${root},${new Date(midnight(date))},${new Date(midnight(date) + 3 * DAY_MS)},${new Date(midnight(date))},${new Date(midnight(date) + 3 * DAY_MS)},'active','fixture',now(),'signed','hash',1,'fixture','fixture') returning id`;
  for (let i = 0; i < 3; i++) {
    const [o] =
      await h.db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,channel,created_by)
      values('sunpride',${`SYNC-O${i}`},${`Synthetic store ${i}`},'active',${root},'GT','fixture') returning id`;
    outlets.push(o.id);
    await h.db`insert into customer_profiles(outlet_id,sales_org_code,distribution_channel_code,pricing_procedure_code,updated_by)
      values(${o.id},'1000','10','1','fixture')`;
    const snapshot = {
      outletId: o.id,
      outletName: `Signed store ${i}`,
      outletCode: `SYNC-O${i}`,
    };
    const [slot] =
      await h.db`insert into coverage_plan_slots(slot_key,plan_id,assignee_profile_id,service_date,kind,outlet_id,intents,sequence,expected_duration_minutes,approved_snapshot,content_revision,updated_by)
      values(${`s${i}`},${plan.id},${who.profile.id},${date},'outlet_visit',${o.id},array['sell'],${i},20,${snapshot},1,'fixture') returning id`;
    await h.db`insert into planned_visits(generation_key,plan_id,plan_version,plan_slot_id,assignee_profile_id,outlet_id,service_date,status,approved_snapshot,intents,expected_duration_minutes,generated_at)
      values(${`g${i}`},${plan.id},1,${slot.id},${who.profile.id},${o.id},${date},'planned',${snapshot},array['sell'],20,now())`;
    const [sheet] =
      await h.db`insert into call_sheet_accounts(organization_id,outlet_id,revision,header_account_name,updated_by)
      values('sunpride',${o.id},1,'Synthetic sheet','fixture') returning id`;
    for (let n = 0; n < products.length; n++)
      await h.db`insert into call_sheet_account_lines(call_sheet_account_id,ordinal,product_id) values(${sheet.id},${n},${products[n]})`;
  }
}, 60000);
afterAll(async () => {
  try {
    await h?.close();
  } finally {
    setSystemTime();
  }
}, 30000);

/** @param {any} [extra] */
async function pull(extra = {}) {
  statements = [];
  const start = performance.now();
  const response = await signedPost(h, who, "/api/sync/pull", {
    version: 2,
    app: who.app,
    deviceId: who.deviceId,
    scopes: [
      { scopeId: root, projection: "field.bundle", params: { dayFrom: date } },
    ],
    limit: 100,
    ...extra,
  });
  return {
    ...response,
    ms: performance.now() - start,
    queries: [...statements],
  };
}

test("field download reads customer pricing once per store, not once per product and unit", async () => {
  const result = await pull();
  expect(result.res.status, JSON.stringify(result.body)).toBe(200);
  const data = result.body.bundles[0].data;
  expect(data.productCatalog).toHaveLength(12);
  expect(data.plannedVisits).toHaveLength(3);
  expect(data.outlets.map((/** @type {any} */ o) => o.name)).toEqual([
    "Signed store 0",
    "Signed store 1",
    "Signed store 2",
  ]);
  expect(data.orderTerms).toHaveLength(3);
  for (const terms of data.orderTerms) {
    expect(terms.lines).toHaveLength(24);
    for (const line of terms.lines) {
      const net = line.uom === "PC" ? 1000 : 12000;
      expect(line.unitPriceMinor).toBe(
        line.productId === products[0] ? net : (net * 112) / 100,
      );
    }
  }
  expect(result.body.hasMore).toBe(false);
  expect(result.body.nextCursor).toBeString();
  const profileReads = result.queries.filter((q) =>
    q.includes("from customer_profiles p join outlets o"),
  );
  const conditionReads = result.queries.filter((q) =>
    q.includes("from price_conditions where organization_id"),
  );
  console.log(
    "SP-0363_SIGNED_PULL",
    JSON.stringify({
      stores: 3,
      products: 12,
      prices: 72,
      ms: result.ms,
      statements: result.queries.length,
      profileReads: profileReads.length,
      conditionReads: conditionReads.length,
    }),
  );
  expect(profileReads).toHaveLength(3);
  // Includes the separate manifest consistency check, which must remain in place.
  expect(conditionReads).toHaveLength(4);
}, 30000);

test("continuation pages keep the same prices and reject a changed pricing reference", async () => {
  let page = await pull({ limit: 5 });
  expect(page.res.status).toBe(200);
  const prices = [...page.body.bundles[0].data.orderTerms];
  while (page.body.hasMore) {
    page = await pull({ limit: 5, pageCursor: page.body.nextPageCursor });
    expect(page.res.status).toBe(200);
    prices.push(...page.body.bundles[0].data.orderTerms);
  }
  expect(prices).toHaveLength(3);
  expect(prices[0].lines).toHaveLength(24);
  const previous = await pull({ limit: 5 });
  await h.db`update price_conditions set unit_price_minor=1100 where product_id=${products[1]} and uom='PC'`;
  const refused = await pull({
    limit: 5,
    pageCursor: previous.body.nextPageCursor,
  });
  expect(refused.res.status).toBe(409);
  expect(refused.body.error.code).toBe("rebootstrap_required");
}, 30000);

test("signed pull stays below three seconds with a synthetic 15ms cost per pricing read", async () => {
  pricingDelayMs = 15;
  try {
    const result = await pull();
    console.log(
      "SP-0363_SYNTHETIC_DELAY",
      JSON.stringify({
        delayMs: pricingDelayMs,
        ms: result.ms,
        pricingReads: result.queries.filter((q) => pricingRead.test(q)).length,
        statements: result.queries.length,
      }),
    );
    expect(result.res.status, JSON.stringify(result.body)).toBe(200);
    expect(result.body.bundles[0].data.orderTerms).toHaveLength(3);
    expect(
      result.body.bundles[0].data.orderTerms.every(
        (/** @type {any} */ t) => t.lines.length === 24,
      ),
    ).toBe(true);
    expect(result.ms).toBeLessThan(3000);
  } finally {
    pricingDelayMs = 0;
  }
}, 30000);

test("SP-0394 product facts use five grouped reads and retain every product, pack, barcode and catalogue detail", async () => {
  const result = await pull();
  expect(result.res.status, JSON.stringify(result.body)).toBe(200);
  const catalog = result.body.bundles[0].data.productCatalog;
  expect(catalog).toHaveLength(12);
  // Five product reads plus the independent catalogue manifest fence.
  expect(result.queries.filter(productRead)).toHaveLength(6);
  for (const p of catalog) {
    expect(p.baseUom.code).toBe("PC");
    expect(
      p.sellingUoms.map((/** @type {any} */ u) => [u.code, u.toBase.numerator]),
    ).toEqual([
      ["PC", 1],
      ["CS", 12],
    ]);
    expect(p.barcodes).toHaveLength(2);
    expect(p.barcodes.map((/** @type {any} */ b) => b.uom)).toEqual([
      "CS",
      "PC",
    ]);
    expect(p.catalogue).toEqual(
      await catalogueMetadata(h.db, p.id, Date.now()),
    );
  }
  const actual = [];
  let page = await pull({ limit: 5 });
  while (true) {
    expect(page.res.status).toBe(200);
    actual.push(...page.body.bundles[0].data.productCatalog);
    if (!page.body.hasMore) break;
    page = await pull({ limit: 5, pageCursor: page.body.nextPageCursor });
  }
  expect(actual).toEqual(catalog);
}, 30000);

test("SP-0394 signed pull stays below three seconds with a synthetic 35ms cost per product read", async () => {
  productDelayMs = 35;
  try {
    const result = await pull();
    console.log(
      "SP-0394_SYNTHETIC_PRODUCT_DELAY",
      JSON.stringify({
        delayMs: productDelayMs,
        ms: result.ms,
        productReads: result.queries.filter(productRead).length,
        statements: result.queries.length,
      }),
    );
    expect(result.res.status, JSON.stringify(result.body)).toBe(200);
    expect(result.body.bundles[0].data.productCatalog).toHaveLength(12);
    expect(
      result.body.bundles[0].data.productCatalog.every(
        (/** @type {any} */ p) => p.catalogue && p.barcodes.length === 2,
      ),
    ).toBe(true);
    expect(result.ms).toBeLessThan(3000);
  } finally {
    productDelayMs = 0;
  }
}, 30000);

test("SP-0394 grouped packs retain specific precedence, dated global fallback, ambiguity and exact quantity scale", async () => {
  const [pair] =
    await h.db`select from_uom_id,to_uom_id from uom_conversions where product_id=${products[0]}`;
  try {
    await h.db`update products set quantity_scale=10 where id=${products[0]}`;
    await h.db`update uom_conversions set effective_to=${new Date(Date.now() - DAY_MS)} where product_id=${products[1]}`;
    await h.db`insert into uom_conversions(organization_id,from_uom_id,to_uom_id,numerator,denominator,rounding_mode,active,effective_from)
      values('SP394-global',${pair.from_uom_id},${pair.to_uom_id},24,1,'exact',true,'2026-01-01'),
      ('SP394-future',${pair.from_uom_id},${pair.to_uom_id},48,1,'exact',true,${new Date(Date.now() + DAY_MS)})`;
    let result = await pull();
    expect(result.res.status).toBe(200);
    const first = result.body.bundles[0].data.productCatalog.find(
      (/** @type {any} */ p) => p.id === products[0],
    );
    const fallback = result.body.bundles[0].data.productCatalog.find(
      (/** @type {any} */ p) => p.id === products[1],
    );
    expect(first.sellingUoms[1].toBase.numerator).toBe(12);
    expect(first.catalogue.packHierarchy[1]).toMatchObject({
      numerator: 12,
      denominator: 10,
    });
    expect(fallback.sellingUoms[1].toBase.numerator).toBe(24);
    expect(fallback.catalogue).toEqual(
      await catalogueMetadata(h.db, products[1], Date.now()),
    );
    await h.db`insert into uom_conversions(organization_id,from_uom_id,to_uom_id,numerator,denominator,rounding_mode,active,effective_from)
      values('SP394-ambiguous',${pair.from_uom_id},${pair.to_uom_id},36,1,'exact',true,'2026-01-01')`;
    result = await pull();
    const ambiguous = result.body.bundles[0].data.productCatalog.find(
      (/** @type {any} */ p) => p.id === products[1],
    );
    expect(ambiguous.catalogue.packHierarchy[1]).toMatchObject({
      numerator: null,
      denominator: null,
    });
    expect(ambiguous.catalogue).toEqual(
      await catalogueMetadata(h.db, products[1], Date.now()),
    );
    expect(
      result.body.bundles[0].data.productCatalog.find(
        (/** @type {any} */ p) => p.id === products[0],
      ).catalogue.packHierarchy[1].numerator,
    ).toBe(12);
  } finally {
    await h.db`delete from uom_conversions where organization_id like 'SP394-%'`;
    await h.db`update uom_conversions set effective_to=null where product_id=${products[1]}`;
    await h.db`update products set quantity_scale=1 where id=${products[0]}`;
  }
}, 30000);

test("SP-0394 grouping retains per-product overflow refusal and does no unit reads for an empty roster", async () => {
  statements = [];
  expect((await productUnits(traced(h.db), [], Date.now())).bases.size).toBe(0);
  expect(statements).toEqual([]);
  const [base] =
    await h.db`select base_uom_id from products where id=${products[0]}`;
  try {
    await h.db`insert into product_barcodes(organization_id,product_id,barcode,uom_id,active,source)
      select 'sunpride',${products[0]}::uuid,'SP394-BOUND-'||n,${base.base_uom_id}::uuid,true,'sample' from generate_series(1,499) n`;
    const refused = await pull();
    expect(refused.res.status).toBe(422);
    expect(refused.body.error.code).toBe("projection_too_large");
  } finally {
    await h.db`delete from product_barcodes where barcode like 'SP394-BOUND-%'`;
  }
  try {
    await h.db`insert into product_selling_uoms(product_id,ordinal,uom_id)
      select ${products[0]}::uuid,n,${base.base_uom_id}::uuid from generate_series(2,100) n`;
    const refused = await pull();
    expect(refused.res.status).toBe(422);
  } finally {
    await h.db`delete from product_selling_uoms where product_id=${products[0]} and ordinal>=2`;
  }
  expect((await pull()).res.status).toBe(200);
}, 30000);

/** @param {any} [extra] */
const query = (extra = {}) => ({
  organizationId: "sunpride",
  outletId: outlets[0],
  channelKey: "untrusted",
  customerCode: null,
  at: Date.now(),
  ...extra,
});

test("grouped pricing preserves exact pairs, duplicate input order and all hierarchy/VAT facts", async () => {
  // Different products resolve at different precedence levels in the same read.
  await h.db`update customer_profiles set price_list_code='SYNC-LIST',delivering_plant_code='SYNC-PLANT' where outlet_id=${outlets[0]}`;
  for (const [i, kind] of [
    [0, "customer"],
    [1, "price_list"],
    [2, "plant"],
  ])
    await h.db`insert into price_conditions(organization_id,combination,vat_basis,sales_org_code,distribution_channel_code,outlet_id,price_list_code,plant_code,product_id,uom,unit_price_minor,source,effective_from,created_by,updated_by)
      values('sunpride',${kind},'exclusive','1000','10',${kind === "customer" ? outlets[0] : null},${kind === "price_list" ? "SYNC-LIST" : null},${kind === "plant" ? "SYNC-PLANT" : null},${products[Number(i)]},'PC',2500,'office','2026-01-01','fixture','fixture')`;
  const items = [
    { productId: products[0], uom: "PC" },
    { productId: products[1], uom: "PC" },
    { productId: products[2], uom: "PC" },
    { productId: products[1], uom: "CS" },
    { productId: products[0], uom: "PC" },
    { productId: products[3], uom: "UNKNOWN" },
  ];
  const q = query();
  const grouped = await resolvePrices(h.db, q, items);
  expect(grouped).toEqual(
    await Promise.all(
      items.map((item) => resolvePrice(h.db, { ...q, ...item })),
    ),
  );
  expect(grouped.map((p) => p.unitPriceCentavos)).toEqual([
    2500,
    2800,
    1120,
    13440,
    2500,
    null,
  ]);
  expect(grouped.slice(0, 3).map((p) => p.combination)).toEqual([
    "customer",
    "price_list",
    "general",
  ]);
  const traces = await priceHierarchies(h.db, q, items);
  expect(traces).toEqual(
    await Promise.all(
      items.map((item) => priceHierarchy(h.db, { ...q, ...item })),
    ),
  );
  const future = query({ at: Date.now() + DAY_MS });
  await h.db`insert into price_conditions(organization_id,combination,vat_basis,sales_org_code,distribution_channel_code,product_id,uom,unit_price_minor,source,effective_from,created_by,updated_by)
    values('sunpride','general','inclusive','1000','10',${products[0]},'PC',3500,'office',${new Date(future.at)},'fixture','fixture')`;
  await h.db`update customer_profiles set pricing_procedure_code='2' where outlet_id=${outlets[0]}`;
  expect((await resolvePrices(h.db, q, items))[0].unitPriceCentavos).toBeNull();
  expect((await resolvePrices(h.db, future, items))[0]).toMatchObject({
    unitPriceCentavos: 3500,
    vatBasis: "inclusive",
    vatExempt: true,
  });
  await h.db`update customer_profiles set pricing_procedure_code='1' where outlet_id=${outlets[0]}`;
});

test("grouped fallback retains persisted store channel, missing prices and expired account-binding refusal", async () => {
  const at = Date.now();
  for (const [key, amount] of [
    ["gt", 100],
    ["mt", 200],
  ]) {
    const condition = sampleMaster("condition", `SYNC-FALLBACK-${key}`, {
      productCode: "SYNC-P0",
      uom: "EA",
      customerCode: null,
      channelKey: key,
      currency: "PHP",
      unitPriceCentavos: amount,
      taxCode: "SAMPLE",
      taxBasisPoints: 0,
      taxInclusive: true,
      precedence: 10,
      priceListCode: `SYNC-${key}`,
    });
    condition.effectiveFrom = at - 1000;
    await ingestMaster(h.db, condition);
  }
  const items = [
    { productId: products[0], uom: "EA" },
    { productId: products[1], uom: "UNKNOWN" },
  ];
  const q = query({ at, channelKey: "mt" });
  const prices = await resolvePrices(h.db, q, items);
  expect(prices[0]).toMatchObject({
    unitPriceCentavos: 100,
    source: "sap_sample",
  });
  expect(prices[1]).toMatchObject({
    unitPriceCentavos: null,
    source: "missing",
  });
  expect(prices).toEqual(
    await Promise.all(
      items.map((item) => resolvePrice(h.db, { ...q, ...item })),
    ),
  );
  const [customer] =
    await h.db`insert into customers(code,name,channel,territory,credit_limit,active)
    values('SYNC-MT','Synthetic MT','MT','Sample',0,true) returning id`;
  await h.db`insert into mt_account_bindings(customer_id,outlet_id,account_key,banner_key,branch_key,label,source,source_version,effective_from,effective_to)
    values(${customer.id},${outlets[0]},'A','B','C','Synthetic expired binding','sample','1','2026-01-01','2026-01-02')`;
  const bound = await resolvePrices(
    h.db,
    query({ customerCode: "SYNC-MT" }),
    items,
  );
  expect(bound.map((p) => p.source)).toEqual([
    "missing_account_binding",
    "missing_account_binding",
  ]);
  expect(bound.map((p) => p.unitPriceCentavos)).toEqual([null, null]);
  const missing = await resolvePrices(
    h.db,
    query({ outletId: crypto.randomUUID() }),
    items,
  );
  expect(missing.map((p) => p.source)).toEqual([
    "missing_outlet",
    "missing_outlet",
  ]);
  statements = [];
  expect(await resolvePrices(traced(h.db), q, [])).toEqual([]);
  expect(statements).toEqual([]);
});

test("changed phone scope is refused before grouped pricing", async () => {
  const [other] =
    await h.db`insert into org_units(organization_id,code,name,type_code,status,parent_id,effective_from)
    values('sunpride','SYNC-OTHER','Synthetic outside area','region','active',${root},'2026-01-01') returning id`;
  // Restrict the reader to the child, while one signed store remains owned by root.
  const restricted = { ...who.profile, orgUnitId: other.id };
  h.setHooks({ loadProfile: async () => restricted });
  statements = [];
  const res = await signedPost(h, who, "/api/sync/pull", {
    version: 2,
    app: who.app,
    deviceId: who.deviceId,
    scopes: [
      {
        scopeId: other.id,
        projection: "field.bundle",
        params: { dayFrom: date },
      },
    ],
  });
  expect(res.res.status).toBe(403);
  expect(res.body.error.code).toBe("scope_withdrawn");
  expect(statements.filter((q) => pricingRead.test(q))).toEqual([]);
});
