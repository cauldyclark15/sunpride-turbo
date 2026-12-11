import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "./harness.js";
import { install as masters } from "../src/domains/masters/index.js";
import { install as org } from "../src/domains/org/index.js";
import { ensureRoot } from "../src/domains/org/identity.js";
import {
  readCustomer,
  readCustomers,
} from "../src/domains/masters/customers.js";
import { sha256Hex } from "../src/core/util.js";

/** @type {Awaited<ReturnType<typeof startHarness>>} */ let h;
/** @type {string[]} */ let ids;
let access = "",
  userId = "",
  root = "";
/** @type {{sql:string,ms:number}[]} */ let statements = [];
let active = 0,
  peak = 0,
  delayMs = 0;

/** Count tagged AND unsafe statements in the actual HTTP handler.
 * @param {any} router @param {any} platform */
function measuredMasters(router, platform) {
  const measured = new Proxy(router, {
    get(target, key) {
      if (key === "get")
        return (/** @type {string} */ path, /** @type {any} */ handler) =>
          target.get(
            path,
            path !== "/api/v1/customers/unfinished"
              ? handler
              : async (/** @type {any} */ c) => {
                  const record = async (
                    /** @type {string} */ sql,
                    /** @type {any} */ query,
                  ) => {
                    const started = performance.now();
                    peak = Math.max(peak, ++active);
                    try {
                      // Explicitly synthetic round-trip delay; queries still execute against PostgreSQL.
                      if (delayMs) await Bun.sleep(delayMs);
                      const rows = await query;
                      statements.push({ sql, ms: performance.now() - started });
                      return rows;
                    } finally {
                      active--;
                    }
                  };
                  const db = new Proxy(c.db, {
                    apply(target, self, args) {
                      return record(
                        args[0].join("?"),
                        Reflect.apply(target, self, args),
                      );
                    },
                    get(target, key) {
                      if (key === "unsafe")
                        return (
                          /** @type {string} */ sql,
                          /** @type {any[]} */ params,
                        ) => record(sql, target.unsafe(sql, params));
                      const value = Reflect.get(target, key);
                      return typeof value === "function"
                        ? value.bind(target)
                        : value;
                    },
                  });
                  return handler({ ...c, db });
                },
          );
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  masters(measured, platform);
}

/** @param {string} [query] */
async function request(query = "") {
  const res = await h.fetch(`/api/v1/customers/unfinished${query}`, {
    headers: { authorization: `Bearer ${access}` },
  });
  return { status: res.status, body: /** @type {any} */ (await res.json()) };
}

beforeAll(async () => {
  h = await startHarness({ installers: [org, measuredMasters] });
  root = await ensureRoot(h.db);
  const [user] =
    await h.db`insert into users(email,password_hash) values('unfinished@example.test','unusable') returning id`;
  userId = user.id;
  await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id)
    values(${userId},${userId},'Unfinished fixture','unfinished@example.test','sales','active',${root})`;
  const [session] =
    await h.db`insert into sessions(user_id,app,token_hash,expires_at)
    values(${userId},'field-android',${sha256Hex(crypto.randomUUID())},now()+interval '1 hour') returning id`;
  access = `spa_${crypto.randomUUID().replaceAll("-", "")}`;
  await h.db`insert into access_tokens(session_id,token_hash,expires_at)
    values(${session.id},${sha256Hex(access)},now()+interval '15 minutes')`;
  // One page and two continuation rows; synthetic data only, no live phone proof.
  ids = (
    await h.db`insert into outlets(organization_id,code,name,status,enrolment_status,custodian_org_unit_id,created_by)
    select 'sunpride','UNFINISHED-'||g,'Synthetic unfinished customer','prospect','provisional',${root},${userId}
    from generate_series(1,27) g returning id`
  )
    .map((/** @type {any} */ r) => r.id)
    .sort();
  await h.db`insert into customer_profiles(outlet_id,registered_name,approval_requested,updated_by)
    select id,'Synthetic unfinished customer',false,'fixture' from outlets`;
  await h.db`insert into customer_ship_tos(outlet_id,ordinal,ship_to_party,updated_by)
    values(${ids[0]},1,'Second delivery','fixture'),(${ids[0]},0,'First delivery','fixture'),(${ids[1]},0,'Other delivery','fixture')`;
  // Prefer a current verified pin over a newer pending one, never future or expired pins.
  await h.db`insert into outlet_pins(outlet_id,latitude,longitude,radius_meters,source,status,effective_from,effective_to,proposed_by,proposed_at)
    values(${ids[0]},10.1,123.1,50,'gps','verified',now()-interval '1 day',null,'fixture',now()-interval '1 day'),
      (${ids[0]},10.2,123.2,50,'gps','pending',now()-interval '1 hour',null,'fixture',now()),
      (${ids[1]},10.3,123.3,50,'gps','pending',now()+interval '1 day',null,'fixture',now()),
      (${ids[1]},10.4,123.4,50,'gps','pending',now()-interval '2 day',now()-interval '1 day','fixture',now())`;
}, 60000);
afterAll(async () => {
  await h?.close();
}, 30000);

test("unfinished customer pages load shared data once and retain ordered complete profiles", async () => {
  const times = [];
  for (let i = 0; i < 3; i++) {
    statements = [];
    peak = 0;
    const start = performance.now();
    const page = await request();
    times.push(performance.now() - start);
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect(page.body.rows.map((/** @type {any} */ r) => r.id)).toEqual(
      ids.slice(0, 25),
    );
    expect(page.body.nextCursor).toBe(ids[24]);
    for (const row of page.body.rows) expect(row.customerState).toBe("draft");
    const referenceReads = statements.filter((s) =>
      s.sql.includes("from customer_reference_values"),
    ).length;
    console.log(
      "UNFINISHED_LOCAL_PAGE",
      JSON.stringify({
        ms: times.at(-1),
        statements: statements.length,
        referenceReads,
        peak,
      }),
    );
    expect(referenceReads).toBe(1);
    expect(
      statements.filter((s) => s.sql.includes("from customer_ship_tos")),
    ).toHaveLength(1);
    expect(statements.length).toBeLessThan(250);
    expect(peak).toBeLessThanOrEqual(5);
    // Shared projection matches the single-customer contract, including all child facts.
    for (const id of ids.slice(0, 2))
      expect(
        page.body.rows.find((/** @type {any} */ r) => r.id === id),
      ).toEqual(await readCustomer(h.db, id));
    expect(page.body.rows[0]).toMatchObject({
      latitude: 10.1,
      longitude: 123.1,
      pinStatus: "verified",
    });
    expect(
      page.body.rows[0].shipTos.map((/** @type {any} */ s) => s.shipToParty),
    ).toEqual(["First delivery", "Second delivery"]);
    expect(page.body.rows[1].latitude).toBeNull();
    expect(
      page.body.rows[1].shipTos.map((/** @type {any} */ s) => s.shipToParty),
    ).toEqual(["Other delivery"]);
  }
  const next = await request(`?cursor=${ids[24]}`);
  expect(next.status).toBe(200);
  expect(next.body.rows.map((/** @type {any} */ r) => r.id)).toEqual(
    ids.slice(25),
  );
  expect(next.body.nextCursor).toBeNull();
  expect(Math.max(...times)).toBeLessThan(3000);
}, 30000);

test("unfinished page stays below three seconds with a synthetic 10ms cost per real read", async () => {
  delayMs = 10;
  peak = 0;
  statements = [];
  const start = performance.now();
  try {
    const page = await request();
    const ms = performance.now() - start;
    console.log(
      "UNFINISHED_SYNTHETIC_LATENCY",
      JSON.stringify({ delayMs, ms, statements: statements.length, peak }),
    );
    expect(page.status).toBe(200);
    expect(page.body.rows).toHaveLength(25);
    expect(peak).toBeLessThanOrEqual(5);
    expect(ms).toBeLessThan(3000);
  } finally {
    delayMs = 0;
  }
}, 30000);

test("batched projection preserves saved answers and does not mix facts across customers", async () => {
  const fieldMissing = [
    { field: "street1", message: "Street 1 is required." },
    { field: "email", message: "Check the email address." },
  ];
  const fieldSubmitted = { email: "unfinished@", street1: "" };
  const customFields = { cf_0123456789abcdef0123456789abcdef: "Saved answer" };
  await h.db`update customer_profiles set trade_name='Saved trade name',tin='001-002-003-00004',credit_limit=123.45,
    sales_org_code='1000',sales_office_code='100',tax_classification_code='1',
    field_missing=${JSON.stringify(fieldMissing)}::text::jsonb,field_submitted=${JSON.stringify(fieldSubmitted)}::text::jsonb,custom_fields=${JSON.stringify(customFields)}::text::jsonb where outlet_id=${ids[0]}`;
  await h.db`insert into customer_ship_tos(outlet_id,ordinal,ship_to_party,updated_by,deleted_at)
    values(${ids[0]},2,'Removed delivery','fixture',now())`;

  const missingId = crypto.randomUUID();
  const projected = await readCustomers(h.db, [ids[1], missingId, ids[0]]);
  expect(projected.map((r) => r.id)).toEqual([ids[1], ids[0]]);
  expect(projected[0]).toMatchObject({
    tradeName: null,
    creditLimit: null,
    fieldMissing: null,
    fieldSubmitted: null,
    customFields: {},
    latitude: null,
  });
  expect(projected[1]).toMatchObject({
    tradeName: "Saved trade name",
    tin: "001-002-003-00004",
    creditLimit: 123.45,
    salesOrgName: "SFI",
    salesOfficeName: "SFI Cebu",
    taxClassificationName: "Liable for Taxes",
    fieldMissing: [fieldMissing[1]],
    fieldSubmitted,
    customFields,
    latitude: 10.1,
    longitude: 123.1,
    pinStatus: "verified",
    customerState: "draft",
  });
  expect(
    projected[1].shipTos.map((/** @type {any} */ s) => s.shipToParty),
  ).toEqual(["First delivery", "Second delivery"]);
  expect((await request()).body.rows[0]).toEqual(projected[1]);
  await expect(readCustomer(h.db, missingId)).rejects.toMatchObject({
    status: 404,
  });
});

test("batch projection skips empty pages and refuses unbounded reads before querying", async () => {
  const unusedDb = () => {
    throw new Error("No query should run");
  };
  expect(await readCustomers(unusedDb, [])).toEqual([]);
  await expect(
    readCustomers(unusedDb, Array(101).fill(ids[0])),
  ).rejects.toThrow("Choose up to 100 customers.");
});

test("an entirely denied page keeps its cursor so later accessible customers are not lost", async () => {
  const units =
    await h.db`insert into org_units(organization_id,code,name,type_code,parent_id,status,effective_from)
    values('sunpride','UNFINISHED-A','Fixture area A','region',${root},'active',now()-interval '1 day'),
      ('sunpride','UNFINISHED-B','Fixture area B','region',${root},'active',now()-interval '1 day') returning id,code`;
  const a = units.find((/** @type {any} */ r) => r.code === "UNFINISHED-A").id;
  const b = units.find((/** @type {any} */ r) => r.code === "UNFINISHED-B").id;
  await h.db`update profiles set org_unit_id=${a} where user_id=${userId}`;
  await h.db`update outlets set custodian_org_unit_id=${b} where id=any(${h.db.array(ids.slice(0, 25), "UUID")})`;
  await h.db`update outlets set custodian_org_unit_id=${a} where id=any(${h.db.array(ids.slice(25), "UUID")})`;
  statements = [];
  const first = await request();
  expect(first.status).toBe(200);
  expect(first.body).toEqual({ rows: [], nextCursor: ids[24] });
  expect(
    statements.filter((s) => s.sql.includes("from customer_reference_values")),
  ).toHaveLength(0);
  const next = await request(`?cursor=${first.body.nextCursor}`);
  expect(next.status).toBe(200);
  expect(next.body.rows.map((/** @type {any} */ r) => r.id)).toEqual(
    ids.slice(25),
  );
  expect(next.body.nextCursor).toBeNull();
  expect((await h.fetch("/api/v1/customers/unfinished")).status).toBe(401);
  expect((await request("?cursor=bad")).status).toBe(400);
});
