import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { createDb } from "@sunpride/db/client";
import { MIGRATIONS_DIR } from "@sunpride/db/migrate";
import { createUser, startHarness } from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as masters } from "../src/domains/masters/index.js";
import { RECORD_TYPES } from "../src/domains/masters/record-data.js";

/** @type {import('./harness.js').Harness} */ let h;
/** @type {Record<string,string>} */ const cookies = {};
/** @type {Record<string,string>} */ const ids = {};
/** @param {string} who @param {string} path @param {any} [body] */
async function call(who, path, body) {
  const response = await h.fetch(`/api/v1/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { cookie: cookies[who] ?? "", "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: response.status,
    body: /** @type {any} */ (await response.json()),
  };
}
/** @param {string} type @param {string[]} records @param {string} dataKind @param {string} [who] */
const mark = (type, records, dataKind, who = "office") =>
  call(who, "masters/record-data", { type, ids: records, dataKind });
/** @param {string} type @param {string} id */
async function business(type, id) {
  return (
    await h.db.unsafe(`select to_jsonb(r) data from ${type} r where id=$1`, [
      id,
    ])
  )[0].data;
}

beforeAll(async () => {
  h = await startHarness({ installers: [org, masters] });
  const [root] =
    await h.db`insert into org_units(organization_id,code,name,type_code,status,effective_from) values('sunpride','SUNPRIDE','SP-0400 sample area','NATIONAL','active','2020-01-01') returning id`;
  ids.unit = root.id;
  h.setHooks({ rootUnitId: async () => root.id });
  for (const [name, role] of [
    ["office", "admin"],
    ["viewer", "viewer"],
    ["agent", "sales"],
  ]) {
    const user = await createUser(
      h,
      `${name}@sp400.example`,
      "sp400-test-password",
    );
    const [profile] =
      await h.db`insert into profiles(user_id,auth_subject,name,email,role,org_unit_id,status) values(${user},${user},${name},${`${name}@sp400.example`},${role},${root.id},'active') returning id`;
    ids[name] = profile.id;
    await h.db`insert into employee_assignments(profile_id,role,org_unit_id,effective_from,actor_subject,reason) values(${profile.id},${role},${root.id},'2020-01-01',${user},'SP-0400 sample')`;
    const response = await h.fetch("/api/auth/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: `${name}@sp400.example`,
        password: "sp400-test-password",
      }),
    });
    expect(response.status).toBe(200);
    cookies[name] = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  }
  for (const code of ["REAL", "DUMMY", "OLD"]) {
    const [row] =
      await h.db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,created_by) values('sunpride',${code},${code},'active',${root.id},'sample') returning id`;
    ids[code] = row.id;
  }
  const [product] =
    await h.db`insert into products(code,name,category,uom,unit_price,active) values('SP400','SP-0400 sample product','sample','EA',10,true) returning id`;
  ids.product = product.id;
  const [priceList] =
    await h.db`insert into price_lists(organization_id,code,name,currency,status,source,effective_from) values('sunpride','SP400','SP-0400 sample prices','PHP','active','office','2020-01-01') returning id`;
  const [price] =
    await h.db`insert into price_list_lines(organization_id,price_list_id,product_id,uom,unit_price_minor,effective_from) values('sunpride',${priceList.id},${product.id},'EA',1000,'2020-01-01') returning id`;
  ids.price = price.id;
  const [condition] =
    await h.db`insert into price_conditions(organization_id,vat_basis,sales_org_code,distribution_channel_code,combination,product_id,uom,unit_price_minor,source,effective_from,created_by,updated_by) values('sunpride','inclusive','1000','50','general',${product.id},'EA',1000,'office','2020-01-01','sample','sample') returning id`;
  ids.condition = condition.id;
  const [order] =
    await h.db`insert into orders(client_request_id,order_number,customer_code,salesperson_subject,status,subtotal,total) values('SP400','SP400','REAL','sample','draft',10,10) returning id`;
  ids.order = order.id;
}, 240000);
afterAll(async () => {
  await h?.close();
});

test("SP-0400 migration keeps pre-existing identities unmarked and preserves business rows", async () => {
  // A real pre-migration schema in a disposable database, not a mocked default.
  const base = new URL(h.dbUrl);
  const prefix = /^\/(sunpride_lane_[a-z0-9_]+)_t[a-f0-9]{12}$/.exec(
    base.pathname,
  )?.[1];
  if (!prefix)
    throw new Error("Use only the current lane's disposable database prefix");
  const name = `${prefix}_t${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
  await h.db.unsafe(`create database ${name}`);
  base.pathname = `/${name}`;
  const db = createDb(base.toString(), { max: 1 });
  try {
    for (const file of (await readdir(MIGRATIONS_DIR))
      .filter(
        // Reconstruct the schema before this migration, not a future schema with its dependency missing.
        (f) => f.endsWith(".sql") && f < "0875_sp0400_record_data_labels.sql",
      )
      .sort()) {
      await db.begin(async (t) => {
        await t.unsafe(await readFile(join(MIGRATIONS_DIR, file), "utf8"));
      });
    }
    const [row] =
      await db`insert into products(code,name,category,uom,unit_price,active) values('OLD','dummy-looking name must not be guessed','sample','EA',10,true) returning *`;
    const sql = await readFile(
      join(MIGRATIONS_DIR, "0875_sp0400_record_data_labels.sql"),
      "utf8",
    );
    await db.begin(async (t) => {
      await t.unsafe(sql);
    });
    expect(await db`select * from record_data_labels`).toHaveLength(0);
    const [after] = await db`select * from products where id=${row.id}`;
    expect(after).toEqual(row);
    const [fresh] =
      await db`insert into products(code,name,category,uom,unit_price,active) values('NEW','New sample','sample','EA',10,true) returning id`;
    expect(
      (
        await db`select data_kind from record_data_labels where record_id=${fresh.id}`
      )[0].data_kind,
    ).toBe("live");
  } finally {
    await db.close();
    await h.db.unsafe(`drop database ${name}`);
  }
}, 240000);

test("SP-0400 new records across supported writers default live; every catalogue type is readable", async () => {
  const triggers =
    await h.db`select c.relname from pg_trigger t join pg_class c on c.oid=t.tgrelid where t.tgname='suggest_live_record_data' order by c.relname`;
  expect(triggers.map((/** @type {any} */ r) => r.relname)).toEqual(
    [...RECORD_TYPES].sort(),
  );
  for (const type of RECORD_TYPES)
    expect(
      (await call("office", `masters/record-data?type=${type}`)).status,
    ).toBe(200);
  for (const [type, id] of [
    ["outlets", ids.REAL],
    ["products", ids.product],
    ["price_list_lines", ids.price],
    ["profiles", ids.agent],
    ["orders", ids.order],
  ]) {
    expect(
      (
        await h.db`select data_kind from record_data_labels where record_type=${type} and record_id=${id}`
      )[0].data_kind,
    ).toBe("live");
  }
});

test("SP-0400 individual and bulk marks preserve exact business rows, identities, linked records and audit who changed it", async () => {
  for (const [type, id] of [
    ["outlets", ids.DUMMY],
    ["products", ids.product],
    ["price_list_lines", ids.price],
    ["price_conditions", ids.condition],
    ["profiles", ids.agent],
    ["orders", ids.order],
  ]) {
    const before = await business(type, id);
    expect((await mark(type, [id], "test")).status).toBe(200);
    expect(await business(type, id)).toEqual(before);
    const [label] =
      await h.db`select * from record_data_labels where record_type=${type} and record_id=${id}`;
    expect(label.data_kind).toBe("test");
    expect(label.marked_by).toBe(ids.office);
    const events =
      await h.db`select * from record_data_label_events where record_type=${type} and record_id=${id}`;
    expect(events).toHaveLength(1);
    expect(events[0].actor_profile_id).toBe(ids.office);
    expect((await mark(type, [id], "test")).status).toBe(200);
    expect(
      await h.db`select * from record_data_label_events where record_type=${type} and record_id=${id}`,
    ).toHaveLength(1);
  }
  expect((await mark("outlets", [ids.REAL, ids.DUMMY], "live")).status).toBe(
    200,
  );
  expect(
    (
      await call("office", "masters/record-data?type=products&dataKind=test")
    ).body.rows.map((/** @type {any} */ r) => r.id),
  ).toEqual([ids.product]);
  expect((await call("office", `customers/${ids.REAL}`)).body.dataKind).toBe(
    "live",
  );
});

test("SP-0400 malformed, unknown, missing and read-only writes fail without partial marks", async () => {
  const before =
    await h.db`select * from record_data_labels where record_type='outlets' and record_id=${ids.REAL}`;
  expect(
    (await mark("outlets", [ids.REAL, crypto.randomUUID()], "test")).status,
  ).toBe(404);
  expect((await mark("outlets", [ids.REAL, ids.REAL], "test")).status).toBe(
    422,
  );
  expect((await mark("outlets", ["not-a-uuid"], "test")).status).toBe(400);
  expect(
    (await mark("users;drop table users", [ids.REAL], "test")).status,
  ).toBe(422);
  expect((await mark("outlets", [ids.REAL], "other")).status).toBe(422);
  for (const who of ["viewer", "agent", "anonymous"]) {
    expect([401, 403]).toContain(
      (await mark("outlets", [ids.REAL], "test", who)).status,
    );
    expect([401, 403]).toContain(
      (await call(who, "masters/record-data?type=profiles")).status,
    );
  }
  expect(
    await h.db`select * from record_data_labels where record_type='outlets' and record_id=${ids.REAL}`,
  ).toEqual(before);
});

test("SP-0400 customer create accepts test checkbox; filtered lists/export pagination retain the mark", async () => {
  const created = await call("office", "customers", {
    custodianOrgUnitId: ids.unit,
    customer: { customerName: "SP400 checkbox" },
    saveAsDraft: true,
    dataKind: "test",
  });
  expect(created.status).toBe(200);
  expect(created.body.dataKind).toBe("test");
  const data = await call("office", "customers?dataKind=test&offset=0");
  expect(data.status).toBe(200);
  expect(data.body.rows.map((/** @type {any} */ r) => r.id)).toContain(
    created.body.id,
  );
  expect(
    data.body.rows.every((/** @type {any} */ r) => r.dataKind === "test"),
  ).toBe(true);
  const legacy =
    await h.db`delete from record_data_labels where record_type='outlets' and record_id=${ids.OLD} returning record_id`;
  expect(legacy).toHaveLength(1); // Fixture simulates an old row; the feature has no delete endpoint.
  expect(
    (
      await call("office", "customers?dataKind=unmarked&offset=0")
    ).body.rows.map((/** @type {any} */ r) => r.id),
  ).toEqual([ids.OLD]);
  expect((await call("office", "customers?dataKind=bad")).status).toBe(422);
  const first = await call(
    "office",
    "masters/record-data?type=outlets&dataKind=test&offset=0",
  );
  expect(first.body.total).toBe(1);
  expect(
    (
      await call(
        "office",
        "masters/record-data?type=outlets&dataKind=test&offset=50",
      )
    ).body,
  ).toEqual({ total: 1, rows: [] });
  const cursor = await call("office", "customers?dataKind=test&limit=1");
  expect(cursor.body.rows[0].dataKind).toBe("test");
});
