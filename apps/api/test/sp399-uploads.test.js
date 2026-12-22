import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser, startHarness } from "./harness.js";
import { domainInstallers } from "../src/domains/index.js";
import { HEADERS } from "../src/domains/imports/format.js";
import { CONDITION_HEADERS } from "@sunpride/import-templates/price-conditions";

/** Real HTTP, persisted identity and PostgreSQL. All records and prices are invented samples. */
/** @type {import('./harness.js').Harness} */ let h;
let cookie = "",
  product = "",
  pc = "",
  cs = "",
  movement = "";
const from = Date.parse("2026-12-01T00:00:00+08:00");
/** @param {string} path @param {any} [body] */
async function api(path, body) {
  const res = await h.fetch(`/api/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: { cookie, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json() };
}
/** @param {Record<string,string>} [values] @param {number} [rowNumber] */
function row(values = {}, rowNumber = 2) {
  return {
    rowNumber,
    values: {
      product_code: "SAMPLE-SP399-OLD",
      name: "SAMPLE SP-0399 updated product",
      category: "Sample only",
      base_uom: "Piece",
      selling_uoms: "PC;Piece",
      barcode: "",
      tracking_mode: "none",
      allocation_policy: "fifo",
      shelf_life_days: "",
      expiry_required: "N",
      manufacture_date_required: "N",
      minimum_remaining_shelf_life_days: "",
      external_id: "",
      ...values,
    },
  };
}
/** @param {any[]} rows */
function input(rows) {
  const key = crypto.randomUUID();
  return {
    header: HEADERS.products.split(","),
    rows,
    runKey: key,
    fileHash: key,
    chunkIndex: 0,
    rowCount: rows.length,
    idempotencyKey: `products:${key}:0`,
  };
}
beforeAll(async () => {
  h = await startHarness({
    installers: domainInstallers,
    env: { SAP_MODE: "mock" },
  });
  const password = "SAMPLE SP-0399 account only";
  await createUser(h, "boss@example.com", password);
  const login = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "boss@example.com", password }),
  });
  expect(login.status).toBe(200);
  cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  expect((await api("org/permissions")).status).toBe(200);
  const [piece] =
    await h.db`insert into units_of_measure(organization_id,code,name,dimension,decimal_places,active) values('sunpride','PC','Piece','count',0,true) returning id`;
  const [cases] =
    await h.db`insert into units_of_measure(organization_id,code,name,dimension,decimal_places,active) values('sunpride','CS','Case','count',0,true) returning id`;
  pc = piece.id;
  cs = cases.id;
  const [p] =
    await h.db`insert into products(organization_id,code,name,category,uom,unit_price,active) values('sunpride','SAMPLE-SP399-OLD','SAMPLE SP-0399 old product','Sample only','Piece',0,true) returning id`;
  product = p.id;
  const [m] =
    await h.db`insert into inventory_movements(organization_id,movement_number,movement_type,source_type,status,effective_at,posted_at,posted_by,idempotency_key,schema_version) values('sunpride','SAMPLE-SP399-MOVEMENT','opening_balance','cutover','posted',now(),now(),'SAMPLE SP-0399','SAMPLE-SP399-MOVEMENT',1) returning id`;
  movement = m.id;
  await h.db`insert into inventory_movement_lines(organization_id,movement_id,line_number,product_id,quantity_base,entered_uom_code,effective_at) values('sunpride',${movement},1,${product},7,'Piece',now())`;
}, 120000);
afterAll(async () => {
  await h?.close();
});

test("SP-0399 legacy unit names update the same product and leave posted history untouched", async () => {
  const history =
    await h.db`select * from inventory_movement_lines where product_id=${product}`;
  const before = (await h.db`select * from products where id=${product}`)[0];
  const body = input([row()]);
  const preview = await api("imports/products/preview", body);
  expect(preview.status).toBe(200);
  expect(preview.body.errors).toEqual([]);
  expect((await h.db`select * from products where id=${product}`)[0]).toEqual(
    before,
  );
  const saved = await api("imports/products/commit", body);
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  expect(saved.body).toMatchObject({ accepted: 1, failed: 0, errors: [] });
  const products =
    await h.db`select * from products where code='SAMPLE-SP399-OLD'`;
  expect(products).toHaveLength(1);
  expect(products[0]).toMatchObject({
    id: product,
    uom: "PC",
    base_uom_id: pc,
    quantity_scale: "1",
    deleted_at: null,
    name: "SAMPLE SP-0399 updated product",
  });
  expect(
    await h.db`select * from inventory_movement_lines where product_id=${product}`,
  ).toEqual(history);
  /** @type {any[]} */
  const selling =
    await h.db`select uom_id from product_selling_uoms where product_id=${product} and deleted_at is null`;
  expect(selling.map((u) => u.uom_id)).toEqual([pc]);
  expect((await api("imports/products/commit", body)).body.duplicate).toBe(
    true,
  );
});

test("SP-0399 unknown, hidden and ambiguous units identify the actual row, column and accepted codes", async () => {
  await h.db`insert into units_of_measure(organization_id,code,name,dimension,decimal_places,active) values('sunpride','HIDDEN','Hidden unit','count',0,false),('sunpride','BOX-A','Box','count',0,true),('sunpride','BOX-B','Box','count',0,true)`;
  const body = input([
    row({ base_uom: "mystery pack", selling_uoms: "" }, 4),
    row(
      {
        product_code: "SAMPLE-SP399-TWO",
        base_uom: "PC",
        selling_uoms: "Hidden unit",
      },
      8,
    ),
    row(
      { product_code: "SAMPLE-SP399-THREE", base_uom: "Box", selling_uoms: "" },
      12,
    ),
  ]);
  const preview = await api("imports/products/preview", body);
  expect(preview.body.errors).toHaveLength(3);
  expect(
    preview.body.errors.map((/** @type {any} */ e) => [e.rowNumber, e.column]),
  ).toEqual([
    [4, "base_uom"],
    [8, "selling_uoms"],
    [12, "base_uom"],
  ]);
  for (const e of preview.body.errors) {
    expect(e.message).toContain("PC (Piece)");
    expect(e.message).toContain("CS (Case)");
    expect(e.message).not.toContain("HIDDEN (");
  }
  expect(preview.body.errors[0].message).toContain("mystery pack");
  expect(preview.body.errors[1].message).toContain("Hidden unit");
  expect(preview.body.errors[2].message).toContain("more than one");
  const saved = await api("imports/products/commit", body);
  expect(saved.body.accepted).toBe(0);
  expect(
    await h.db`select id from products where code in ('SAMPLE-SP399-TWO','SAMPLE-SP399-THREE')`,
  ).toHaveLength(0);
});

test("SP-0399 no unit conversion or tracking change is inferred for posted products", async () => {
  const before = (await h.db`select * from products where id=${product}`)[0];
  for (const values of /** @type {Record<string,string>[]} */ ([
    { base_uom: "CS", selling_uoms: "CS" },
    { base_uom: "PC", selling_uoms: "PC", tracking_mode: "lot" },
  ])) {
    const result = await api("imports/products/commit", input([row(values)]));
    expect(result.body.accepted).toBe(0);
    expect(result.body.errors[0].code).toBe("policy_locked");
    expect(result.body.errors[0].message).toContain("PC");
  }
  expect((await h.db`select * from products where id=${product}`)[0]).toEqual(
    before,
  );
});

test("SP-0399 corrected upload binds a legacy product without stock history without replacing its identity", async () => {
  const [old] =
    await h.db`insert into products(code,name,category,uom,unit_price,active) values('SAMPLE-SP399-UNUSED','SAMPLE SP-0399 unused','Sample only','old free text',0,true) returning id`;
  const result = await api(
    "imports/products/commit",
    input([
      row({
        product_code: "SAMPLE-SP399-UNUSED",
        base_uom: " pc ",
        selling_uoms: "piece;PC",
      }),
    ]),
  );
  expect(result.body.errors).toEqual([]);
  expect(result.body.accepted).toBe(1);
  expect(
    (
      await h.db`select id,uom from products where code='SAMPLE-SP399-UNUSED'`
    )[0],
  ).toEqual({ id: old.id, uom: "PC" });
});

test("SP-0399 explicit unit codes win over duplicate names and preserve a legacy quantity scale", async () => {
  await h.db`insert into units_of_measure(organization_id,code,name,dimension,decimal_places,active) values('sunpride','KG','Kilogram','mass',3,true)`;
  const [old] =
    await h.db`insert into products(code,name,category,uom,unit_price,active,quantity_scale) values('SAMPLE-SP399-MASS','SAMPLE SP-0399 mass','Sample only','Kilogram',0,true,100) returning id`;
  await h.db`insert into inventory_movement_lines(organization_id,movement_id,line_number,product_id,quantity_base,entered_uom_code,effective_at) values('sunpride',${movement},2,${old.id},125,'Kilogram',now())`;
  const history =
    await h.db`select * from inventory_movement_lines where product_id=${old.id}`;
  const result = await api(
    "imports/products/commit",
    input([
      row({
        product_code: "SAMPLE-SP399-MASS",
        base_uom: "Kilogram",
        selling_uoms: "KG;Kilogram",
      }),
    ]),
  );
  expect(result.body).toMatchObject({ accepted: 1, errors: [] });
  expect(
    (await h.db`select quantity_scale from products where id=${old.id}`)[0]
      .quantity_scale,
  ).toBe("100");
  expect(
    (
      await h.db`select quantity_scale from product_inventory_policies where product_id=${old.id}`
    )[0].quantity_scale,
  ).toBe("100");
  expect(
    await h.db`select * from inventory_movement_lines where product_id=${old.id}`,
  ).toEqual(history);
  const explicit = await api(
    "imports/products/preview",
    input([
      row({
        product_code: "SAMPLE-SP399-BOX",
        base_uom: "BOX-A",
        selling_uoms: "BOX-A",
      }),
    ]),
  );
  expect(explicit.body.errors).toEqual([]);
});

test("SP-0399 mismatched or unrecognized legacy stock units cannot be silently rebound", async () => {
  for (const [
    code,
    unit,
    baseId,
  ] of /** @type {[string,string,string|null][]} */ ([
    ["SAMPLE-SP399-UNKNOWN", "old unknown text", null],
    ["SAMPLE-SP399-CONFLICT", "Piece", cs],
  ])) {
    const [old] =
      await h.db`insert into products(code,name,category,uom,unit_price,active) values(${code},'SAMPLE SP-0399 retained','Sample only',${unit},0,true) returning id`;
    await h.db`insert into inventory_movement_lines(organization_id,movement_id,line_number,product_id,base_uom_id,quantity_base,entered_uom_code,effective_at) values('sunpride',${movement},${code.endsWith("UNKNOWN") ? 3 : 4},${old.id},${baseId},2,${unit},now())`;
    const before = (await h.db`select * from products where id=${old.id}`)[0];
    const result = await api(
      "imports/products/commit",
      input([row({ product_code: code, base_uom: "PC", selling_uoms: "PC" })]),
    );
    expect(result.body.accepted).toBe(0);
    expect(result.body.errors[0].code).toBe("policy_locked");
    expect((await h.db`select * from products where id=${old.id}`)[0]).toEqual(
      before,
    );
  }
});

test("SP-0399 customer price list upload and dated update retain earlier sample prices", async () => {
  const body = {
    priceListCode: "SAMPLE-SP399-LIST",
    channelKey: "sample-sp399",
    effectiveFrom: from,
    rows: [
      { productCode: "SAMPLE-SP399-OLD", uom: "PC", unitPriceCentavos: 1250 },
    ],
  };
  const first = await api("pricing/price-lists/import", body);
  expect(first.status, JSON.stringify(first.body)).toBe(200);
  expect(first.body.ok).toBe(true);
  expect((await api("pricing/price-lists/import", body)).body.ok).toBe(true);
  const next = Date.parse("2026-12-22T00:00:00+08:00");
  expect(
    (
      await api("pricing/price-lists/import", {
        ...body,
        effectiveFrom: next,
        rows: [{ ...body.rows[0], unitPriceCentavos: 1350 }],
      })
    ).body.ok,
  ).toBe(true);
  const rows =
    await h.db`select unit_price_minor,effective_from,effective_to from price_list_lines where price_list_id=(select id from price_lists where code='SAMPLE-SP399-LIST') order by effective_from`;
  expect(rows).toHaveLength(2);
  expect(Number(rows[0].unit_price_minor)).toBe(1250);
  expect(+new Date(rows[0].effective_to)).toBe(next);
  expect(Number(rows[1].unit_price_minor)).toBe(1350);
  const bad = await api("pricing/price-lists/import", {
    ...body,
    rows: [body.rows[0], { ...body.rows[0], uom: "unknown sample unit" }],
  });
  expect(bad.body.ok).toBe(false);
  expect(bad.body.errors[0].row).toBe(2);
  expect(
    await h.db`select unit_price_minor,effective_from,effective_to from price_list_lines where price_list_id=(select id from price_lists where code='SAMPLE-SP399-LIST') order by effective_from`,
  ).toEqual(rows);
});

test("SP-0399 sample condition template checks and uploads customer and price-list prices with no policy changes", async () => {
  const [o] =
    await h.db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,created_by) values('sunpride','SAMPLE-SP399-CUSTOMER','SAMPLE SP-0399 customer','active',(select org_unit_id from profiles where email='boss@example.com'),'SAMPLE SP-0399') returning id`;
  await h.db`insert into customer_profiles(outlet_id,sales_org_code,distribution_channel_code,price_list_code,pricing_procedure_code,updated_by) values(${o.id},'1000','10','SAMPLE-SP399-LIST','2','SAMPLE SP-0399')`;
  const csv =
    CONDITION_HEADERS.join(",") +
    "\n" +
    ["customer", "price_list"]
      .map((level) =>
        [
          level,
          "inclusive",
          "1000",
          "10",
          level === "customer" ? "SAMPLE-SP399-CUSTOMER" : "",
          level === "price_list" ? "SAMPLE-SP399-LIST" : "",
          "SAMPLE-SP399-OLD",
          "",
          "PC",
          "12.50",
          "2026-12-01",
          "",
          "sample",
        ].join(","),
      )
      .join("\n");
  const before = await h.db`select * from price_conditions`;
  const preview = await api("pricing/conditions/upload-preview", { csv });
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  expect(preview.body).toMatchObject({
    ok: true,
    total: 2,
    imported: 0,
    fileErrors: [],
  });
  expect(await h.db`select * from price_conditions`).toEqual(before);
  const saved = await api("pricing/conditions/upload", { csv });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  expect(saved.body).toMatchObject({ ok: true, imported: 2 });
  expect((await api("pricing/conditions/upload", { csv })).body).toEqual(
    saved.body,
  );
  const prices =
    await h.db`select combination,unit_price_minor,source from price_conditions where product_id=${product} order by combination`;
  expect(
    prices.map((/** @type {any} */ p) => [
      p.combination,
      Number(p.unit_price_minor),
      p.source,
    ]),
  ).toEqual([
    ["customer", 1250, "sample"],
    ["price_list", 1250, "sample"],
  ]);
});
