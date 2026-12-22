import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { formatAddress, validateCustomer } from "@sunpride/customer-master";
import {
  loadCustomerReference,
  readReferenceJson,
  referenceRows as jsonRows,
} from "@sunpride/db/customer-reference";
import { loadPhGeography } from "@sunpride/db/ph-geography";
import { startHarness } from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as masters } from "../src/domains/masters/index.js";
import {
  readCustomer,
  customerMasterSummaries,
  referenceRows,
  resolveGeography,
} from "../src/domains/masters/customers.js";
import { addedByProfileOutlets } from "../src/domains/fieldsync/model.js";
import { seedDemo } from "../../../packages/db/seed/index.js";
import {
  rowId,
  todayManila,
  plusDays,
} from "../../../packages/db/seed/store.js";

/** @type {import('./harness.js').Harness} */ let h;
const cookies = /** @type {Record<string,string>} */ ({});
const UNIT = rowId("org_units", "territory-0");

/** @param {string} role */
async function signIn(role) {
  const password = (
    await Bun.file(`${process.env.HOME}/.sunpride-keys/v2-test-password`).text()
  ).trim();
  const r = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `${role}@sunpride.test`, password }),
  });
  expect(r.status).toBe(200);
  cookies[role] = r.headers.get("set-cookie")?.split(";")[0] ?? "";
}
/** @param {string} role @param {string} method @param {string} path @param {any} [body] @param {string} [key] */
async function call(role, method, path, body, key) {
  const r = await h.fetch(path, {
    method,
    headers: {
      cookie: cookies[role],
      "content-type": "application/json",
      ...(key ? { "idempotency-key": key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  return {
    status: r.status,
    body: /** @type {any} */ (text ? JSON.parse(text) : null),
  };
}
/** @param {Record<string, any>} [over] */
const customer = (over = {}) => ({
  registeredName: "Tindahan ni Aling Rosa Inc.",
  customerName: "Aling Rosa Store",
  firstName: "Aling Rosa",
  lastName: "Store",
  contactPerson: "Rosa",
  mobileNo: "+639171234567",
  email: "Rosa@Example.PH",
  tin: "123456789",
  taxClassificationCode: "1",
  regionCode: "0700000000",
  provinceCode: "0702200000",
  municipalityCode: "0730600000",
  barangayCode: "0730600003",
  houseNo: "12",
  street1: "Gorordo Ave",
  postalCode: "6000",
  latitude: 10.3312,
  longitude: 123.9056,
  salesOrgCode: "1000",
  salesOfficeCode: "100",
  distributionChannelCode: "41",
  customerGroup1Code: "RSF",
  customerGroup2Code: "RSS",
  customerGroupCode: "74",
  typeOfBusiness: "Sole Proprietor",
  paymentTermsCode: "0003",
  creditLimit: 15000,
  pricingProcedureCode: "2",
  deliveringPlantCode: "1000",
  ...over,
});
/** @param {string} id */
async function accounting(id) {
  return h.db`select c.code,c.name,c.active,c.credit_limit::float as credit from outlet_customer_links l join customers c on c.id=l.customer_id
    where l.outlet_id=${id} and l.deleted_at is null and l.effective_from<=now() and (l.effective_to is null or l.effective_to>now())`;
}

beforeAll(async () => {
  h = await startHarness({
    installers: [org, masters],
    port: Number(process.env.SP_TEST_PORT ?? 5002),
  });
  await seedDemo(h.db, { days: 3, anchorDate: plusDays(todayManila(), 1) });
  await loadPhGeography(h.db);
  for (const role of ["admin", "manager", "viewer", "agent"])
    await signIn(role);
}, 240000);
afterAll(async () => {
  await h?.close();
});

describe("SP-0170 reference lists", () => {
  test("seeded counts equal the client JSON and the loader is idempotent", async () => {
    const expected = jsonRows(await readReferenceJson());
    const counts = Object.fromEntries(
      (
        await h.db`select list,count(*)::int n from customer_reference_values where active group by list`
      ).map((/** @type {any} */ r) => [r.list, r.n]),
    );
    /** @type {Record<string, number>} */ const want = {};
    for (const r of expected) want[r.list] = (want[r.list] ?? 0) + 1;
    expect(counts).toEqual(want);
    expect(want.customer_group).toBe(91);
    expect(want.distribution_channel).toBe(11);
    expect(await loadCustomerReference(h.db)).toEqual({
      rows: expected.length,
      changed: 0,
    });
  });
  test("chain is filtered per sales org: ARI only 20/70/80", async () => {
    const ari = await call(
      "viewer",
      "GET",
      "/api/v1/customers/reference/distribution_channel?salesOrgCode=2000",
    );
    expect(ari.status).toBe(200);
    expect(ari.body.options.map((/** @type {any} */ o) => o.code)).toEqual([
      "20",
      "70",
      "80",
    ]);
    expect(ari.body.options[0].label).toBe("Food Service (20)");
    const g1 = await call(
      "viewer",
      "GET",
      "/api/v1/customers/reference/customer_group_1?salesOrgCode=2000&distributionChannelCode=70",
    );
    expect(g1.body.options.map((/** @type {any} */ o) => o.code)).toEqual([
      "OSD",
    ]);
    const g2 = await call(
      "viewer",
      "GET",
      "/api/v1/customers/reference/customer_group_2?salesOrgCode=1000&distributionChannelCode=41&customerGroup1Code=RSF",
    );
    expect(g2.body.options.map((/** @type {any} */ o) => o.code)).toEqual([
      "RWM",
      "RMS",
      "RGS",
      "RSS",
    ]);
    expect(
      (await call("viewer", "GET", "/api/v1/customers/reference/sales_office"))
        .status,
    ).toBe(400);
    const terms = await call(
      "viewer",
      "GET",
      "/api/v1/customers/reference/payment_terms",
    );
    expect(terms.body.options.map((/** @type {any} */ o) => o.label)).toContain(
      "Due in 7 days (0003)",
    );
    const partners = await call(
      "viewer",
      "GET",
      "/api/v1/customers/reference/sales_partner",
    );
    expect(partners.body.options.length).toBeGreaterThan(0); // fallback: active field/van sales employees
  });
  test("field list follows the sheet", async () => {
    const r = await call("viewer", "GET", "/api/v1/customers/fields");
    const json = await readReferenceJson();
    expect(r.body.fields.map((/** @type {any} */ f) => f.label)).toEqual(
      json.fields.map((/** @type {any} */ f) => f.field),
    );
  });
});

describe("SP-0170 geography", () => {
  test("dependent PSGC lists and postal codes", async () => {
    const regions = await call("viewer", "GET", "/api/v1/geography/regions");
    expect(regions.body.options).toHaveLength(18);
    const provinces = await call(
      "viewer",
      "GET",
      "/api/v1/geography/provinces?regionCode=0700000000",
    );
    expect(
      provinces.body.options.map((/** @type {any} */ p) => p.name),
    ).toContain("Cebu");
    const towns = await call(
      "viewer",
      "GET",
      "/api/v1/geography/municipalities?provinceCode=0702200000",
    );
    expect(towns.body.options.map((/** @type {any} */ p) => p.name)).toContain(
      "City of Mandaue",
    );
    const brgys = await call(
      "viewer",
      "GET",
      "/api/v1/geography/barangays?municipalityCode=0731300000",
    );
    expect(brgys.body.options.map((/** @type {any} */ p) => p.name)).toContain(
      "Banilad",
    );
    const zips = await call(
      "viewer",
      "GET",
      "/api/v1/geography/postal-codes?municipalityCode=0731300000",
    );
    expect(zips.body.options.map((/** @type {any} */ p) => p.code)).toEqual([
      "6014",
    ]);
    expect(
      (await call("viewer", "GET", "/api/v1/geography/provinces")).status,
    ).toBe(400);
    const [{ n }] = await h.db`select count(*)::int n from ph_barangays`;
    expect(n).toBe(42010);
    expect((await loadPhGeography(h.db)).loaded).toBe(false);
    // Missing areas/city classes are NULL, never the text "null" (shown in dropdowns).
    const [bad] =
      await h.db`select (select count(*)::int from ph_postal_codes where area='null') as area,
        (select count(*)::int from ph_municipalities where city_class='null') as cls,
        (select count(*)::int from ph_postal_codes where area is null) as missing`;
    expect(bad).toMatchObject({ area: 0, cls: 0 });
    expect(bad.missing).toBeGreaterThan(0);
  });
  test("SQL and JS one-line address agree", async () => {
    const parts = {
      roomStallNo: "Stall 4",
      floor: "2F",
      houseNo: "12",
      street1: "Gorordo Ave",
      street2: null,
      barangayName: "Apas",
      municipalityName: "City of Cebu",
      provinceName: "Cebu",
      postalCode: "6000",
    };
    const [{ line }] =
      await h.db`select customer_address_line(${parts.roomStallNo},${parts.floor},${parts.houseNo},${parts.street1},${parts.street2},${parts.barangayName},${parts.municipalityName},${parts.provinceName},${parts.postalCode}) as line`;
    expect(line).toBe(formatAddress(parts));
  });
});

describe("SP-0170 sample migration", () => {
  test("every sample store has the customer shape, same code as its accounting customer", async () => {
    /** @type {any[]} */ const rows =
      await h.db`select o.code,o.name,o.channel,p.sales_org_code,p.distribution_channel_code dc,p.customer_group1_code g1,p.customer_group2_code g2,p.customer_group_code cg,p.registered_name,p.completeness,c.code as customer_code
      from outlets o join customer_profiles p on p.outlet_id=o.id
      left join outlet_customer_links l on l.outlet_id=o.id and l.deleted_at is null and (l.effective_to is null or l.effective_to>now())
      left join customers c on c.id=l.customer_id where o.code like 'SMP-%'`;
    const [{ n }] =
      await h.db`select count(*)::int n from outlets where code like 'SMP-%' and deleted_at is null`;
    expect(rows.length).toBe(n);
    expect(n).toBe(301);
    for (const r of rows) {
      expect(r.sales_org_code).toBe("1000");
      expect(r.registered_name).toMatch(/^Sample /);
      if (r.customer_code) expect(r.customer_code).toBe(r.code);
    }
    /** @param {string} ch */
    const shape = (ch) => [
      ...new Set(
        rows
          .filter((r) => r.channel === ch)
          .map((r) => `${r.dc}/${r.g1}/${r.g2}/${r.cg}`),
      ),
    ];
    const sari = rows.filter((r) => r.channel === "gt" && /sari/i.test(r.name));
    expect([
      ...new Set(sari.map((r) => `${r.dc}/${r.g1}/${r.g2}/${r.cg}`)),
    ]).toEqual(["41/RSF/RSS/74"]);
    expect([
      ...new Set(
        rows
          .filter((r) => r.channel === "gt" && !/sari/i.test(r.name))
          .map((r) => `${r.dc}/${r.g1}/${r.g2}`),
      ),
    ]).toEqual(["30/KAS3/GGS"]);
    expect(shape("pmot")).toEqual(["41/RSF/RWM/82"]);
    expect(shape("supermarket")).toEqual(["30/KAS3/GSS/74"]);
    expect(shape("kas")).toEqual(["10/KAS2/KAL/74"]);
    expect(rows.filter((r) => r.customer_code).length).toBe(300);
  });
  test("migrated samples pass the shared complete-level validation", async () => {
    const [o] = await h.db`select id from outlets where code='SMP-C0001'`;
    const c = await readCustomer(h.db, o.id);
    const result = validateCustomer(c, {
      level: "complete",
      lists: await referenceRows(h.db),
      geography: await resolveGeography(h.db, c),
    });
    expect(result.errors).toEqual([]);
    expect(c.completeness).toBe("complete");
    expect(c.shipTos).toHaveLength(1);
    expect(c.distributionChannelName).toBe("Route Sales");
  });
  test("analytics reads the Distribution Channel; channel targets follow it", async () => {
    const channels = (
      await h.db`select distinct channel from analytics_store_scope where code like 'SMP-%' order by 1`
    ).map((/** @type {any} */ r) => r.channel);
    expect(channels).toEqual(["General Trade", "Key Accounts", "Route Sales"]);
    const keys = (
      await h.db`select distinct target_key from sales_targets where level='channel' and deleted_at is null order by 1`
    ).map((/** @type {any} */ r) => r.target_key);
    expect(keys).toEqual(["General Trade", "Key Accounts", "Route Sales"]);
  });
  test("a non-sample (real) store gets an honest draft: nothing invented, its accounting name kept", async () => {
    const [o] =
      await h.db`insert into outlets(organization_id,code,name,status,channel,address,custodian_org_unit_id,created_by) values('sunpride','REAL-0001','Tindahan ni Mang Ben','active','pmot','5 Real St, Lapu-Lapu',${UNIT},'7c1f0000-0000-4000-8000-000000000001') returning id`;
    await h.db`insert into outlet_contacts(outlet_id,ordinal,name,phone) values(${o.id},0,'Ben Reyes','+63 917 222 3333')`;
    const [acct] =
      await h.db`insert into customers(code,name,channel,territory,credit_limit,active) values('C-REAL-1','Reyes Trading Corp.','pmot','T1',5000,true) returning id`;
    await h.db`insert into outlet_customer_links(outlet_id,customer_id,source,effective_from,actor_subject,reason) values(${o.id},${acct.id},'manual',now() - interval '1 day','fixture','fixture')`;
    const [{ r }] =
      await h.db`select customer_master_backfill('test:real') as r`;
    expect(r.realDrafts).toBeGreaterThanOrEqual(1);
    const c = await readCustomer(h.db, o.id);
    expect(c).toMatchObject({
      code: "C-REAL-1", // the store takes its accounting customer's code (rule 2)
      completeness: "draft",
      registeredName: "Reyes Trading Corp.",
      customerAddress: "5 Real St, Lapu-Lapu",
      mobileNo: "09172223333",
      distributionChannelCode: "41",
      customerGroupCode: "82",
      regionCode: null,
      street1: null,
      taxClassificationCode: null,
      paymentTermsCode: null,
      salesOfficeCode: null,
      deliveringPlantCode: null,
    });
    expect(c.shipTos[0]).toMatchObject({
      contactPerson: "Ben Reyes",
      mobileNo: "09172223333",
    });
    const [kept] = await h.db`select name from customers where id=${acct.id}`;
    expect(kept.name).toBe("Reyes Trading Corp.");
  });
});

describe("SP-0170 customer writer", () => {
  /** @type {string} */ let id;
  test("create: new shape, same-as-customer ship-to, accounting customer 1:1 with the same code", async () => {
    const r = await call(
      "admin",
      "POST",
      "/api/v1/customers",
      {
        custodianOrgUnitId: UNIT,
        customer: customer({ contactPerson: "Rosa" }),
        reason: "New account",
      },
      crypto.randomUUID(),
    );
    if (r.status !== 200) console.log(JSON.stringify(r.body));
    expect(r.status).toBe(200);
    id = r.body.id;
    expect(r.body).toMatchObject({
      status: "prospect",
      completeness: "complete",
      customerAddress: "12 Gorordo Ave, Apas, City of Cebu, Cebu 6000",
      mobileNo: "09171234567",
      email: "rosa@example.ph",
      tin: "123-456-789",
      distributionChannelName: "Route Sales",
      customerGroup2Name: "Sari-Sari Store",
      paymentTermsName: "Due in 7 days",
      pinStatus: "pending",
      legacyChannel: "41",
    });
    expect(r.body.shipTos).toEqual([
      expect.objectContaining({
        ordinal: 0,
        sameAsCustomer: true,
        contactPerson: "Rosa",
        shipToParty: "Aling Rosa Store",
        shipToAddress: "12 Gorordo Ave, Apas, City of Cebu, Cebu 6000",
        mobileNo: "09171234567",
      }),
    ]);
    expect(await accounting(id)).toEqual([
      {
        code: r.body.code,
        name: "Aling Rosa Store",
        active: true,
        credit: 15000,
      },
    ]);
  });
  test("SP-0260 creates, reopens and edits 4 and 5-digit TIN branches without losing zeroes", async () => {
    const created = await call(
      "admin",
      "POST",
      "/api/v1/customers",
      {
        custodianOrgUnitId: UNIT,
        customer: customer({
          customerName: "Branch TIN sample",
          firstName: "Branch TIN",
          lastName: "sample",
          tin: "00100200300123",
        }),
      },
      crypto.randomUUID(),
    );
    expect(created.status).toBe(200);
    expect(created.body.tin).toBe("001-002-003-00123");
    const customerId = created.body.id;
    for (const [raw, expected] of [
      ["00100200300123", "001-002-003-00123"],
      ["001-002-003-0012", "001-002-003-0012"],
      ["0010020030012", "001-002-003-0012"],
      ["001-002-003-00123", "001-002-003-00123"],
    ]) {
      const saved = await call(
        "admin",
        "PUT",
        `/api/v1/customers/${customerId}`,
        { customer: { tin: raw } },
      );
      expect(saved.status).toBe(200);
      expect(saved.body.tin).toBe(expected);
      const reopened = await call(
        "admin",
        "GET",
        `/api/v1/customers/${customerId}`,
      );
      expect(reopened.status).toBe(200);
      expect(reopened.body.tin).toBe(expected);
      const [stored] =
        await h.db`select tin from customer_profiles where outlet_id=${customerId}`;
      expect(stored.tin).toBe(expected);
    }
  });
  test("SP-0239 update keeps both records in step and preserves their assigned number", async () => {
    const original = await readCustomer(h.db, id);
    const r = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      customer: {
        firstName: "Aling Rosa",
        lastName: "Mini Mart",
        customerName: "Aling Rosa Mini Mart",
        creditLimit: 20000,
        shipTos: [
          { sameAsCustomer: true, contactPerson: "Rosa" },
          {
            shipToParty: "Rosa Warehouse",
            shipToAddress: "Lot 5, Banilad, City of Mandaue",
            contactPerson: "Ben",
            mobileNo: "09181234567",
            email: "ben@example.ph",
          },
        ],
      },
      code: "CM-ROSA-001",
    });
    expect(r.status).toBe(200);
    expect(r.body.code).toBe(original.code);
    expect(r.body.shipTos.map((/** @type {any} */ s) => s.shipToParty)).toEqual(
      ["Aling Rosa Mini Mart", "Rosa Warehouse"],
    );
    expect(await accounting(id)).toEqual([
      {
        code: original.code,
        name: "Aling Rosa Mini Mart",
        active: true,
        credit: 20000,
      },
    ]);
    const [{ n }] =
      await h.db`select count(*)::int n from customers where id=${original.accountingCustomerId} or name like 'Aling Rosa%'`;
    expect(n).toBe(1);
  });
  test("SP-0213 missing office details refuse create/update without changing saved records", async () => {
    const counts = async () =>
      (
        await h.db`select
      (select count(*)::int from outlets) outlets,
      (select count(*)::int from customer_profiles) profiles,
      (select count(*)::int from customer_ship_tos) ship_tos,
      (select count(*)::int from customers) accounting,
      (select count(*)::int from outlet_customer_links) links,
      (select count(*)::int from outlet_pins) pins,
      (select count(*)::int from audit_logs) audits,
      (select count(*)::int from master_command_receipts) receipts`
      )[0];
    const before = await counts();
    // Empty, explicit cleared values and whitespace must not bypass any section.
    const cases = [{ registeredName: null }, { postalCode: "123" }];
    const saved = await readCustomer(h.db, id);
    for (const missing of cases) {
      const create = await call(
        "admin",
        "POST",
        "/api/v1/customers",
        {
          custodianOrgUnitId: UNIT,
          customer: customer(missing),
        },
        crypto.randomUUID(),
      );
      expect(create.status, JSON.stringify(missing)).toBe(422);
      expect(create.body.error.code).toBe("validation_failed");
      const update = await call(
        "admin",
        "PUT",
        `/api/v1/customers/${id}`,
        {
          customer: missing,
        },
        crypto.randomUUID(),
      );
      expect(update.status, JSON.stringify(missing)).toBe(422);
      expect(update.body.error.code).toBe("validation_failed");
    }
    expect(await readCustomer(h.db, id)).toEqual(saved);
    expect(await counts()).toEqual(before);
    // Existing incomplete profiles remain readable, but office edits must finish them.
    await h.db`update customer_profiles set registered_name=null,street1=null,completeness='draft' where outlet_id=${id}`;
    const incomplete = await readCustomer(h.db, id);
    const unfinished = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      customer: { tradeName: "Changed without completing" },
    });
    expect(unfinished.status).toBe(422);
    const approval = await call(
      "manager",
      "POST",
      `/api/v1/customers/${id}/approve`,
      {},
    );
    expect(approval.status).toBe(422);
    expect(approval.body.error.details.errors).toContainEqual(
      expect.objectContaining({ field: "registeredName", code: "required" }),
    );
    expect(await readCustomer(h.db, id)).toEqual(incomplete);
    const finished = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      customer: {
        registeredName: saved.registeredName,
        street1: saved.street1,
      },
    });
    expect(finished.status).toBe(200);
    expect(finished.body.completeness).toBe("complete");
    // Active records cannot be made incomplete either; omitted fields still stay stored.
    expect(
      (await call("manager", "POST", `/api/v1/customers/${id}/approve`, {}))
        .status,
    ).toBe(200);
    const active = await readCustomer(h.db, id);
    const refused = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      customer: { registeredName: "  " },
    });
    expect(refused.status).toBe(422);
    expect(await readCustomer(h.db, id)).toEqual(active);
    const edited = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      customer: { tradeName: null, email: "", creditLimit: null },
    });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({
      status: "active",
      completeness: "complete",
      registeredName: active.registeredName,
    });
  });
  test("dependent-list and format errors use the client's labels", async () => {
    const r = await call("admin", "POST", "/api/v1/customers", {
      custodianOrgUnitId: UNIT,
      customer: customer({
        salesOrgCode: "2000",
        distributionChannelCode: "30",
        mobileNo: "12345",
        postalCode: "6014",
      }),
    });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("validation_failed");
    const errors = r.body.error.details.errors
      .map((/** @type {any} */ e) => `${e.label}:${e.code}`)
      .sort();
    expect(errors).toEqual([
      "Customer Grp 1:not_for_channel",
      "Customer Grp 2:not_for_group1",
      "Delivering Plant:not_for_sales_org",
      "Distribution Channel:not_for_sales_org",
      "Mobile No.:invalid_mobile",
      "Mobile No.:invalid_mobile",
      "Sales Office:not_for_sales_org",
    ]);
  });
  test("office saves require complete; a complete prospect can then be approved", async () => {
    const draft = await call("admin", "POST", "/api/v1/customers", {
      custodianOrgUnitId: UNIT,
      customer: { customerName: "Field draft store" },
    });
    expect(draft.status).toBe(422);
    const labels = draft.body.error.details.errors.map(
      (/** @type {any} */ e) => e.label,
    );
    expect(labels).toContain("Registered Name");
    expect(labels).not.toContain("Terms of payment");
    expect(labels).not.toContain("Geographical Coordinates");
    const filled = await call("admin", "POST", "/api/v1/customers", {
      custodianOrgUnitId: UNIT,
      customer: customer({
        customerName: "Field draft store",
        distributionChannelCode: "20",
        customerGroup1Code: "FRT",
        customerGroup2Code: null,
        shipTos: [{ sameAsCustomer: true, contactPerson: "Owner" }],
      }),
    });
    expect(filled.status).toBe(200);
    expect(filled.body).toMatchObject({
      completeness: "complete",
      status: "prospect",
    });
    expect((await accounting(filled.body.id))[0].code).toBe(filled.body.code);
    const ok = await call(
      "manager",
      "POST",
      `/api/v1/customers/${filled.body.id}/approve`,
      { reason: "Complete" },
    );
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("active");
  });
  test("SP-0263 explicit drafts can be reopened and completed, but cannot be approved while incomplete", async () => {
    const body = {
      custodianOrgUnitId: UNIT,
      saveAsDraft: true,
      customer: { customerName: "SP263 Sample Draft" },
    };
    const requestKey = crypto.randomUUID();
    const made = await call(
      "admin",
      "POST",
      "/api/v1/customers",
      body,
      requestKey,
    );
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const draftId = made.body.id;
    expect(made.body).toMatchObject({
      customerName: "SP263 Sample Draft",
      status: "prospect",
      completeness: "draft",
      registeredName: null,
      mobileNo: null,
    });
    expect(await accounting(draftId)).toHaveLength(0);
    const replay = await call(
      "admin",
      "POST",
      "/api/v1/customers",
      body,
      requestKey,
    );
    expect(replay.body.id).toBe(draftId);
    const reopened = await call("admin", "GET", `/api/v1/customers/${draftId}`);
    expect(reopened.body).toMatchObject({ id: draftId, completeness: "draft" });
    const before = await readCustomer(h.db, draftId);
    const denied = await call(
      "manager",
      "POST",
      `/api/v1/customers/${draftId}/approve`,
      {},
    );
    expect(denied.status).toBe(422);
    expect(await readCustomer(h.db, draftId)).toEqual(before);
    const ordinary = await call(
      "admin",
      "PUT",
      `/api/v1/customers/${draftId}`,
      {
        customer: { tradeName: "Still missing registered name" },
      },
    );
    expect(ordinary.status).toBe(422);
    const partial = await call("admin", "PUT", `/api/v1/customers/${draftId}`, {
      saveAsDraft: true,
      expectedUpdatedAt: before.updatedAt,
      customer: { registeredName: "Sample Registration" },
    });
    expect(partial.status, JSON.stringify(partial.body)).toBe(200);
    expect(partial.body).toMatchObject({
      id: draftId,
      completeness: "complete",
      registeredName: "Sample Registration",
    });
    const invalid = await call("admin", "PUT", `/api/v1/customers/${draftId}`, {
      saveAsDraft: true,
      customer: { mobileNo: "12345" },
    });
    expect(invalid.status).toBe(422);
    const filled = await call("admin", "PUT", `/api/v1/customers/${draftId}`, {
      customer: customer({
        customerName: "SP263 Sample Draft",
        shipTos: [{ sameAsCustomer: true, contactPerson: "Sample Owner" }],
      }),
    });
    expect(filled.status, JSON.stringify(filled.body)).toBe(200);
    expect(filled.body).toMatchObject({
      id: draftId,
      code: made.body.code,
      status: "prospect",
      completeness: "complete",
    });
    expect((await accounting(draftId))[0].code).toBe(made.body.code);
    const approved = await call(
      "manager",
      "POST",
      `/api/v1/customers/${draftId}/approve`,
      {},
    );
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({
      id: draftId,
      status: "active",
      completeness: "complete",
    });
    const active = await readCustomer(h.db, draftId);
    const cannotDowngrade = await call(
      "admin",
      "PUT",
      `/api/v1/customers/${draftId}`,
      {
        saveAsDraft: true,
        customer: { registeredName: null },
      },
    );
    expect(cannotDowngrade.status).toBe(422);
    expect(await readCustomer(h.db, draftId)).toEqual(active);
    expect(
      (await call("viewer", "POST", "/api/v1/customers", body)).status,
    ).toBe(403);
  });
  test("SP-0263 a completely blank enrollment stays blank in its saved draft and still requires a name for approval", async () => {
    const made = await call("admin", "POST", "/api/v1/customers", {
      custodianOrgUnitId: UNIT,
      saveAsDraft: true,
      customer: {},
    });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect(made.body).toMatchObject({
      customerName: "",
      completeness: "draft",
      status: "prospect",
    });
    const id = made.body.id;
    const reopened = await call("admin", "GET", `/api/v1/customers/${id}`);
    expect(reopened.body.customerName).toBe("");
    expect(
      (await call("manager", "POST", `/api/v1/customers/${id}/approve`, {}))
        .status,
    ).toBe(422);
    expect(await accounting(id)).toHaveLength(0);
    const named = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      saveAsDraft: true,
      customer: { customerName: "Sample named draft" },
    });
    expect(named.status, JSON.stringify(named.body)).toBe(200);
    expect(named.body.customerName).toBe("Sample named draft");
    const cleared = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      saveAsDraft: true,
      customer: { customerName: " \t ", firstName: "", lastName: "" },
    });
    expect(cleared.status, JSON.stringify(cleared.body)).toBe(200);
    expect(cleared.body.customerName).toBe("");
    expect(cleared.body.code).toBe(made.body.code);
  });
  test("ADP block only for Distributive Trade", async () => {
    const missing = await call("admin", "POST", "/api/v1/customers", {
      custodianOrgUnitId: UNIT,
      customer: customer({
        distributionChannelCode: "40",
        customerGroup1Code: "ADP",
        customerGroup2Code: "DSS",
      }),
    });
    expect(missing.status).toBe(200);
    expect(missing.body.completeness).toBe("complete");
    expect(missing.body.fieldMissing).toBeNull();
  });
  test("deactivate takes the accounting customer with it", async () => {
    const r = await call(
      "admin",
      "POST",
      `/api/v1/customers/${id}/deactivate`,
      { reason: "Closed" },
    );
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("inactive");
    expect((await accounting(id))[0].active).toBe(false);
  });
  test("EDGE-006/WEB-041 code search is tolerant: anywhere, any case, dashes/spaces, letter O for zero", async () => {
    /** @param {string} q */
    const codes = async (q) =>
      (
        await call(
          "admin",
          "GET",
          `/api/v1/customers?limit=200&offset=0&q=${encodeURIComponent(q)}`,
        )
      ).body.rows.map((/** @type {any} */ r) => r.code);
    for (const q of [
      "SMP-C0069",
      "SMP-CO069",
      "smpc0069",
      "smp c 0069",
      "SMP-C-0069",
      "c0069",
      "C0O69",
    ])
      expect([q, await codes(q)]).toEqual([
        q,
        expect.arrayContaining(["SMP-C0069"]),
      ]);
    expect(await codes("SMP-C0070")).not.toContain("SMP-C0069");
    expect(await codes("SMP-C690")).not.toContain("SMP-C0069");
    // Wildcards stay literal (EDGE-005).
    expect(await codes("%")).toEqual([]);
    expect(await codes("_")).toEqual([]);
  });
  test("SP-0175 name search is tolerant (spaces, hyphens, one typo) and duplicate check matches the customer's mobile and near-miss names", async () => {
    const made = await call(
      "admin",
      "POST",
      "/api/v1/customers",
      {
        custodianOrgUnitId: UNIT,
        customer: customer({
          firstName: "Aling Nena",
          lastName: "Sari-Sari Store",
          customerName: "Aling Nena Sari-Sari Store",
          registeredName: "Nena Dela Paz",
          mobileNo: "09185550199",
          // Keep a distinct valid pin so duplicate assertions still isolate name/phone.
          latitude: 10.5,
          longitude: 124.1,
        }),
        reason: "SP-0175 search",
      },
      crypto.randomUUID(),
    );
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    /** @param {string} q */
    const names = async (q) =>
      (
        await call(
          "admin",
          "GET",
          `/api/v1/customers?limit=200&offset=0&q=${encodeURIComponent(q)}`,
        )
      ).body.rows.map((/** @type {any} */ r) => r.customerName);
    for (const q of [
      "Aling Nina",
      "alingnena",
      "aling-nena",
      "ALING  NENA",
      "sari sari aling",
    ])
      expect([q, await names(q)]).toEqual([
        q,
        expect.arrayContaining(["Aling Nena Sari-Sari Store"]),
      ]);
    expect(await names("Mang Kanor")).not.toContain(
      "Aling Nena Sari-Sari Store",
    );
    // "Who added what": the creator and the Manila day are listed and filterable.
    const list = await call(
      "admin",
      "GET",
      `/api/v1/customers?limit=200&offset=0&q=${encodeURIComponent("Aling Nena")}`,
    );
    const row = list.body.rows.find(
      (/** @type {any} */ r) => r.id === made.body.id,
    );
    expect(row.addedAt).toBeGreaterThan(0);
    expect(Array.isArray(list.body.adders)).toBe(true);
    const today = new Date(Date.now() + 8 * 3_600_000)
      .toISOString()
      .slice(0, 10);
    const onDay = await call(
      "admin",
      "GET",
      `/api/v1/customers?limit=200&offset=0&addedOn=${today}`,
    );
    expect(onDay.body.rows.map((/** @type {any} */ r) => r.id)).toContain(
      made.body.id,
    );
    const otherDay = await call(
      "admin",
      "GET",
      `/api/v1/customers?limit=200&offset=0&addedOn=2020-01-01`,
    );
    expect(
      otherDay.body.rows.map((/** @type {any} */ r) => r.id),
    ).not.toContain(made.body.id);
    if (row.addedById) {
      const by = await call(
        "admin",
        "GET",
        `/api/v1/customers?limit=200&offset=0&addedBy=${row.addedById}`,
      );
      expect(by.body.rows.map((/** @type {any} */ r) => r.id)).toContain(
        made.body.id,
      );
    }
    expect(
      (await call("admin", "GET", "/api/v1/customers?addedOn=nope")).status,
    ).toBe(400);
    // Duplicate check (the office Add form and the phone call the same endpoint).
    await h.db`delete from rate_limits where bucket_key like 'dupcheck:%'`;
    /** @param {any} body */
    const dup = async (body) =>
      (
        await call(
          "admin",
          "POST",
          "/api/v1/masters/census/duplicate-check",
          body,
        )
      ).body.candidates
        .filter((/** @type {any} */ c) => c.id === made.body.id)
        .map((/** @type {any} */ c) => c.reasons);
    expect(
      await dup({ name: "Totally different", phone: "+63 918 555 0199" }),
    ).toEqual([["phone"]]);
    expect(await dup({ name: "Aling Nina Store" })).toEqual([["name"]]);
    expect(await dup({ name: "alingnena" })).toEqual([["name"]]);
    // The field app's body (name, phone, GPS point; no new APK needed).
    expect(
      await dup({ name: "Aling Nina", latitude: 10.3312, longitude: 123.9056 }),
    ).toEqual([["name"]]);
    expect(
      await dup({
        name: "Other",
        phone: "09185550199",
        latitude: 10.3312,
        longitude: 123.9056,
      }),
    ).toEqual([["phone"]]);
    expect(
      await dup({
        name: "Aling Nina",
        barangay: "Somewhere Else",
        municipality: "Far City",
      }),
    ).toEqual([]);
  });
  test("SP-0421 list details resolve current responsibility and searched supervisors without exposing extra people", async () => {
    const [assigned] =
      await h.db`select o.code,p.name as salesperson,u.name as branch from outlet_assignments a
      join outlets o on o.id=a.outlet_id join territory_ownerships own on own.territory_id=a.territory_id
      join org_units u on u.id=own.org_unit_id join route_salespeople rp on rp.route_id=a.route_id join profiles p on p.id=rp.profile_id
      where a.deleted_at is null and a.effective_from<=now() and (a.effective_to is null or a.effective_to>now())
      and rp.deleted_at is null and rp.effective_from<=now() and (rp.effective_to is null or rp.effective_to>now())
      and own.deleted_at is null and own.effective_from<=now() and (own.effective_to is null or own.effective_to>now()) limit 1`;
    expect(assigned).toBeDefined();
    const customers = await call(
      "admin",
      "GET",
      `/api/v1/customers?q=${encodeURIComponent(assigned.code)}&limit=5`,
    );
    expect(customers.status).toBe(200);
    const row = customers.body.rows.find(
      (/** @type {any} */ r) => r.code === assigned.code,
    );
    expect(row.branchName).toBe(assigned.branch);
    expect(row.responsibleNames).toContain(assigned.salesperson);
    const [person] =
      await h.db`select p.email,s.name as supervisor,pos.label as position from profiles p
      join employee_assignments a on a.profile_id=p.id and a.deleted_at is null and a.effective_from<=now() and (a.effective_to is null or a.effective_to>now())
      join profiles s on s.id=a.supervisor_id join positions pos on pos.id=a.position_id where p.email='agent@sunpride.test'`;
    const people = await call(
      "viewer",
      "GET",
      `/api/v1/people/list?q=${encodeURIComponent(person.email)}&paginationOpts=${encodeURIComponent(JSON.stringify({ numItems: 1, cursor: null }))}`,
    );
    expect(people.status).toBe(200);
    expect(people.body.page).toHaveLength(1);
    expect(people.body.page[0]).toMatchObject({
      email: person.email,
      supervisorName: person.supervisor,
      positionLabel: person.position,
    });
    expect(
      people.body.page.some(
        (/** @type {any} */ p) => p.name === person.supervisor,
      ),
    ).toBe(false);
  });
  test("list, filters and permissions", async () => {
    const list = await call(
      "viewer",
      "GET",
      "/api/v1/customers?distributionChannelCode=10&limit=5",
    );
    expect(list.status).toBe(200);
    expect(list.body.rows).toHaveLength(5);
    expect(
      list.body.rows.every(
        (/** @type {any} */ r) => r.distributionChannelName === "Key Accounts",
      ),
    ).toBe(true);
    expect(list.body.nextCursor).toBeTruthy();
    const paged = await call(
      "viewer",
      "GET",
      "/api/v1/customers?distributionChannelCode=10&limit=2&offset=2",
    );
    expect(paged.status).toBe(200);
    expect(paged.body.rows.map((/** @type {any} */ r) => r.code)).toEqual(
      list.body.rows.slice(2, 4).map((/** @type {any} */ r) => r.code),
    );
    expect(paged.body.total).toBeGreaterThanOrEqual(5);
    expect(paged.body.rows[0]).toHaveProperty("registeredName");
    const office = list.body.rows.find(
      (/** @type {any} */ r) => r.salesOfficeCode,
    )?.salesOfficeCode;
    if (office) {
      const byOffice = await call(
        "viewer",
        "GET",
        `/api/v1/customers?salesOfficeCode=${office}&limit=200`,
      );
      expect(
        byOffice.body.rows.every(
          (/** @type {any} */ r) => r.salesOfficeCode === office,
        ),
      ).toBe(true);
    }
    const none = await call(
      "viewer",
      "GET",
      "/api/v1/customers?customerGroup2Code=__none__&offset=0",
    );
    expect(none.body).toMatchObject({ rows: [], total: 0 });
    // WEB-040: chip counts follow search/filters but not the chosen status.
    const all = await call(
      "viewer",
      "GET",
      "/api/v1/customers?distributionChannelCode=10&limit=200&offset=0",
    );
    const sc = all.body.statusCounts;
    expect(sc.all).toBe(all.body.total);
    expect(sc.prospect + sc.active + sc.inactive).toBe(sc.all);
    const active = await call(
      "viewer",
      "GET",
      "/api/v1/customers?distributionChannelCode=10&status=active&limit=200&offset=0",
    );
    expect(active.body.statusCounts).toEqual(sc);
    expect(active.body.total).toBe(sc.active);
    const inactiveOnly = await call(
      "viewer",
      "GET",
      "/api/v1/customers?distributionChannelCode=10&status=inactive&limit=200&offset=0",
    );
    expect(inactiveOnly.body.statusCounts).toEqual(sc);
    expect(
      (
        await call("viewer", "POST", "/api/v1/customers", {
          custodianOrgUnitId: UNIT,
          customer: customer(),
        })
      ).status,
    ).toBe(403);
    const v = await call("viewer", "POST", "/api/v1/customers/validate", {
      level: "complete",
      customer: customer({
        customerGroup2Code: null,
        shipTos: [{ sameAsCustomer: true, contactPerson: "Rosa" }],
      }),
    });
    expect(v.body).toMatchObject({
      ok: true,
      errors: [],
    });
  });
  test("field capture: enrolment carries all fields; optional office edits; approval allocates the code for both records", async () => {
    const [agent] =
      await h.db`select p.user_id,p.org_unit_id from profiles p where p.email='agent@sunpride.test'`;
    const [file] =
      await h.db`insert into files(purpose,sha256,mime,size,status,created_by) values('outlet_photo',${"a".repeat(64)},'image/jpeg',100,'stored',${agent.user_id}) returning id`;
    const proposed = await call(
      "agent",
      "POST",
      "/api/v1/outlets/enrolment/propose",
      {
        name: "Field Sari-sari",
        address: "Near the chapel",
        contactName: "Owner Ana",
        contactPhone: "09170000001",
        latitude: 10.3,
        longitude: 123.9,
        photoStorageIds: [file.id],
        clientRequestId: crypto.randomUUID(),
        customer: {
          registeredName: "Ana Santos",
          taxClassificationCode: "1",
          salesOfficeCode: "100",
          paymentTermsCode: "0003",
          pricingProcedureCode: "2",
          deliveringPlantCode: "1000",
          customerGroupCode: "74",
          salesOrgCode: "1000",
          distributionChannelCode: "41",
          customerGroup1Code: "RSF",
          customerGroup2Code: "RSS",
          mobileNo: "09170000001",
          typeOfBusiness: "Sole Proprietor",
          regionCode: "0700000000",
          provinceCode: "0702200000",
          municipalityCode: "0730600000",
          barangayCode: "0730600003",
          street1: "Gorordo Ave",
          postalCode: null,
        },
      },
    );
    if (proposed.status !== 200) console.log(JSON.stringify(proposed.body));
    expect(proposed.status).toBe(200);
    const outletId = proposed.body.outletId;
    const draft = await readCustomer(h.db, outletId);
    expect(draft).toMatchObject({
      completeness: "complete",
      distributionChannelName: "Route Sales",
      customerAddress: "Gorordo Ave, Apas, City of Cebu, Cebu",
      postalCode: null,
      fieldMissing: null,
      legacyChannel: "41",
    });
    expect(draft.shipTos).toEqual([
      expect.objectContaining({
        sameAsCustomer: true,
        contactPerson: "Owner Ana",
        mobileNo: "09170000001",
      }),
    ]);
    expect(await accounting(outletId)).toEqual([]);
    // The office approval queue lists the field capture (active under a provisional code so
    // the rep can visit it). SP-0178: the Prospect filter/count lists the same stores, Active does not.
    const queue = async () =>
      (
        await call(
          "manager",
          "GET",
          "/api/v1/customers?awaitingApproval=true&limit=200&offset=0",
        )
      ).body.rows.map((/** @type {any} */ r) => r.id);
    expect(await queue()).toContain(outletId);
    expect(
      (
        await call(
          "manager",
          "GET",
          "/api/v1/customers?status=prospect&limit=200",
        )
      ).body.rows.map((/** @type {any} */ r) => r.id),
    ).toContain(outletId);
    const counted = await call(
      "manager",
      "GET",
      "/api/v1/customers?status=active&limit=200&offset=0",
    );
    expect(counted.body.rows.map((/** @type {any} */ r) => r.id)).not.toContain(
      outletId,
    );
    const waitingTotal = (
      await call(
        "manager",
        "GET",
        "/api/v1/customers?awaitingApproval=true&limit=1&offset=0",
      )
    ).body.total;
    expect(counted.body.statusCounts.prospect).toBe(waitingTotal);
    const completed = await call(
      "admin",
      "PUT",
      `/api/v1/customers/${outletId}`,
      {
        customer: {
          firstName: "Ana",
          lastName: "Santos",
          registeredName: "Ana Santos",
          taxClassificationCode: "1",
          customerGroupCode: "74",
          paymentTermsCode: "ZC03",
          pricingProcedureCode: "2",
          deliveringPlantCode: "1000",
          salesOfficeCode: "100",
        },
      },
    );
    expect(completed.status).toBe(200);
    expect(completed.body.completeness).toBe("complete");
    // Optional office edits do not yet make an accounting customer: its code is still
    // provisional and must never reach AR/SAP.
    expect(await accounting(outletId)).toEqual([]);
    const approved = await call(
      "manager",
      "POST",
      `/api/v1/customers/${outletId}/approve`,
      { reason: "Checked" },
    );
    expect(approved.status).toBe(200);
    expect(approved.body.code).toMatch(/^SP\d{6}$/);
    expect(approved.body.enrolmentStatus).toBe("approved");
    expect((await accounting(outletId))[0]).toMatchObject({
      code: approved.body.code,
      active: true,
    });
    expect(await queue()).not.toContain(outletId);
    // E2E-006: the approved customer reaches the proposing agent's phone: it is assigned to the agent's current
    // territory (the coverage the phone's customer list reads), not left without any assignment.
    const assigned =
      await h.db`select a.territory_id from outlet_assignments a join territory_salespeople s on s.territory_id=a.territory_id
        join profiles p on p.id=s.profile_id
        where a.outlet_id=${outletId} and a.deleted_at is null and a.effective_to is null
          and p.email='agent@sunpride.test' and s.deleted_at is null and (s.effective_to is null or s.effective_to>now())`;
    expect(assigned.length).toBe(1);
    // SP-0178: with or without a territory, the creator's phone lists his approved store ("my added
    // stores": bootstrap outlets + manifest fence), so it shows after one Sync.
    const [me] =
      await h.db`select id from profiles where email='agent@sunpride.test'`;
    const mineAdded = await addedByProfileOutlets(h.db, me.id);
    expect(
      mineAdded.find((/** @type {any} */ o) => o.id === outletId),
    ).toMatchObject({ code: approved.body.code });
    // SP-0176: the proposing agent's phone gets the decision WITH the final Customer Code in one read.
    const [enrol] =
      await h.db`select client_request_id from outlet_enrolments where outlet_id=${outletId}`;
    const mine = await call(
      "agent",
      "GET",
      "/api/v1/masters/census/my-changes",
    );
    expect(
      mine.body.customers.find(
        (/** @type {any} */ c) =>
          c.captureId === String(enrol.client_request_id),
      ),
    ).toMatchObject({
      outletId,
      decision: "accepted",
      code: approved.body.code,
    });
  });
  test("an approver or office admin can reject a field capture (old New store approvals' Reject): inactive, no accounting customer", async () => {
    const captureId = crypto.randomUUID();
    const [agent] =
      await h.db`select p.user_id from profiles p where p.email='agent@sunpride.test'`;
    const [file] =
      await h.db`insert into files(purpose,sha256,mime,size,status,created_by) values('outlet_photo',${"b".repeat(64)},'image/jpeg',100,'stored',${agent.user_id}) returning id`;
    const proposed = await call(
      "agent",
      "POST",
      "/api/v1/outlets/enrolment/propose",
      {
        name: "Wrong Field Store",
        address: "Nowhere",
        contactName: "Someone",
        contactPhone: "09170000002",
        latitude: 10.3,
        longitude: 123.9,
        photoStorageIds: [file.id],
        clientRequestId: captureId,
        customer: {
          registeredName: "Ana Santos",
          taxClassificationCode: "1",
          salesOfficeCode: "100",
          paymentTermsCode: "0003",
          pricingProcedureCode: "2",
          deliveringPlantCode: "1000",
          customerGroupCode: "74",
          salesOrgCode: "1000",
          distributionChannelCode: "41",
          customerGroup1Code: "RSF",
          customerGroup2Code: "RSS",
          mobileNo: "09170000002",
          typeOfBusiness: "Sole Proprietor",
          regionCode: "0700000000",
          provinceCode: "0702200000",
          municipalityCode: "0730600000",
          barangayCode: "0730600003",
          street1: "Gorordo Ave",
          postalCode: "6000",
        },
      },
    );
    expect(proposed.status).toBe(200);
    const outletId = proposed.body.outletId;
    const path = `/api/v1/customers/${outletId}/reject`;
    // Office admins (the client's project test team) approve and reject new customers too.
    // Loosened (jc): the reject reason is optional; this flow still gives one.
    const rejected = await call("admin", "POST", path, {
      reason: "Duplicate of an existing store",
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body).toMatchObject({
      status: "inactive",
      enrolmentStatus: "rejected",
    });
    expect(await accounting(outletId)).toEqual([]);
    // SP-0178: a rejected store never reaches the creator's Customers list.
    const [me] =
      await h.db`select id from profiles where email='agent@sunpride.test'`;
    expect(
      (await addedByProfileOutlets(h.db, me.id)).map(
        (/** @type {any} */ o) => o.id,
      ),
    ).not.toContain(outletId);
    // E2E-008: the proposing agent's phone learns the rejection and its reason (Saved customers row).
    const mine = await call(
      "agent",
      "GET",
      "/api/v1/masters/census/my-changes",
    );
    expect(mine.status).toBe(200);
    expect(
      mine.body.customers.find(
        (/** @type {any} */ c) => c.captureId === captureId,
      ),
    ).toMatchObject({
      outletId,
      decision: "rejected",
      reason: "Duplicate of an existing store",
      code: null,
    });
    const other = await call(
      "manager",
      "GET",
      "/api/v1/masters/census/my-changes",
    );
    expect(
      (other.body.customers ?? []).some(
        (/** @type {any} */ c) => c.captureId === captureId,
      ),
    ).toBe(false);
    // Only a pending field capture can be rejected.
    expect(
      (await call("manager", "POST", path, { reason: "Again" })).status,
    ).toBe(422);
  });
});

describe("SP-0252 automatic Sales Partner", () => {
  /** @param {string} role */
  const partnerOf = async (role) =>
    (
      await h.db`select coalesce(employee_code,id::text) as code,name from profiles where email=${`${role}@sunpride.test`}`
    )[0];
  test("a new customer gets the person who added it, even an admin; nobody can change it", async () => {
    const admin = await partnerOf("admin");
    const made = await call("admin", "POST", "/api/v1/customers", {
      custodianOrgUnitId: UNIT,
      customer: customer({
        firstName: "Partner",
        lastName: "Auto",
        salesPartnerCode: "SOMEONE-ELSE",
      }),
    });
    if (made.status !== 200) console.log(JSON.stringify(made.body));
    expect(made.status).toBe(200);
    expect(made.body.salesPartnerCode).toBe(admin.code);
    expect(made.body.salesPartnerName).toBe(admin.name);
    const manager = await partnerOf("manager");
    const edited = await call(
      "admin",
      "PUT",
      `/api/v1/customers/${made.body.id}`,
      { customer: { salesPartnerCode: manager.code, creditLimit: 1000 } },
    );
    expect(edited.status).toBe(200);
    expect(edited.body.salesPartnerCode).toBe(admin.code);
    // An admin-added Sales Partner never blocks approval.
    const ok = await call(
      "manager",
      "POST",
      `/api/v1/customers/${made.body.id}/approve`,
      { reason: "Checked" },
    );
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("active");
    expect(ok.body.salesPartnerCode).toBe(admin.code);
  });
  test("a waiting customer without one gets Added by on approval; one already set is kept", async () => {
    const admin = await partnerOf("admin");
    const manager = await partnerOf("manager");
    /** @param {string} last */
    const make = async (last) => {
      const r = await call("admin", "POST", "/api/v1/customers", {
        custodianOrgUnitId: UNIT,
        customer: customer({ firstName: "Waiting", lastName: last }),
      });
      expect(r.status).toBe(200);
      return r.body.id;
    };
    const empty = await make("Empty");
    const chosen = await make("Chosen");
    // As customers saved before this change: one with no Sales Partner, one the office picked.
    await h.db`update customer_profiles set sales_partner_code=null where outlet_id=${empty}`;
    await h.db`update customer_profiles set sales_partner_code=${manager.code} where outlet_id=${chosen}`;
    expect((await readCustomer(h.db, empty)).salesPartnerCode).toBeNull();
    for (const id of [empty, chosen])
      expect(
        (
          await call("manager", "POST", `/api/v1/customers/${id}/approve`, {
            reason: "Checked",
          })
        ).status,
      ).toBe(200);
    expect((await readCustomer(h.db, empty)).salesPartnerCode).toBe(admin.code);
    expect(await readCustomer(h.db, chosen)).toMatchObject({
      salesPartnerCode: manager.code,
      salesPartnerName: manager.name,
    });
  });
});

describe("SP-0246 postal codes", () => {
  test("Laua-An can be created, reopened, edited and approved without a ZIP; unlisted ZIPs survive", async () => {
    const [town] =
      await h.db`select m.code,m.province_code,m.region_code,b.code as barangay_code from ph_municipalities m join ph_barangays b on b.municipality_code=m.code where m.name='Laua-An' order by b.code limit 1`;
    expect(town).toBeDefined();
    // Keep the empty-list regression even when the municipality repair is already installed.
    await h.db`delete from ph_postal_codes where municipality_code=${town.code}`;
    const zips = await call(
      "admin",
      "GET",
      `/api/v1/geography/postal-codes?municipalityCode=${town.code}`,
    );
    expect(zips.body.options).toEqual([]);
    for (const postalCode of [undefined, null, "", " \t ", "9999", "0123"]) {
      const made = await call("admin", "POST", "/api/v1/customers", {
        custodianOrgUnitId: UNIT,
        customer: customer({
          customerName: "SP246 Sample Customer",
          regionCode: town.region_code,
          provinceCode: town.province_code,
          municipalityCode: town.code,
          barangayCode: town.barangay_code,
          postalCode,
        }),
      });
      expect(made.status, JSON.stringify(made.body)).toBe(200);
      const expected = postalCode?.trim() || null;
      const reopened = await call(
        "admin",
        "GET",
        `/api/v1/customers/${made.body.id}`,
      );
      expect(reopened.body).toMatchObject({
        postalCode: expected,
        completeness: "complete",
      });
      expect(
        (
          await call(
            "admin",
            "POST",
            `/api/v1/customers/${made.body.id}/approve`,
            {},
          )
        ).status,
      ).toBe(200);
      const edited = await call(
        "admin",
        "PUT",
        `/api/v1/customers/${made.body.id}`,
        { customer: { postalCode: "7777" } },
      );
      expect(edited.status).toBe(200);
      expect((await readCustomer(h.db, made.body.id)).postalCode).toBe("7777");
      const cleared = await call(
        "admin",
        "PUT",
        `/api/v1/customers/${made.body.id}`,
        { customer: { postalCode: "" } },
      );
      expect(cleared.status).toBe(200);
      expect((await readCustomer(h.db, made.body.id)).postalCode).toBeNull();
    }
  });
  test("postal area names reach both web lists and the offline phone pack", async () => {
    const zips = await call(
      "admin",
      "GET",
      "/api/v1/geography/postal-codes?municipalityCode=1380100000",
    );
    expect(zips.body.options).toContainEqual(
      expect.objectContaining({ code: "1401", area: "Baesa" }),
    );
    const pack = await call("admin", "GET", "/api/v1/geography/pack");
    expect(pack.body.postalAreasVersion).toBe(1);
    expect(pack.body.postalCodes).toContainEqual(
      expect.objectContaining({
        municipalityCode: "1380100000",
        code: "1401",
        area: "Baesa",
      }),
    );
  });
});

describe("SP-0240 separate customer names", () => {
  test("office names and mapped parts save independently without losing either value", async () => {
    const before = (await h.db`select count(*)::int n from outlets`)[0].n;
    for (const missing of [undefined, null, "", " \t "]) {
      const input = customer({
        customerName: missing,
        firstName: undefined,
        lastName: undefined,
      });
      const bad = await call("admin", "POST", "/api/v1/customers", {
        custodianOrgUnitId: UNIT,
        customer: input,
      });
      expect(bad.status).toBe(422);
      expect(
        bad.body.error.details.errors.map((/** @type {any} */ e) => e.field),
      ).toEqual(["firstName", "lastName"]);
    }
    expect((await h.db`select count(*)::int n from outlets`)[0].n).toBe(before);
    const made = await call("admin", "POST", "/api/v1/customers", {
      custodianOrgUnitId: UNIT,
      customer: customer({
        customerName: "CRUZ, María José",
        firstName: " María José ",
        middleName: " ",
        lastName: " de la Cruz ",
      }),
    });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const id = made.body.id;
    expect(made.body).toMatchObject({
      customerName: "CRUZ, María José",
      firstName: "María José",
      middleName: null,
      lastName: "de la Cruz",
    });
    const mapped = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      customer: { middleName: " Peña ", lastName: " O’Neil " },
    });
    expect(mapped.status, JSON.stringify(mapped.body)).toBe(200);
    expect(mapped.body).toMatchObject({
      customerName: "CRUZ, María José",
      firstName: "María José",
      middleName: "Peña",
      lastName: "O’Neil",
    });
    for (const blank of [null, "", " \t "]) {
      const saved = await call("admin", "PUT", `/api/v1/customers/${id}`, {
        customer: {
          customerName: blank,
          firstName: blank,
          middleName: blank,
          lastName: blank,
        },
      });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      expect(saved.body).toMatchObject({
        customerName: "CRUZ, María José",
        firstName: "María José",
        middleName: "Peña",
        lastName: "O’Neil",
      });
    }
    const renamed = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      customer: { customerName: "O’Neil, María José Peña" },
    });
    expect(renamed.status).toBe(200);
    const reopened = (await call("admin", "GET", `/api/v1/customers/${id}`))
      .body;
    expect(reopened).toMatchObject({
      customerName: "O’Neil, María José Peña",
      firstName: "María José",
      middleName: "Peña",
      lastName: "O’Neil",
      completeness: "complete",
    });
    expect(reopened.shipTos[0].shipToParty).toBe(reopened.customerName);
    expect((await accounting(id))[0].name).toBe(reopened.customerName);
    expect(
      reopened.history.flatMap((/** @type {any} */ e) => e.changes),
    ).toContainEqual(
      expect.objectContaining({
        field: "middleName",
        label: "Middle Name",
        after: "Peña",
      }),
    );
  });
  test("restored single-name create, validation, reopen, edit and approval keep full names consistent", async () => {
    const input = customer({
      customerName: "CRUZ, María José",
      firstName: undefined,
      lastName: undefined,
      shipTos: [{ sameAsCustomer: true, contactPerson: "Sample contact" }],
    });
    const preview = await call("admin", "POST", "/api/v1/customers/validate", {
      customer: input,
    });
    expect(preview.body, JSON.stringify(preview.body)).toMatchObject({
      ok: true,
      errors: [],
    });
    const made = await call("admin", "POST", "/api/v1/customers", {
      custodianOrgUnitId: UNIT,
      customer: input,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const id = made.body.id;
    const read = async () =>
      (await call("admin", "GET", `/api/v1/customers/${id}`)).body;
    expect(await read()).toMatchObject({
      customerName: "CRUZ, María José",
      firstName: null,
      lastName: null,
    });
    expect((await accounting(id))[0].name).toBe("CRUZ, María José");
    const structured = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      customer: {
        firstName: "María José",
        middleName: "Peña",
        lastName: "O’Neil",
      },
    });
    expect(structured.status).toBe(200);
    const same = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      customer: { customerName: "María José Peña O’Neil" },
    });
    expect(same.body).toMatchObject({
      firstName: "María José",
      middleName: "Peña",
      lastName: "O’Neil",
      customerName: "María José Peña O’Neil",
    });
    for (const blank of [null, "", " \t "]) {
      const bad = await call("admin", "PUT", `/api/v1/customers/${id}`, {
        customer: { customerName: blank },
      });
      expect(bad.status).toBe(200);
      expect((await read()).customerName).toBe("María José Peña O’Neil");
    }
    const edited = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      customer: { customerName: "REYES, María José" },
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(await read()).toMatchObject({
      customerName: "REYES, María José",
      firstName: "María José",
      middleName: "Peña",
      lastName: "O’Neil",
    });
    expect((await accounting(id))[0].name).toBe("REYES, María José");
    expect(edited.body.shipTos[0].shipToParty).toBe("REYES, María José");
    const approved = await call(
      "admin",
      "POST",
      `/api/v1/customers/${id}/approve`,
      {},
    );
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(await read()).toMatchObject({
      customerName: "REYES, María José",
      status: "active",
    });
    const unrelated = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      customer: { tradeName: "Sample name rollback" },
    });
    expect(unrelated.status).toBe(200);
    expect((await read()).customerName).toBe("REYES, María José");
    // An older partial capture must not require a now-hidden Last Name to be saved.
    await h.db`update customer_profiles set first_name='REYES, María José',last_name=null where outlet_id=${id}`;
    const repaired = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      customer: { customerName: "REYES, María José" },
    });
    expect(repaired.status, JSON.stringify(repaired.body)).toBe(200);
    expect(await read()).toMatchObject({
      customerName: "REYES, María José",
      firstName: "REYES, María José",
      lastName: null,
      completeness: "complete",
    });
  });
  test("admin and manager can approve a full name despite historical incomplete name parts", async () => {
    for (const role of ["admin", "manager"]) {
      for (const parts of [
        { first: "María José", middle: null, last: null },
        { first: null, middle: "Peña", last: null },
        { first: null, middle: null, last: "O’Neil" },
      ]) {
        const name = "O’Neil, María José Peña";
        const made = await call("admin", "POST", "/api/v1/customers", {
          custodianOrgUnitId: UNIT,
          customer: customer({
            customerName: name,
            firstName: undefined,
            lastName: undefined,
          }),
        });
        expect(made.status, JSON.stringify(made.body)).toBe(200);
        const id = made.body.id;
        // Reproduce retained data from the withdrawn three-field form.
        const missing = JSON.stringify([
          {
            field: "lastName",
            label: "Last Name",
            message: "Last Name is required.",
          },
        ]);
        await h.db`update customer_profiles set first_name=${parts.first},middle_name=${parts.middle},last_name=${parts.last},completeness='draft',field_missing=${missing}::jsonb where outlet_id=${id}`;
        const opened = await call(role, "GET", `/api/v1/customers/${id}`);
        expect(opened.status).toBe(200);
        expect(opened.body.customerName).toBe(name);
        expect(opened.body.missingFields).toEqual([]);
        const editor = await call(
          role,
          "GET",
          `/api/v1/customers/${id}/editor`,
        );
        expect(editor.status, JSON.stringify(editor.body)).toBe(200);
        expect(editor.body.missingFields).toEqual([]);
        expect(
          editor.body.fields.find(
            (/** @type {any} */ f) => f.key === "customerName",
          ),
        ).toMatchObject({ value: name, error: null });
        for (const key of ["firstName", "middleName", "lastName"])
          expect(
            editor.body.fields.some((/** @type {any} */ f) => f.key === key),
          ).toBe(true);
        const approved = await call(
          role,
          "POST",
          `/api/v1/customers/${id}/approve`,
          {},
        );
        expect(approved.status, JSON.stringify(approved.body)).toBe(200);
        const reopened = await call(role, "GET", `/api/v1/customers/${id}`);
        expect(reopened.body).toMatchObject({
          status: "active",
          completeness: "complete",
          customerName: name,
          firstName: parts.first,
          middleName: parts.middle,
          lastName: parts.last,
          fieldMissing: null,
          missingFields: [],
        });
        expect(reopened.body.shipTos[0].shipToParty).toBe(name);
        expect((await accounting(id))[0].name).toBe(name);
      }
    }
  });
  test("a field enrollment with retained partial parts can be approved without an office name edit", async () => {
    const name = "SANTOS, Ana María";
    const [agent] =
      await h.db`select user_id from profiles where email='agent@sunpride.test'`;
    const [file] =
      await h.db`insert into files(purpose,sha256,mime,size,status,created_by) values('outlet_photo',${"c".repeat(64)},'image/jpeg',100,'stored',${agent.user_id}) returning id`;
    const proposed = await call(
      "agent",
      "POST",
      "/api/v1/outlets/enrolment/propose",
      {
        name,
        address: "Gorordo Ave, Apas, City of Cebu, Cebu",
        contactName: "Sample owner",
        contactPhone: "09170000001",
        latitude: 10.3,
        longitude: 123.9,
        photoStorageIds: [file.id],
        clientRequestId: crypto.randomUUID(),
        customer: customer({
          customerName: name,
          firstName: undefined,
          lastName: undefined,
        }),
      },
    );
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
    const id = proposed.body.outletId;
    expect((await readCustomer(h.db, id)).enrolmentStatus).toBe("provisional");
    await h.db`update customer_profiles set first_name='Ana María',last_name=null,completeness='draft' where outlet_id=${id}`;
    const approved = await call(
      "admin",
      "POST",
      `/api/v1/customers/${id}/approve`,
      {},
    );
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body).toMatchObject({
      customerName: name,
      enrolmentStatus: "approved",
      completeness: "complete",
      missingFields: [],
    });
    expect(approved.body.code).toMatch(/^SP\d{6}$/);
    const reopened = await call("admin", "GET", `/api/v1/customers/${id}`);
    expect(reopened.body.customerName).toBe(name);
    expect(reopened.body.shipTos[0].shipToParty).toBe(name);
    expect((await accounting(id))[0]).toMatchObject({
      name,
      code: approved.body.code,
    });
  });
  test("editing other details preserves a full name and stored parts; real missing fields still block approval", async () => {
    const name = "REYES, María José";
    const made = await call("admin", "POST", "/api/v1/customers", {
      custodianOrgUnitId: UNIT,
      customer: customer({
        customerName: name,
        firstName: undefined,
        lastName: undefined,
      }),
    });
    expect(made.status).toBe(200);
    const id = made.body.id;
    await h.db`update customer_profiles set first_name='María José',last_name=null where outlet_id=${id}`;
    const preview = await call(
      "admin",
      "POST",
      `/api/v1/customers/${id}/editor`,
      {
        edits: { tradeName: "New trade name" },
      },
    );
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body.missingFields).toEqual([]);
    expect(
      preview.body.fields.find(
        (/** @type {any} */ f) => f.key === "customerName",
      ).value,
    ).toBe(name);
    const saved = await call("admin", "POST", `/api/v1/customers/${id}/amend`, {
      edits: { tradeName: "New trade name" },
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body).toMatchObject({
      customerName: name,
      firstName: "María José",
      lastName: null,
      completeness: "complete",
      missingFields: [],
    });
    expect(saved.body.shipTos[0].shipToParty).toBe(name);
    expect((await accounting(id))[0].name).toBe(name);
    await h.db`update customer_profiles set registered_name=null,completeness='draft' where outlet_id=${id}`;
    const refused = await call(
      "admin",
      "POST",
      `/api/v1/customers/${id}/approve`,
      {},
    );
    expect(refused.status).toBe(422);
    expect(
      refused.body.error.details.errors.map((/** @type {any} */ e) => e.field),
    ).toContain("registeredName");
    expect((await readCustomer(h.db, id)).status).toBe("prospect");
    const corrected = await call("admin", "PUT", `/api/v1/customers/${id}`, {
      customer: {
        customerName: "Ana Reyes",
        registeredName: made.body.registeredName,
      },
    });
    expect(corrected.status, JSON.stringify(corrected.body)).toBe(200);
    expect(corrected.body).toMatchObject({
      customerName: "Ana Reyes",
      firstName: "María José",
      middleName: null,
      lastName: null,
    });
    expect(
      (await call("admin", "POST", `/api/v1/customers/${id}/approve`, {}))
        .status,
    ).toBe(200);
    expect((await accounting(id))[0].name).toBe("Ana Reyes");
  });
  test("phone captures build Last, First Middle while middle remains optional", async () => {
    const [agent] =
      await h.db`select user_id from profiles where email='agent@sunpride.test'`;
    const [file] =
      await h.db`insert into files(purpose,sha256,mime,size,status,created_by) values('outlet_photo',${"d".repeat(64)},'image/jpeg',100,'stored',${agent.user_id}) returning id`;
    for (const middleName of ["", "María"]) {
      const proposed = await call(
        "agent",
        "POST",
        "/api/v1/outlets/enrolment/propose",
        {
          name: "Phone example",
          address: "Gorordo Ave, Apas, City of Cebu, Cebu",
          contactName: "Owner",
          latitude: 10.3,
          longitude: 123.9,
          photoStorageIds: [file.id],
          clientRequestId: crypto.randomUUID(),
          customer: customer({
            customerName: "old phone display value",
            firstName: "Ruchie",
            middleName,
            lastName: "Doronila",
          }),
        },
      );
      expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
      const saved = await readCustomer(h.db, proposed.body.outletId);
      const expected = `Doronila, Ruchie${middleName ? " María" : ""}`;
      expect(saved).toMatchObject({
        customerName: expected,
        firstName: "Ruchie",
        middleName: middleName || null,
        lastName: "Doronila",
        completeness: "complete",
      });
      expect(saved.shipTos[0].shipToParty).toBe(expected);
    }
  });
  test("the correction repairs name-only draft flags without changing names or waiving other missing fields", async () => {
    const ids = [];
    for (const extra of [false, true, false]) {
      const made = await call("admin", "POST", "/api/v1/customers", {
        custodianOrgUnitId: UNIT,
        customer: customer({ firstName: undefined, lastName: undefined }),
      });
      expect(made.status).toBe(200);
      ids.push(made.body.id);
      const errors = [
        { field: "firstName", message: "First Name is required." },
        { field: "lastName", message: "Last Name is required." },
      ];
      if (extra)
        errors.push({
          field: "taxClassificationCode",
          message: "Tax Classification is required.",
        });
      if (ids.length === 1)
        await h.db`update customer_profiles set completeness='draft',field_missing=${JSON.stringify(errors)}::text::jsonb where outlet_id=${made.body.id}`;
      else
        await h.db`update customer_profiles set completeness='draft',field_missing=${JSON.stringify(errors)}::jsonb where outlet_id=${made.body.id}`;
    }
    const sql = await Bun.file(
      new URL(
        "../../../packages/db/migrations/0851_customer_office_names.sql",
        import.meta.url,
      ),
    ).text();
    await h.db.unsafe(sql);
    await h.db.unsafe(sql);
    const repaired = await readCustomer(h.db, ids[0]);
    const incomplete = await readCustomer(h.db, ids[1]);
    expect(repaired).toMatchObject({
      customerName: "Aling Rosa Store",
      firstName: null,
      middleName: null,
      lastName: null,
      completeness: "complete",
      fieldMissing: null,
    });
    expect(incomplete.completeness).toBe("draft");
    expect((await readCustomer(h.db, ids[2])).completeness).toBe("complete");
    expect(incomplete.fieldMissing).toHaveLength(2);
    const listed = await call(
      "admin",
      "GET",
      `/api/v1/customers?q=${repaired.code}&completeness=complete`,
    );
    expect(listed.body.rows.map((/** @type {any} */ r) => r.id)).toContain(
      ids[0],
    );
  });
  test("legacy names remain intact without guessed parts until the office explicitly supplies them", async () => {
    const [row] =
      await h.db`select o.id,o.name from outlets o join customer_profiles p on p.outlet_id=o.id where p.first_name is null and o.status<>'inactive' and o.deleted_at is null limit 1`;
    expect(row).toBeDefined();
    const read = await readCustomer(h.db, row.id);
    expect(read).toMatchObject({
      customerName: row.name,
      firstName: null,
      middleName: null,
      lastName: null,
    });
  });
});

describe("SP-0239 automatic customer numbers", () => {
  test("blank, typed and nested numbers cannot override generation; edits and approval preserve the assigned number", async () => {
    const codes = new Set();
    for (const typed of [
      undefined,
      null,
      "",
      "  ",
      "SMP-C0069",
      "invalid number!",
    ]) {
      const body = {
        custodianOrgUnitId: UNIT,
        customer: customer({
          customerName: "SP239 Numbered Customer",
          code: typed,
        }),
        code: typed,
        importedCode: "NOT-AN-IMPORT",
      };
      const made = await call("admin", "POST", "/api/v1/customers", body);
      expect(made.status, JSON.stringify(made.body)).toBe(200);
      expect(made.body.code).toMatch(/^SP\d{6}$/);
      expect(codes.has(made.body.code)).toBe(false);
      codes.add(made.body.code);
      expect((await accounting(made.body.id))[0].code).toBe(made.body.code);
      const edited = await call(
        "admin",
        "PUT",
        `/api/v1/customers/${made.body.id}`,
        {
          code: "REPLACEMENT",
          customer: { tradeName: "SP239 Updated", code: "NESTED-REPLACEMENT" },
        },
      );
      expect(edited.status).toBe(200);
      expect(edited.body.code).toBe(made.body.code);
      expect((await accounting(made.body.id))[0].code).toBe(made.body.code);
      const approved = await call(
        "admin",
        "POST",
        `/api/v1/customers/${made.body.id}/approve`,
        {},
      );
      expect(approved.status).toBe(200);
      expect(approved.body.code).toBe(made.body.code);
    }
    expect(codes.size).toBe(6);
  });

  test("skips historical store numbers and unlinked accounting numbers without changing their owners", async () => {
    const [settings] =
      await h.db`select * from outlet_code_settings where organization_id='sunpride'`;
    const candidate = (/** @type {number} */ n) =>
      `${settings.prefix}${String(n).padStart(settings.digits, "0")}`;
    const start = Number(settings.next_sequence);
    const [oldStore] =
      await h.db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,created_by,deleted_at)
      values('sunpride',${candidate(start)},'SP239 Historical Store','inactive',${UNIT},'test:SP-0239',now()) returning id`;
    const [oldAccount] =
      await h.db`insert into customers(code,name,channel,territory,credit_limit,active,deleted_at)
      values(${candidate(start + 1)},'SP239 Existing Account','41','UNASSIGNED',0,false,now()) returning id`;
    const made = await call("admin", "POST", "/api/v1/customers", {
      custodianOrgUnitId: UNIT,
      customer: customer({ customerName: "SP239 Collision Check" }),
    });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect(made.body.code).toBe(candidate(start + 2));
    expect(made.body.accountingCustomerId).not.toBe(oldAccount.id);
    const [kept] =
      await h.db`select name,code,active,deleted_at is not null deleted from customers where id=${oldAccount.id}`;
    expect(kept).toEqual({
      name: "SP239 Existing Account",
      code: candidate(start + 1),
      active: false,
      deleted: true,
    });
    const [store] =
      await h.db`select code,deleted_at is not null deleted from outlets where id=${oldStore.id}`;
    expect(store).toEqual({ code: candidate(start), deleted: true });
  });

  test("simultaneous creates and retries return unique persisted numbers across all creation routes", async () => {
    const body = {
      custodianOrgUnitId: UNIT,
      customer: customer({ customerName: "SP239 Concurrent" }),
    };
    const key = crypto.randomUUID();
    const [first, replay, second, legacyStore, legacyAccount] =
      await Promise.all([
        call("admin", "POST", "/api/v1/customers", body, key),
        call("admin", "POST", "/api/v1/customers", body, key),
        call("admin", "POST", "/api/v1/customers", body, crypto.randomUUID()),
        call(
          "admin",
          "POST",
          "/api/v1/outlets/create",
          {
            custodianOrgUnitId: UNIT,
            name: "SP239 Legacy Store",
            code: "MANUAL-STORE",
          },
          crypto.randomUUID(),
        ),
        call(
          "admin",
          "POST",
          "/api/v1/catalog/saveCustomer",
          {
            name: "SP239 Legacy Account",
            code: "MANUAL-ACCOUNT",
            channel: "41",
            territory: "UNASSIGNED",
            creditLimitCentavos: 0,
          },
          crypto.randomUUID(),
        ),
      ]);
    for (const result of [first, replay, second, legacyStore, legacyAccount])
      expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(replay.body.id).toBe(first.body.id);
    expect(replay.body.code).toBe(first.body.code);
    expect(second.body.id).not.toBe(first.body.id);
    const [store] =
      await h.db`select code from outlets where id=${legacyStore.body}`;
    const [account] =
      await h.db`select code from customers where id=${legacyAccount.body}`;
    const codes = [first.body.code, second.body.code, store.code, account.code];
    expect(new Set(codes).size).toBe(4);
    for (const code of codes) expect(code).toMatch(/^SP\d{6}$/);
    for (const created of [first.body, second.body]) {
      const detail = await call(
        "admin",
        "GET",
        `/api/v1/customers/${created.id}`,
      );
      expect(detail.body.code).toBe(created.code);
      expect((await accounting(created.id))[0].code).toBe(created.code);
    }
    const [before] =
      await h.db`select next_sequence from outlet_code_settings where organization_id='sunpride'`;
    expect(
      (await call("admin", "POST", "/api/v1/customers", body, key)).body.id,
    ).toBe(first.body.id);
    const [after] =
      await h.db`select next_sequence from outlet_code_settings where organization_id='sunpride'`;
    expect(after).toEqual(before);
  });
});

test("SP-0384 only names create, reopen and approve without location or office details", async () => {
  const made = await call("admin", "POST", "/api/v1/customers", {
    custodianOrgUnitId: UNIT,
    customer: {
      registeredName: "SP384 Sample shop",
      customerName: "Sample Owner",
    },
  });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  const id = made.body.id;
  const opened = await call("manager", "GET", `/api/v1/customers/${id}`);
  expect(opened.body).toMatchObject({
    completeness: "complete",
    customerState: "prospect",
    approvalRequested: true,
    latitude: null,
    longitude: null,
    street1: null,
    mobileNo: null,
    taxClassificationCode: null,
  });
  const approved = await call(
    "manager",
    "POST",
    `/api/v1/customers/${id}/approve`,
    {},
  );
  expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  const stored = await readCustomer(h.db, id);
  expect(stored).toMatchObject({
    status: "active",
    completeness: "complete",
    latitude: null,
    longitude: null,
  });
  expect(
    await h.db`select id from outlet_pins where outlet_id=${id}`,
  ).toHaveLength(0);
});

// SP-0300: synthetic state fixtures, exercised through the real authorized readers.
test("SP-0300 disjoint customer sections, unchanged activity status and approved verified locations", async () => {
  const prefix = "SP300 lifecycle fixture";
  /** @type {[string,string,string|null,boolean,string|null][]} */
  const cases = [
    ["active", "active", null, true, "verified"],
    ["inactive", "inactive", "approved", true, "verified"],
    ["prospect", "prospect", null, true, "pending"],
    ["draft", "prospect", null, false, "pending"],
    ["no-location", "active", "provisional", true, null],
    ["not-approved", "inactive", "rejected", true, "pending"],
    ["unverified", "active", "approved", true, "pending"],
  ];
  /** @type {Record<string,string>} */ const ids = {};
  for (const [name, status, enrollment, submitted, pin] of cases) {
    const created = await call("admin", "POST", "/api/v1/customers", {
      custodianOrgUnitId: UNIT,
      customer: customer({
        customerName: `${prefix} ${name}`,
        registeredName: `${prefix} ${name}`,
        street1: null,
        postalCode: null,
      }),
    });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    ids[name] = created.body.id;
    await h.db`update outlets set status=${status},enrolment_status=${enrollment} where id=${created.body.id}`;
    await h.db`update customer_profiles set approval_requested=${submitted} where outlet_id=${created.body.id}`;
    await h.db`update outlet_pins set status=${pin ?? "rejected"} where outlet_id=${created.body.id}`;
  }
  /** @param {string} name */
  const section = async (name, extra = "") => {
    const response = await call(
      "manager",
      "GET",
      `/api/v1/customers?section=${name}&offset=0&q=${encodeURIComponent(prefix)}${extra}`,
    );
    expect(response.status).toBe(200);
    expect(response.body.total).toBe(response.body.rows.length);
    for (const row of response.body.rows) expect(row.addedByName).toBeTruthy();
    return response.body.rows.map((/** @type {any} */ r) => r.id).sort();
  };
  const summaries = await customerMasterSummaries(h.db, Object.values(ids));
  expect(summaries.get(ids.active)?.customerState).toBe("active");
  expect(summaries.get(ids["no-location"])?.customerState).toBe("prospect");
  expect(summaries.get(ids["not-approved"])?.customerState).toBe(
    "not_approved",
  );
  expect(await section("approved")).toEqual(
    [ids.active, ids.inactive, ids.unverified].sort(),
  );
  expect(await section("prospects")).toEqual(
    [ids.prospect, ids["no-location"]].sort(),
  );
  expect(await section("drafts")).toEqual([ids.draft]);
  expect(await section("not_approved")).toEqual([ids["not-approved"]]);
  const rejected = await call(
    "manager",
    "GET",
    `/api/v1/customers?status=inactive&offset=0&q=${encodeURIComponent(prefix)}`,
  );
  expect(rejected.body.rows.map((/** @type {any} */ r) => r.id)).toEqual([
    ids.inactive,
  ]);
  const locations = await call(
    "manager",
    "GET",
    `/api/v1/masters/store-locations?q=${encodeURIComponent(prefix)}`,
  );
  expect(
    locations.body.rows.map((/** @type {any} */ r) => r.id).sort(),
  ).toEqual([ids.active, ids.inactive].sort());
  expect(locations.body.rows.every((/** @type {any} */ r) => r.located)).toBe(
    true,
  );
  const drafts = await call("manager", "GET", "/api/v1/customers/drafts");
  expect(drafts.body.rows.map((/** @type {any} */ r) => r.id)).not.toContain(
    ids["no-location"],
  );
  const denied = await call(
    "viewer",
    "POST",
    `/api/v1/customers/${ids.prospect}/approve`,
    {},
  );
  expect(denied.status).toBe(403);
  const cannotDeactivate = await call(
    "admin",
    "POST",
    `/api/v1/customers/${ids.prospect}/deactivate`,
    {},
  );
  expect(cannotDeactivate.status).toBe(422);
  const notApproved = await call(
    "manager",
    "POST",
    `/api/v1/customers/${ids.prospect}/reject`,
    { reason: "Evaluation not accepted" },
    "sp300-office-reject",
  );
  expect(notApproved.status).toBe(200);
  expect(notApproved.body.customerState).toBe("not_approved");
  expect((await accounting(ids.prospect))[0].active).toBe(false);
  const retry = await call(
    "manager",
    "POST",
    `/api/v1/customers/${ids.prospect}/reject`,
    { reason: "Evaluation not accepted" },
    "sp300-office-reject",
  );
  expect(retry.body.id).toBe(ids.prospect);
  const noLocation = await call(
    "manager",
    "POST",
    `/api/v1/customers/${ids["no-location"]}/approve`,
    {},
  );
  expect(noLocation.status).toBe(200);
  expect(
    (
      await h.db`select enrolment_status,status from outlets where id=${ids["no-location"]}`
    )[0],
  ).toMatchObject({ enrolment_status: "approved", status: "active" });
  // Approval must also remove a retained provisional record from the queue.
  expect(await section("prospects")).not.toContain(ids["no-location"]);
});
