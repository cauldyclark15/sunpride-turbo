import { afterAll, beforeAll, expect, test } from "bun:test";
import { tx } from "@sunpride/db/client";
import { startHarness } from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as masters } from "../src/domains/masters/index.js";
import { install as fiscal } from "../src/domains/fiscal/index.js";
import { install as truckweek } from "../src/domains/truckweek/index.js";

/** @type {import('./harness.js').Harness} */ let h;
let cookie = "",
  root = "",
  person = "",
  subject = "";
/** @param {string} path @param {any} body @param {string} [key] */
async function command(path, body, key = crypto.randomUUID()) {
  const res = await h.fetch(`/api/v1/${path}`, {
    method: "POST",
    headers: {
      cookie,
      "content-type": "application/json",
      "idempotency-key": key,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  expect(res.status, JSON.stringify(data)).toBe(200);
  return data;
}
/** @param {string} table @param {string} id */
async function entries(table, id) {
  return h.db`select * from audit_logs where entity_type=${table} and entity_id=${id} order by created_at,id`;
}
beforeAll(async () => {
  h = await startHarness({ installers: [org, masters, fiscal, truckweek] });
  await h.db`insert into users(email,password_hash) values('boss@example.com',${await Bun.password.hash("audit-test-only-password")})`;
  const login = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "boss@example.com",
      password: "audit-test-only-password",
    }),
  });
  expect(login.status).toBe(200);
  cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const me = await (await h.fetch("/api/me", { headers: { cookie } })).json();
  root = me.profile.orgUnitId;
  person = me.profile.id ?? me.profile._id;
  subject = (
    await h.db`select auth_subject from profiles where id=${person}`
  )[0].auth_subject;
}, 30_000);
afterAll(async () => h?.close());

test("every W0/W1 master and settlement authority has all-event capture, with no missing tables silently skipped", async () => {
  const tables = [];
  for (const migration of [
    "0863_sp377_audit_logs.sql",
    "0863_sp377_audit_route_masters.sql",
  ]) {
    const sql = await Bun.file(
      new URL(`../../../packages/db/migrations/${migration}`, import.meta.url),
    ).text();
    const list = sql.split("foreach t in array array[")[1].split("] loop")[0];
    tables.push(...[...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
  }
  expect(tables.length).toBeGreaterThan(50);
  for (const table of [
    ...tables,
    "products",
    "customers",
    "outlets",
    "org_units",
    "positions",
    "units_of_measure",
    "uom_conversions",
    "price_lists",
    "price_list_lines",
    "fiscal_authority_rules",
    "fiscal_override_requests",
    "fiscal_override_events",
    "van_settlements",
    "van_settlement_decisions",
    "van_variance_cases",
    "van_variance_decisions",
    "stock_request_settings",
    "truck_stock_reasons",
    "truck_week_loading",
    "truck_week_loaded_lines",
    "truck_week_checks",
    "truck_week_locks",
    "truck_week_amendments",
    "truck_week_remittances",
    "product_categories",
    "form_choice_values",
    "record_data_labels",
    "record_data_label_events",
  ]) {
    const rows =
      await h.db`select t.tgtype::int as flags,t.tgenabled from pg_trigger t where t.tgrelid=to_regclass(${table}) and not t.tgisinternal and t.tgfoid in ('audit_capture_master_change()'::regprocedure,'fiscal_capture_change()'::regprocedure,'audit_capture_weekly_change()'::regprocedure,'audit_capture_metadata_change()'::regprocedure)`;
    expect(rows.length, table).toBeGreaterThan(0);
    expect(
      rows.some(
        (/** @type {any} */ r) => r.tgenabled === "O" && (r.flags & 29) === 29,
      ),
      table,
    ).toBe(true);
  }
});

test("actual master command is attributed in audit_logs; exact replay creates no extra change", async () => {
  const b = {
    kind: "channel",
    code: "SP377-CHANNEL",
    label: "Sample channel",
    baseVersion: 0,
    orgUnitId: root,
    data: {},
    status: "active",
  };
  const key = crypto.randomUUID();
  const result = await command("masters/definitions/save", b, key);
  const rows = await entries("master_definitions", result.id);
  expect(rows.length).toBeGreaterThan(0);
  expect(rows[0].subject).toBe(subject);
  expect(JSON.parse(rows[0].details).after.code).toBe(b.code);
  await command("masters/definitions/save", b, key);
  expect((await entries("master_definitions", result.id)).length).toBe(
    rows.length,
  );
});

test("reference master insert, rename and delete each have safe before/after with a stable key", async () => {
  const code = "9900000000";
  await tx(h.db, async (db) => {
    await db`select set_config('sunpride.actor',${subject},true)`;
    await db`insert into ph_regions(code,name) values(${code},'SAMPLE before')`;
    await db`update ph_regions set name='SAMPLE after' where code=${code}`;
    await db`delete from ph_regions where code=${code}`;
  });
  const rows = await entries("ph_regions", code);
  expect(rows.map((/** @type {any} */ r) => r.action).sort()).toEqual([
    "data.delete",
    "data.insert",
    "data.update",
  ]);
  expect(rows.every((/** @type {any} */ r) => r.subject === subject)).toBe(
    true,
  );
  const edit = JSON.parse(
    rows.find((/** @type {any} */ r) => r.action === "data.update").details,
  );
  expect(edit.before.name).toBe("SAMPLE before");
  expect(edit.after.name).toBe("SAMPLE after");
});

test("must-carry policy edits retain the exact before/after quantity in audit_logs", async () => {
  const [p] =
    await h.db`insert into products(organization_id,code,name,category,uom,unit_price,active) values('sunpride','SP377-AUDIT','Sample audit pack','Sample','PC',0,true) returning id`;
  let id = "";
  await tx(h.db, async (db) => {
    await db`select set_config('sunpride.actor',${subject},true)`;
    const [r] =
      await db`insert into van_must_carry(org_unit_id,product_id,min_base,set_by) values(${root},${p.id},2,${subject}) returning id`;
    id = r.id;
    await db`update van_must_carry set min_base=3 where id=${id}`;
    await db`delete from van_must_carry where id=${id}`;
  });
  const rows = await entries("van_must_carry", id);
  expect(rows).toHaveLength(3);
  const edit = JSON.parse(
    rows.find((/** @type {any} */ r) => r.action === "data.update").details,
  );
  expect(edit.before.min_base).toBe(2);
  expect(edit.after.min_base).toBe(3);
});

test("unlabelled updates and deletes never inherit a previous editor's identity", async () => {
  const [r] =
    await h.db`insert into customer_reference_values(list,sales_org_code,code,name,sort_order,source,updated_by) values('distribution_channel','1000','377','Sample attribution',999,'sample',${subject}) returning id`;
  await h.db`update customer_reference_values set name='Sample corrected' where id=${r.id}`;
  await h.db`delete from customer_reference_values where id=${r.id}`;
  const rows = await entries("customer_reference_values", r.id);
  expect(rows).toHaveLength(3);
  expect(
    rows.find((/** @type {any} */ e) => e.action === "data.insert").subject,
  ).toBe(subject);
  expect(
    rows
      .filter((/** @type {any} */ e) => e.action !== "data.insert")
      .every((/** @type {any} */ e) => e.subject === "system:unattributed"),
  ).toBe(true);
});

test("profile changes never copy credentials and rejected transactions leave no audit residue", async () => {
  const before = (await entries("profiles", person)).length;
  await expect(
    tx(h.db, async (db) => {
      await db`select set_config('sunpride.actor',${subject},true)`;
      await db`update profiles set name='SHOULD ROLLBACK' where id=${person}`;
      throw new Error("late refusal");
    }),
  ).rejects.toThrow("late refusal");
  expect((await entries("profiles", person)).length).toBe(before);
  await tx(h.db, async (db) => {
    await db`select set_config('sunpride.actor',${subject},true)`;
    await db`update profiles set name='Sample audit person' where id=${person}`;
  });
  const last = (await entries("profiles", person)).find(
    (/** @type {any} */ r) =>
      JSON.parse(r.details).after?.name === "Sample audit person",
  );
  expect(last).toBeDefined();
  expect(JSON.parse(last.details).after).not.toHaveProperty("email");
  expect(JSON.parse(last.details).after).not.toHaveProperty("auth_subject");
});

test("all five override requests, decisions and consumption are indexed, without secret codes or raw facts", async () => {
  // An independent requester is persisted; the web command still runs as the current approver.
  const [user] =
    await h.db`insert into users(email,password_hash) values('audit-seller@example.com','test-only-not-login') returning id`;
  const seller = crypto.randomUUID();
  await h.db`insert into profiles(id,user_id,auth_subject,name,email,role,status,org_unit_id) values(${seller},${user.id},${user.id},'Sample requester','audit-seller@example.com','sales','active',${root})`;
  for (const kind of ["price", "credit", "stock", "discount", "void"]) {
    const rule = await command("fiscal/authority/save", {
      orgUnitId: root,
      kind,
      role: "sales",
      channel: "GT",
      minCentavos: "0",
      maxCentavos: "100000",
      selfLimitCentavos: "0",
      approverRoles: ["super_admin"],
      offlineAllowed: true,
      effectiveFrom: "2026-01-01T00:00:00Z",
    });
    const id = crypto.randomUUID();
    await tx(h.db, async (db) => {
      await db`select set_config('sunpride.actor',${user.id},true)`;
      await db`insert into fiscal_override_requests(id,rule_id,org_unit_id,requester_id,kind,channel,amount_centavos,facts,facts_hash,reason,requires_second,expires_at) values(${id},${rule.id},${root},${seller},${kind},'GT',100,${{ secret: "DO-NOT-COPY-377" }},'sample-hash','Sample override',true,now()+interval '1 day')`;
    });
    const result = await command("fiscal/overrides/decide", {
      id,
      decision: "approved",
      reason: "Sample approval",
      offline: true,
    });
    const [event] =
      await h.db`select id from fiscal_override_events where request_id=${id} and kind='approved'`;
    const decisions = await entries("fiscal_override_events", event.id);
    expect(decisions).toHaveLength(1);
    expect(decisions[0].subject).toBe(subject);
    expect(JSON.parse(decisions[0].details).after.kind).toBe("approved");
    expect((await entries("fiscal_override_requests", id))[0].subject).toBe(
      user.id,
    );
    expect(decisions[0].details).not.toContain(result.offlineCode);
    expect(
      JSON.stringify(await entries("fiscal_override_requests", id)),
    ).not.toContain("DO-NOT-COPY-377");
    // Actual consumption is exercised by fiscal.test.js; this checks the independent writer boundary.
    const [used] =
      await h.db`insert into fiscal_override_events(request_id,kind,actor_profile_id,reason,operation_id) values(${id},'consumed',${seller},'Sample consumption',${crypto.randomUUID()}) returning id`;
    const consumed = await entries("fiscal_override_events", used.id);
    expect(consumed).toHaveLength(1);
    expect(consumed[0].subject).toBe(user.id);
  }
});

test("operation-keyed van events enter audit_logs once, omitting arbitrary evidence and approval data", async () => {
  const id = crypto.randomUUID();
  await h.db`insert into van_audit_events(actor_profile_id,actor_name,kind,entity_id,details) values(${person},'Sample approver','van.settlement.revised',${id},${{ code: "SECRET-APPROVAL-377", coordinates: [1, 2], clientOpId: crypto.randomUUID() }})`;
  const [row] = await entries("van", id);
  expect(row.subject).toBe(subject);
  expect(row.action).toBe("van.settlement.revised");
  expect(row.details).not.toContain("SECRET-APPROVAL-377");
  expect(row.details).not.toContain("coordinates");
});

test("weekly numbering setup changes are indexed with the current command author and no extra replay", async () => {
  const key = crypto.randomUUID();
  await command("stock-requests/settings", { seriesScope: "company" }, key);
  const first = await entries("stock_request_settings", "sunpride");
  expect(first).toHaveLength(1);
  expect(first[0].subject).toBe(subject);
  expect(JSON.parse(first[0].details).after.series_scope).toBe("company");
  await command("stock-requests/settings", { seriesScope: "company" }, key);
  expect(await entries("stock_request_settings", "sunpride")).toHaveLength(1);
  await command("stock-requests/settings", { seriesScope: "depot" });
  const changes = await entries("stock_request_settings", "sunpride");
  expect(changes).toHaveLength(2);
  const edit = changes.find(
    (/** @type {any} */ r) => r.action === "data.update",
  );
  expect(edit.subject).toBe(subject);
  expect(JSON.parse(edit.details)).toMatchObject({
    before: { series_scope: "company" },
    after: { series_scope: "depot" },
  });
  await expect(
    tx(h.db, async (db) => {
      await db`update stock_request_settings set series_scope='company' where organization_id='sunpride'`;
      throw new Error("late weekly refusal");
    }),
  ).rejects.toThrow("late weekly refusal");
  expect(await entries("stock_request_settings", "sunpride")).toHaveLength(2);
  await h.db`update stock_request_settings set series_scope='company' where organization_id='sunpride'`;
  const unattributed = (
    await entries("stock_request_settings", "sunpride")
  ).filter((/** @type {any} */ r) => r.subject === "system:unattributed");
  expect(unattributed).toHaveLength(1);
});

test("new office choices and automatically introduced product categories enter the shared audit index", async () => {
  for (const [list, table] of [
    ["product_category", "product_categories"],
    ["receipt_reprint", "form_choice_values"],
  ]) {
    const create = { list, code: "SP377-CHOICE", name: "SAMPLE choice" };
    const key = crypto.randomUUID();
    const added = await command(
      "masters/reference/selection-save",
      create,
      key,
    );
    const first = await entries(table, added.id);
    expect(first, table).toHaveLength(1);
    expect(first[0].action).toBe("data.insert");
    expect(first[0].subject).toBe(subject);
    await command("masters/reference/selection-save", create, key);
    expect(await entries(table, added.id)).toHaveLength(1);
    const data = await (
      await h.fetch(`/api/v1/masters/selection-lists?list=${list}`, {
        headers: { cookie },
      })
    ).json();
    const row = data.rows.find((/** @type {any} */ r) => r.id === added.id);
    const update = {
      list,
      id: added.id,
      name: "SAMPLE hidden choice",
      active: false,
      baseUpdatedAt: row.updatedAt,
    };
    const updateKey = crypto.randomUUID();
    await command("masters/reference/selection-save", update, updateKey);
    const changed = await entries(table, added.id);
    expect(changed).toHaveLength(2);
    const edit = changed.find(
      (/** @type {any} */ r) => r.action === "data.update",
    );
    expect(edit.subject).toBe(subject);
    expect(JSON.parse(edit.details)).toMatchObject({
      before: { name: "SAMPLE choice", active: true },
      after: { name: "SAMPLE hidden choice", active: false },
    });
    await command("masters/reference/selection-save", update, updateKey);
    expect(await entries(table, added.id)).toHaveLength(2);
  }
  await tx(h.db, async (db) => {
    await db`select set_config('sunpride.actor',${subject},true)`;
    await db`insert into products(code,name,category,uom,unit_price,active) values('SP377-CATEGORY','SAMPLE category capture','SP377-AUTO-CATEGORY','PC',0,true)`;
  });
  const [category] =
    await h.db`select id from product_categories where code='SP377-AUTO-CATEGORY'`;
  const automatic = await entries("product_categories", category.id);
  expect(automatic).toHaveLength(1);
  expect(automatic[0].subject).toBe(subject);
  expect(JSON.parse(automatic[0].details).after.code).toBe(
    "SP377-AUTO-CATEGORY",
  );
});

test("live/test marking retains safe before/after and independent author in audit_logs, including repeated marks by the same person", async () => {
  const [p] =
    await h.db`insert into products(code,name,category,uom,unit_price,active) values('SP377-LABEL','SAMPLE label audit','Sample','PC',0,true) returning id`;
  const key = `products:${p.id}`;
  const before = await entries("record_data_labels", key);
  expect(before).toHaveLength(1);
  const mark = async (/** @type {string} */ kind) =>
    command("masters/record-data", {
      type: "products",
      ids: [p.id],
      dataKind: kind,
    });
  await mark("test");
  const changed = await entries("record_data_labels", key);
  expect(changed).toHaveLength(2);
  const edit = changed.find(
    (/** @type {any} */ r) => r.action === "data.update",
  );
  expect(edit.subject).toBe(subject);
  expect(JSON.parse(edit.details)).toMatchObject({
    before: { data_kind: "live" },
    after: { data_kind: "test", record_type: "products", record_id: p.id },
  });
  const [event] =
    await h.db`select id from record_data_label_events where record_type='products' and record_id=${p.id}`;
  const history = await entries("record_data_label_events", event.id);
  expect(history).toHaveLength(1);
  expect(history[0].subject).toBe(subject);
  expect(JSON.parse(history[0].details).after).toMatchObject({
    before_kind: "live",
    after_kind: "test",
  });
  expect(JSON.parse(history[0].details).after).not.toHaveProperty(
    "actor_profile_id",
  );
  await mark("test");
  expect(await entries("record_data_labels", key)).toHaveLength(2);
  expect(await entries("record_data_label_events", event.id)).toHaveLength(1);
  await mark("live");
  const restored = await entries("record_data_labels", key);
  expect(restored).toHaveLength(3);
  expect(
    restored
      .filter((/** @type {any} */ r) => r.action === "data.update")
      .every((/** @type {any} */ r) => r.subject === subject),
  ).toBe(true);
  for (const sql of [
    "update record_data_label_events set after_kind='test' where id=$1",
    "delete from record_data_label_events where id=$1",
    "truncate record_data_label_events",
  ])
    await expect(
      tx(h.db, async (db) => {
        await db.unsafe(sql, sql.includes("$1") ? [event.id] : []);
      }),
    ).rejects.toThrow("append-only");
});

test("audit_logs and both specialized histories refuse UPDATE, DELETE and TRUNCATE", async () => {
  for (const table of [
    "audit_logs",
    "fiscal_audit_events",
    "van_audit_events",
  ]) {
    const [row] = await h.db.unsafe(`select id from ${table} limit 1`);
    expect(row, table).toBeDefined();
    for (const sql of [
      `update ${table} set id=id where id=$1`,
      `delete from ${table} where id=$1`,
      `truncate ${table}`,
    ]) {
      await expect(
        tx(h.db, async (db) => {
          await db.unsafe(sql, sql.includes("$1") ? [row.id] : []);
        }),
      ).rejects.toThrow("append-only");
    }
  }
});
