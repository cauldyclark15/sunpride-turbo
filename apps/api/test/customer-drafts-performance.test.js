import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness, deviceKey, registerDevice } from "./harness.js";
import { install as masters } from "../src/domains/masters/index.js";
import { install as org } from "../src/domains/org/index.js";
import { ensureRoot } from "../src/domains/org/identity.js";
import { readCustomer } from "../src/domains/masters/customers.js";
import { sha256Hex } from "../src/core/util.js";

/** @type {Awaited<ReturnType<typeof startHarness>>} */ let h;
/** @type {string[]} */ let ids;
/** @type {string[]} */ let statements = [];
let access = "",
  profileId = "",
  root = "";

/** Observe the real handler's query construction without executing lazy SQL fragments.
 * All reads still use PostgreSQL; timings are local synthetic-fixture HTTP timings.
 * @param {any} router @param {any} platform */
function measuredMasters(router, platform) {
  masters(
    new Proxy(router, {
      get(target, key) {
        if (key === "get")
          return (/** @type {string} */ path, /** @type {any} */ handler) =>
            target.get(
              path,
              path !== "/api/v1/customers/drafts"
                ? handler
                : (/** @type {any} */ c) => {
                    const db = new Proxy(c.db, {
                      apply(target, self, args) {
                        statements.push(args[0].join("?"));
                        return Reflect.apply(target, self, args);
                      },
                      get(target, key) {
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
    }),
    platform,
  );
}

/** @param {string} [query] */
async function request(query = "") {
  statements = [];
  const started = performance.now();
  const res = await h.fetch(`/api/v1/customers/drafts${query}`, {
    headers: { authorization: `Bearer ${access}` },
  });
  const body = /** @type {any} */ (await res.json());
  return { status: res.status, body, ms: performance.now() - started };
}

/** Match the saved-customer draft contract, including string-only form values.
 * @param {any} customer */
function draftProfile(customer) {
  const ship = customer.shipTos[0] ?? {};
  return JSON.parse(
    JSON.stringify({
      form: Object.fromEntries(
        Object.entries(customer).filter(
          ([, value]) => typeof value === "string",
        ),
      ),
      customFields: customer.customFields,
      sameAsCustomer: ship.sameAsCustomer,
      shipToParty: ship.shipToParty,
      shipToAddress: ship.shipToAddress,
      shipToMobileNo: ship.mobileNo,
      shipToEmail: ship.email,
    }),
  );
}

beforeAll(async () => {
  h = await startHarness({ installers: [org, measuredMasters] });
  root = await ensureRoot(h.db);
  const [user] =
    await h.db`insert into users(email,password_hash) values('drafts@example.test','unusable') returning id`;
  const [profile] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id)
    values(${user.id},${user.id},'Draft fixture','drafts@example.test','manager','active',${root}) returning id`;
  profileId = profile.id;
  const [session] =
    await h.db`insert into sessions(user_id,app,token_hash,expires_at)
    values(${user.id},'field-android',${sha256Hex(crypto.randomUUID())},now()+interval '1 hour') returning id`;
  access = `spa_${crypto.randomUUID().replaceAll("-", "")}`;
  await h.db`insert into access_tokens(session_id,token_hash,expires_at)
    values(${session.id},${sha256Hex(access)},now()+interval '15 minutes')`;
  // Just one full page plus two continuation rows, not a production/volume proof.
  ids = (
    await h.db`insert into outlets(organization_id,code,name,status,enrolment_status,custodian_org_unit_id,created_by,updated_at)
    select 'sunpride','DRAFT-'||g,'Synthetic draft '||g,'prospect','provisional',${root},${user.id},'2026-12-01T00:00:00Z'::timestamptz
    from generate_series(1,52) g returning id`
  )
    .map((/** @type {any} */ r) => r.id)
    .sort();
  await h.db`insert into customer_profiles(outlet_id,registered_name,approval_requested,updated_by)
    select id,name,false,'fixture' from outlets`;
  await h.db`update customer_profiles set trade_name='Distinct saved trade name',custom_fields='{"sample":"Unfinished answer"}' where outlet_id=${ids[0]}`;
  await h.db`insert into customer_ship_tos(outlet_id,ordinal,same_as_customer,ship_to_party,ship_to_address,mobile_no,email,updated_by)
    values(${ids[0]},1,false,'Later delivery','Later address','09222222222','later@example.test','fixture'),
      (${ids[0]},0,false,'First delivery','First address','09111111111','first@example.test','fixture'),
      (${ids[1]},0,true,'Other customer','Other address','09333333333','other@example.test','fixture')`;
}, 60000);
afterAll(async () => {
  await h?.close();
}, 30000);

test("SP-0346 saved draft pages load customer facts once, preserving details and pagination", async () => {
  const times = [];
  for (let i = 0; i < 3; i++) {
    const page = await request();
    const referenceReads = statements.filter((sql) =>
      sql.includes("from customer_reference_values"),
    ).length;
    console.log(
      "DRAFTS_LOCAL_PAGE",
      JSON.stringify({
        ms: page.ms,
        taggedQueries: statements.length,
        referenceReads,
      }),
    );
    times.push(page.ms);
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect(page.body.rows.map((/** @type {any} */ r) => r.id)).toEqual(
      ids.slice(0, 50),
    );
    expect(page.body).toMatchObject({ total: 52, hasMore: true });
    expect(referenceReads).toBe(1);
    expect(
      statements.filter((sql) => sql.includes("from customer_ship_tos")),
    ).toHaveLength(1);
    // Includes one lazy set fragment, the count/page queries and the bounded projection.
    expect(statements.length).toBeLessThanOrEqual(12);
    for (const id of ids.slice(0, 3)) {
      const customer = await readCustomer(h.db, id);
      expect(
        page.body.rows.find((/** @type {any} */ r) => r.id === id),
      ).toEqual({
        id,
        rowKey: `customer:${id}`,
        customerCode: customer.code,
        profile: draftProfile(customer),
        addedByName: "Draft fixture",
        updatedAt: new Date("2026-12-01T00:00:00Z").getTime(),
        status: "draft",
        canApprove: false,
      });
    }
  }
  const next = await request("?offset=50");
  expect(next.status).toBe(200);
  expect(next.body.rows.map((/** @type {any} */ r) => r.id)).toEqual(
    ids.slice(50),
  );
  expect(next.body).toMatchObject({ total: 52, hasMore: false });
  expect(Math.max(...times)).toBeLessThan(3000);
}, 30000);

test("SP-0346 count-only and empty pages do not load customer detail", async () => {
  expect((await request("?countOnly=true")).body).toEqual({ total: 52 });
  expect(statements).toHaveLength(2);
  expect((await request("?offset=100")).body).toEqual({
    rows: [],
    total: 52,
    hasMore: false,
  });
  expect(statements).toHaveLength(3);
});

test("SP-0346 mixed phone and saved drafts retain ordering, raw answers and deduplication", async () => {
  const device = await registerDevice(h, {
    profileId,
    orgUnitId: root,
    key: await deviceKey(),
  });
  const phoneId = crypto.randomUUID();
  const raw = {
    form: { registeredName: "Unfinished phone customer", email: "unfinished@" },
    details: { creditLimit: "1." },
    sameAsCustomer: false,
  };
  await h.db`insert into customer_enrollment_drafts(device_id,draft_id,actor_profile_id,org_unit_id,revision,status,profile,updated_at)
    values(${device},${phoneId},${profileId},${root},1,'draft',${raw},'2026-12-02T00:00:00Z')`;
  await h.db`insert into customer_capture_revisions(profile_id,draft_id,outlet_id,revision,customer_hash)
    values(${profileId},${phoneId},${ids[0]},1,'synthetic')`;
  const first = await request();
  expect(first.status).toBe(200);
  expect(first.body).toMatchObject({ total: 52, hasMore: true });
  expect(first.body.rows[0]).toEqual({
    id: phoneId,
    rowKey: `${device}:${phoneId}`,
    profile: raw,
    addedByName: "Draft fixture",
    updatedAt: new Date("2026-12-02T00:00:00Z").getTime(),
    status: "draft",
    canApprove: false,
  });
  expect(first.body.rows.slice(1).map((/** @type {any} */ r) => r.id)).toEqual(
    ids.slice(1, 50),
  );
  expect(
    statements.filter((sql) => sql.includes("from customer_reference_values")),
  ).toHaveLength(1);
  const next = await request("?offset=50");
  expect(next.body.rows.map((/** @type {any} */ r) => r.id)).toEqual(
    ids.slice(50),
  );
  expect(next.body).toMatchObject({ total: 52, hasMore: false });
  expect((await request("?countOnly=true")).body).toEqual({ total: 52 });
  // A phone-only page needs no saved-customer projection at all.
  await h.db`update outlets set status='active',enrolment_status='approved'`;
  expect((await request()).body).toEqual({
    rows: [first.body.rows[0]],
    total: 1,
    hasMore: false,
  });
  expect(statements).toHaveLength(3);
});
