import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as masters } from "../src/domains/masters/index.js";
import { referenceRows } from "../src/domains/masters/customers.js";
import { validateProducts } from "../src/domains/imports/products.js";
import { visiblePeople } from "../src/domains/coverage/model.js";
import { install as imports } from "../src/domains/imports/index.js";
import { runtime } from "../src/domains/imports/customer-upload.js";
import {
  CUSTOMER_HEADERS,
  enrollmentHeader,
} from "@sunpride/import-templates/customers";

/** @type {import('./harness.js').Harness} */ let h;
let cookie = "",
  root = "",
  store = "",
  profile = "";
/** @param {string} path @param {any} [body] @param {string} [key] @param {string} [method] */
async function call(
  path,
  body,
  key = crypto.randomUUID(),
  method = body ? "POST" : "GET",
) {
  const r = await h.fetch(`/api/v1/${path}`, {
    method,
    headers: {
      cookie,
      "content-type": "application/json",
      "idempotency-key": key,
      connection: "close",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: r.status, body: /** @type {any} */ (await r.json()) };
}
/** @param {string} list */
async function setup(list) {
  const r = await call(`masters/selection-lists?list=${list}`);
  expect(r.status).toBe(200);
  return r.body;
}
/** @param {any} body @param {string} [key] */
const save = (body, key) => call("masters/reference/selection-save", body, key);
/** @param {string} list @param {any} row @param {any} changes */
const edit = (list, row, changes) =>
  save({
    list,
    id: row.id,
    name: row.name,
    baseUpdatedAt: row.updatedAt,
    ...changes,
  });
beforeAll(async () => {
  h = await startHarness({ installers: [org, masters, imports] });
  await h.db`insert into users(email,password_hash) values('boss@example.com',${await Bun.password.hash("test-only-password")})`;
  const r = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "boss@example.com",
      password: "test-only-password",
    }),
  });
  expect(r.status).toBe(200);
  cookie = r.headers.get("set-cookie")?.split(";")[0] ?? "";
  const me = (await call("../me")).body;
  root = me.profile.orgUnitId;
  profile = me.profile.id;
}, 30000);
afterAll(async () => {
  if (h) await h.close();
});

test("lists expose only office-owned choices, not statuses, roles, fiscal or calculation enums", async () => {
  const data = await setup("unit");
  expect(data.lists.map((/** @type {any} */ r) => r.key)).toEqual([
    "unit",
    "sales_organization",
    "sales_office",
    "distribution_channel",
    "customer_group_1",
    "customer_group_2",
    "customer_group",
    "type_of_business",
    "payment_terms",
    "delivering_plant",
    "position",
    "product_category",
    "inventory_reason",
    "receipt_reprint",
  ]);
  for (const list of [
    "issue_status",
    "role",
    "tax_classification",
    "pricing_procedure",
    "country",
    "sales_partner",
  ])
    expect((await save({ list, name: "SAMPLE must not save" })).status).toBe(
      422,
    );
});

test("add, update, hide and show every customer reference list without requiring a change reason", async () => {
  const parent = { salesOrgCode: "1000", channelCode: "41", group1Code: "RSF" };
  for (const list of (await setup("unit")).lists
    .map((/** @type {any} */ r) => r.key)
    .filter(
      (/** @type {string} */ k) =>
        ![
          "unit",
          "position",
          "product_category",
          "inventory_reason",
          "receipt_reprint",
        ].includes(k),
    )) {
    const key = crypto.randomUUID();
    const body = { list, ...parent, code: "SAMPLE403", name: `SAMPLE ${list}` };
    const added = await save(body, key);
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect((await save(body, key)).body).toEqual(added.body);
    let row = (await setup(list)).rows.find(
      (/** @type {any} */ r) => r.id === added.body.id,
    );
    expect(row.active).toBe(true);
    const original = row;
    expect(
      (await edit(list, row, { name: `SAMPLE renamed ${list}`, active: false }))
        .status,
    ).toBe(200);
    row = (await setup(list)).rows.find(
      (/** @type {any} */ r) => r.id === row.id,
    );
    expect(row).toMatchObject({
      name: `SAMPLE renamed ${list}`,
      code: "SAMPLE403",
      active: false,
    });
    expect((await edit(list, original, { name: "STALE" })).status).toBe(422);
    expect((await save(body)).status).toBe(422);
    const refs = (await call("customers/reference")).body.lists[list];
    expect(refs.some((/** @type {any} */ r) => r.code === "SAMPLE403")).toBe(
      false,
    );
    expect((await edit(list, row, { active: true })).status).toBe(200);
  }
});

test("dependent selections keep the exact parent keys; no wrong or hidden parent can introduce a new choice", async () => {
  const r = await save({
    list: "customer_group_2",
    salesOrgCode: "1000",
    channelCode: "41",
    group1Code: "KAS1",
    code: "NO",
    name: "SAMPLE wrong parent",
  });
  expect(r.status).toBe(422);
  const channel = (await setup("distribution_channel")).rows.find(
    (/** @type {any} */ r) => r.code === "41" && r.salesOrgCode === "1000",
  );
  expect(
    (await edit("distribution_channel", channel, { active: false })).status,
  ).toBe(200);
  expect(
    (
      await save({
        list: "customer_group_1",
        salesOrgCode: "1000",
        channelCode: "41",
        code: "NO",
        name: "SAMPLE under hidden parent",
      })
    ).status,
  ).toBe(422);
  const hidden = (await setup("distribution_channel")).rows.find(
    (/** @type {any} */ r) => r.id === channel.id,
  );
  await edit("distribution_channel", hidden, { active: true });
});

test("hidden customer choices remain readable, editable and approvable on their original record, never on a new record", async () => {
  const choice = (await setup("type_of_business")).rows.find(
    (/** @type {any} */ r) => r.code === "SAMPLE403",
  );
  const created = await call("customers", {
    custodianOrgUnitId: root,
    customer: {
      customerName: "SAMPLE retained customer",
      registeredName: "SAMPLE retained customer",
      typeOfBusiness: choice.code,
      salesOrgCode: "1000",
      distributionChannelCode: "41",
      customerGroup1Code: "RSF",
      customerGroup2Code: "RMS",
    },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  store = created.body.id;
  expect(
    (await edit("type_of_business", choice, { active: false })).status,
  ).toBe(200);
  const channel = (await setup("distribution_channel")).rows.find(
    (/** @type {any} */ r) => r.code === "41" && r.salesOrgCode === "1000",
  );
  await edit("distribution_channel", channel, { active: false });
  const detail = await call(`customers/${store}`);
  expect(detail.status).toBe(200);
  expect(detail.body.typeOfBusinessName).toBe(choice.name);
  expect(detail.body.distributionChannelName).toBe(channel.name);
  expect(detail.body.missingFields).toEqual([]);
  const selected = (await call(`customers/reference?customerId=${store}`)).body
    .lists;
  expect(
    selected.type_of_business.some(
      (/** @type {any} */ r) => r.code === choice.code,
    ),
  ).toBe(true);
  expect(
    (await call("customers/reference")).body.lists.type_of_business.some(
      (/** @type {any} */ r) => r.code === choice.code,
    ),
  ).toBe(false);
  const update = await call(
    `customers/${store}`,
    { customer: { customerName: "SAMPLE retained edited" } },
    undefined,
    "PUT",
  );
  expect(update.status, JSON.stringify(update.body)).toBe(200);
  expect(update.body.typeOfBusiness).toBe(choice.code);
  expect((await call(`customers/${store}/approve`, {})).status).toBe(200);
  expect(
    (
      await call("customers", {
        custodianOrgUnitId: root,
        customer: {
          customerName: "SAMPLE new must refuse",
          typeOfBusiness: choice.code,
        },
      })
    ).status,
  ).toBe(422);
  // Retention is record-specific, not a global whitelist, and keeps the original parent path.
  const raw = await referenceRows(h.db, { typeOfBusiness: "Corporation" });
  expect(
    raw.some(
      (/** @type {any} */ r) =>
        r.list === "type_of_business" && r.code === choice.code,
    ),
  ).toBe(false);
  const channelHidden = (await setup("distribution_channel")).rows.find(
    (/** @type {any} */ r) => r.id === channel.id,
  );
  await edit("distribution_channel", channelHidden, { active: true });
});

test("units and product categories are addable/hideable, while retained products keep their units and category", async () => {
  const autoUnit = await save({
    list: "unit",
    name: "SAMPLE pack with a name but no code",
  });
  expect(autoUnit.status, JSON.stringify(autoUnit.body)).toBe(200);
  const unit = await save({ list: "unit", code: "U403", name: "SAMPLE unit" });
  expect(unit.status, JSON.stringify(unit.body)).toBe(200);
  const cat = await save({
    list: "product_category",
    code: "SAMPLE403",
    name: "SAMPLE category",
  });
  expect(cat.status).toBe(200);
  const body = {
    code: "SAMPLE403",
    name: "SAMPLE product",
    category: "SAMPLE403",
    baseUomId: unit.body.id,
    sellingUomIds: [unit.body.id],
  };
  const p = await call("catalog/saveProduct", body);
  expect(p.status, JSON.stringify(p.body)).toBe(200);
  const row = (await setup("unit")).rows.find(
    (/** @type {any} */ r) => r.id === unit.body.id,
  );
  expect(row).toMatchObject({ dimension: "count", decimalPlaces: 0 });
  await edit("unit", row, { name: "SAMPLE renamed unit", active: false });
  const category = (await setup("product_category")).rows.find(
    (/** @type {any} */ r) => r.id === cat.body.id,
  );
  await edit("product_category", category, {
    name: "SAMPLE renamed category",
    active: false,
  });
  expect(
    (await call("masters/product-categories")).body.rows.some(
      (/** @type {any} */ r) => r.code === "SAMPLE403",
    ),
  ).toBe(false);
  expect(
    (
      await call("catalog/saveProduct", {
        ...body,
        productId: p.body,
        name: "SAMPLE product edited",
      })
    ).status,
  ).toBe(200);
  expect(
    (await call("catalog/saveProduct", { ...body, code: "NEW403" })).status,
  ).toBe(422);
  const [persisted] =
    await h.db`select category,base_uom_id from products where id=${p.body}`;
  expect(persisted).toEqual({
    category: body.category,
    base_uom_id: unit.body.id,
  });
  const [shown] =
    await h.db`select code from units_of_measure where id=${unit.body.id}`;
  const check = await validateProducts(h.db, [
    {
      rowNumber: 2,
      values: {
        product_code: "NEW403",
        name: "SAMPLE product",
        category: "SAMPLE403",
        base_uom: shown.code,
        selling_uoms: "",
        tracking_mode: "none",
      },
    },
  ]);
  expect(
    check.errors.some((/** @type {any} */ e) => e.column === "category"),
  ).toBe(true);
  const retained = await validateProducts(h.db, [
    {
      rowNumber: 2,
      values: {
        product_code: body.code,
        name: body.name,
        category: body.category,
        base_uom: shown.code,
        selling_uoms: "",
        tracking_mode: "none",
      },
    },
  ]);
  expect(retained.errors).toEqual([]);
});

test("job titles change without changing employee role or removing their stored position", async () => {
  const p = await save({
    list: "position",
    name: "SAMPLE title",
  });
  expect(p.status).toBe(200);
  await h.db`update profiles set position_id=${p.body.id} where id=${profile}`;
  await h.db`update employee_assignments set position_id=${p.body.id} where profile_id=${profile} and effective_to is null`;
  await h.db`update positions set category='supervisory' where id=${p.body.id}`;
  const context = {
    db: h.db,
    now: Date.now(),
    actor: { role: "super_admin", profileId: profile, orgUnitId: root },
  };
  expect(
    (await visiblePeople(context)).find(
      (/** @type {any} */ r) => r.id === profile,
    )?.needs_mcp,
  ).toBe(true);
  const row = (await setup("position")).rows.find(
    (/** @type {any} */ r) => r.id === p.body.id,
  );
  expect(
    (
      await edit("position", row, {
        name: "SAMPLE corrected title",
        active: false,
      })
    ).status,
  ).toBe(200);
  expect(
    (await call("catalog/positions")).body.some(
      (/** @type {any} */ r) => r._id === p.body.id,
    ),
  ).toBe(false);
  const [person] =
    await h.db`select role,position_id from profiles where id=${profile}`;
  expect(person).toEqual({ role: "super_admin", position_id: p.body.id });
  expect(
    (await visiblePeople(context)).find(
      (/** @type {any} */ r) => r.id === profile,
    )?.needs_mcp,
  ).toBe(true);
});

test("office hides and restores extra customer choices without invalidating saved answers", async () => {
  const key = "cf_00000000000000000000000000000403";
  const field = {
    key,
    label: "SAMPLE size",
    kind: "choice",
    choices: ["Small", "Large"],
    requiredChannels: [],
    requiredTypes: [],
  };
  const initial = await call("customers/enrollment-form");
  let result = await call(
    "customers/enrollment-form",
    { revision: initial.body.revision, fields: [field] },
    undefined,
    "PUT",
  );
  expect(result.status).toBe(200);
  expect(
    (
      await call(
        `customers/${store}`,
        { customer: { customFields: { [key]: "Small" } } },
        undefined,
        "PUT",
      )
    ).status,
  ).toBe(200);
  result = await call(
    "customers/enrollment-form",
    {
      revision: result.body.revision,
      fields: [{ ...field, choices: ["Large"] }],
    },
    undefined,
    "PUT",
  );
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(result.body.fields[0]).toMatchObject({
    choices: ["Large"],
    hiddenChoices: ["Small"],
  });
  expect(
    (await call("customers/reference")).body.enrollmentForm.fields[0].choices,
  ).toEqual(["Large"]);
  const retained = await call(`customers/${store}`);
  expect(retained.body.customFields[key]).toBe("Small");
  expect(retained.body.missingFields).toEqual([]);
  expect(
    (
      await call(
        `customers/${store}`,
        { customer: { telNo: "SAMPLE change" } },
        undefined,
        "PUT",
      )
    ).status,
  ).toBe(200);
  const native = (await call(`customers/${store}/editor`)).body;
  expect(
    native.fields
      .find((/** @type {any} */ f) => f.key === `customFields.${key}`)
      .options.some((/** @type {any} */ o) => o.code === "Small"),
  ).toBe(true);
  expect(
    (
      await call("customers", {
        custodianOrgUnitId: root,
        customer: {
          registeredName: "SAMPLE new",
          customerName: "SAMPLE new",
          customFields: { [key]: "Small" },
        },
      })
    ).status,
  ).toBe(422);
  result = await call(
    "customers/enrollment-form",
    {
      revision: result.body.revision,
      fields: [{ ...field, choices: ["Small", "Larger"], hiddenChoices: [] }],
    },
    undefined,
    "PUT",
  );
  expect(result.status).toBe(200);
  expect(result.body.fields[0]).toMatchObject({
    choices: ["Small", "Larger"],
    hiddenChoices: ["Large"],
  });
});

test("all choices can be hidden together without discarding saved customer answers", async () => {
  const prior = (await call("customers/enrollment-form")).body;
  const result = await call(
    "customers/enrollment-form",
    {
      revision: prior.revision,
      fields: prior.fields.map((/** @type {any} */ f) => ({
        ...f,
        choices: [],
        hiddenChoices: [],
      })),
    },
    undefined,
    "PUT",
  );
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(result.body.fields[0].choices).toEqual([]);
  expect(result.body.fields[0].hiddenChoices).toContain("Small");
  expect(
    (await call("customers/reference")).body.enrollmentForm.fields[0].choices,
  ).toEqual([]);
  const saved = (await call(`customers/${store}`)).body;
  expect(saved.customFields[prior.fields[0].key]).toBe("Small");
  expect(
    (
      await call(
        `customers/${store}`,
        { customer: { telNo: "SAMPLE all choices hidden" } },
        undefined,
        "PUT",
      )
    ).status,
  ).toBe(200);
  const restored = await call(
    "customers/enrollment-form",
    { revision: result.body.revision, fields: prior.fields },
    undefined,
    "PUT",
  );
  expect(restored.status).toBe(200);
  expect(restored.body.fields[0].choices).toEqual(prior.fields[0].choices);
});

test("uploads keep hidden parent-specific choices even when another parent has the same code", async () => {
  expect(
    (
      await save({
        list: "distribution_channel",
        salesOrgCode: "2000",
        code: "41",
        name: "SAMPLE same code under another organization",
      })
    ).status,
  ).toBe(200);
  const created = await call("customers", {
    custodianOrgUnitId: root,
    customer: {
      registeredName: "SAMPLE parent-specific retained shop",
      customerName: "SAMPLE parent-specific retained shop",
      salesOrgCode: "1000",
      distributionChannelCode: "41",
    },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  const customer = (await call(`customers/${created.body.id}`)).body;
  const channel = (await setup("distribution_channel")).rows.find(
    (/** @type {any} */ r) => r.salesOrgCode === "1000" && r.code === "41",
  );
  expect(
    (await edit("distribution_channel", channel, { active: false })).status,
  ).toBe(200);
  const form = (await call("customers/enrollment-form")).body;
  const header = [...CUSTOMER_HEADERS, ...form.fields.map(enrollmentHeader)];
  const values = {
    code: customer.code,
    registeredName: customer.registeredName,
    customerName: customer.customerName,
    salesOrgCode: "1000",
    distributionChannelCode: "41",
  };
  const preview = await call("imports/customer-upload/preview", {
    header,
    rows: [{ rowNumber: 2, values }],
  });
  expect(preview.status).toBe(200);
  expect(preview.body.errors, JSON.stringify(preview.body)).toEqual([]);
  const upload = await call("imports/customer-upload/runs", {
    header,
    rows: [{ rowNumber: 2, values: { ...values, telNo: "7654321" } }],
  });
  expect(upload.status).toBe(200);
  await runtime.workers.get(upload.body.id);
  const [run] =
    await h.db`select succeeded_count,failed_count from customer_upload_runs where id=${upload.body.id}`;
  expect(run).toEqual({ succeeded_count: 1, failed_count: 0 });
  expect((await call(`customers/${customer.id}`)).body.telNo).toBe("7654321");
  const hidden = (await setup("distribution_channel")).rows.find(
    (/** @type {any} */ r) => r.id === channel.id,
  );
  expect(
    (await edit("distribution_channel", hidden, { active: true })).status,
  ).toBe(200);
});

test("stock/cash reason wording and visibility can change without changing evidence or money rules", async () => {
  for (const usage of ["count_variance", "damage", "paid_out"]) {
    const created = await save({
      list: "inventory_reason",
      name: `SAMPLE ${usage}`,
      usage,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const row = (await setup("inventory_reason")).rows.find(
      (/** @type {any} */ r) => r.id === created.body.id,
    );
    const [before] =
      await h.db`select * from inventory_reason_codes where id=${row.id}`;
    expect(before.category).toBe(usage === "paid_out" ? "cash" : usage);
    if (usage === "paid_out") expect(before.cash_kinds).toEqual(["paid_out"]);
    expect(
      (
        await edit("inventory_reason", row, {
          name: "SAMPLE changed",
          active: false,
        })
      ).status,
    ).toBe(200);
    const [after] =
      await h.db`select * from inventory_reason_codes where id=${row.id}`;
    for (const key of [
      "code",
      "category",
      "direction",
      "requires_note",
      "requires_photo",
      "approval_threshold_centavos",
      "cash_kinds",
    ])
      expect(after[key]).toEqual(before[key]);
    expect(after.active).toBe(false);
  }
  const existing = (await setup("inventory_reason")).rows.find(
    (/** @type {any} */ r) => r.code === "DMG-HANDLING",
  );
  expect(
    (await edit("inventory_reason", existing, { active: false })).status,
  ).toBe(200);
  expect(
    (
      await h.db`select requires_photo from inventory_reason_codes where id=${existing.id}`
    )[0].requires_photo,
  ).toBe(true);
});

test("receipt reprint choices use the office list and hiding never edits the original saved wording", async () => {
  const created = await save({
    list: "receipt_reprint",
    code: "SAMPLE403",
    name: "SAMPLE copy reason",
  });
  expect(created.status).toBe(200);
  expect(
    (await call("masters/reprint-choices")).body.rows.some(
      (/** @type {any} */ r) => r.code === "SAMPLE403",
    ),
  ).toBe(true);
  const row = (await setup("receipt_reprint")).rows.find(
    (/** @type {any} */ r) => r.id === created.body.id,
  );
  expect(
    (
      await edit("receipt_reprint", row, {
        name: "SAMPLE updated reason",
        active: false,
      })
    ).status,
  ).toBe(200);
  expect(
    (await call("masters/reprint-choices")).body.rows.some(
      (/** @type {any} */ r) => r.code === "SAMPLE403",
    ),
  ).toBe(false);
  expect(
    (await setup("receipt_reprint")).rows.find(
      (/** @type {any} */ r) => r.id === row.id,
    ),
  ).toMatchObject({
    code: row.code,
    name: "SAMPLE updated reason",
    active: false,
  });
});

test("uploads retain only the target customer's hidden choices, never let a new customer adopt them", async () => {
  const customer = (await call(`customers/${store}`)).body;
  const priorForm = (await call("customers/enrollment-form")).body;
  const changed = await call(
    "customers/enrollment-form",
    {
      revision: priorForm.revision,
      fields: priorForm.fields.map((/** @type {any} */ f) => ({
        ...f,
        choices: f.choices.filter((/** @type {string} */ v) => v !== "Small"),
      })),
    },
    undefined,
    "PUT",
  );
  expect(changed.status).toBe(200);
  const form = changed.body;
  const field = form.fields[0];
  expect(customer.customFields[field.key]).toBe("Small");
  const header = [...CUSTOMER_HEADERS, ...form.fields.map(enrollmentHeader)];
  const values = {
    code: customer.code,
    registeredName: customer.registeredName,
    customerName: customer.customerName,
    typeOfBusiness: customer.typeOfBusiness,
    [`customFields.${field.key}`]: "Small",
  };
  const preview = await call("imports/customer-upload/preview", {
    header,
    rows: [{ rowNumber: 2, values }],
  });
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  expect(preview.body.errors, JSON.stringify(preview.body)).toEqual([]);
  const upload = await call("imports/customer-upload/runs", {
    header,
    rows: [{ rowNumber: 2, values: { ...values, telNo: "1234567" } }],
  });
  expect(upload.status, JSON.stringify(upload.body)).toBe(200);
  await runtime.workers.get(upload.body.id);
  const [run] =
    await h.db`select succeeded_count,failed_count from customer_upload_runs where id=${upload.body.id}`;
  expect(run).toEqual({ succeeded_count: 1, failed_count: 0 });
  const reopened = (await call(`customers/${store}`)).body;
  expect(reopened.typeOfBusiness).toBe(customer.typeOfBusiness);
  expect(reopened.customFields[field.key]).toBe("Small");
  expect(reopened.telNo).toBe("1234567");
  const fresh = await call("imports/customer-upload/preview", {
    header,
    rows: [{ rowNumber: 2, values: { ...values, code: "" } }],
  });
  expect(
    fresh.body.errors.some(
      (/** @type {any} */ e) => e.column === "typeOfBusiness",
    ),
  ).toBe(true);
  expect(
    fresh.body.errors.some(
      (/** @type {any} */ e) => e.column === `customFields.${field.key}`,
    ),
  ).toBe(true);
});

test("changes have readable before/after and actor attribution; retries cannot change payload", async () => {
  const log = await call("masters/reference-log?kind=selection");
  expect(log.status).toBe(200);
  expect(log.body.rows.length).toBeGreaterThan(0);
  expect(log.body.rows[0].actorName).toBeTruthy();
  expect(
    log.body.rows.some(
      (/** @type {any} */ r) =>
        r.before?.active === true && r.after?.active === false,
    ),
  ).toBe(true);
  const key = crypto.randomUUID();
  expect(
    (
      await save(
        { list: "type_of_business", name: "SAMPLE unique", code: "UNIQUE403" },
        key,
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await save(
        { list: "type_of_business", name: "DIFFERENT", code: "UNIQUE403" },
        key,
      )
    ).status,
  ).toBe(409);
});

test("readers cannot maintain lists or replay an earlier admin success after losing access", async () => {
  const body = {
      list: "type_of_business",
      code: "AUTH403",
      name: "SAMPLE access test",
    },
    key = crypto.randomUUID();
  expect((await save(body, key)).status).toBe(200);
  await h.db`update profiles set role='viewer' where id=${profile}`;
  await h.db`update employee_assignments set role='viewer' where profile_id=${profile}`;
  expect((await call("masters/selection-lists")).status).toBe(403);
  expect((await save(body, key)).status).toBe(403);
});
