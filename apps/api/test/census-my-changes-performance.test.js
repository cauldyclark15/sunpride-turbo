import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "./harness.js";
import { install } from "../src/domains/masters/index.js";
import { myStoreChanges } from "../src/domains/masters/census.js";
import { actorFor } from "../src/core/context.js";
import { ensureRoot, identityHooks } from "../src/domains/org/identity.js";
import { sha256Hex } from "../src/core/util.js";

/** @type {Awaited<ReturnType<typeof startHarness>>} */ let h;
/** @type {{id:string,profileId:string,access:string}[]} */ const people = [];
/** @type {string[]} */ let outlets = [];
const at = Date.parse("2026-12-01T00:00:00Z");

/** Synthetic native sessions exercise real HTTP authentication, not a phone or live data.
 * @param {number} who */
async function request(who) {
  const res = await h.fetch("/api/v1/masters/census/my-changes", {
    headers: {
      authorization: `Bearer ${people[who].access}`,
      "x-app": "field-android",
    },
  });
  return { status: res.status, body: /** @type {any} */ (await res.json()) };
}

/** Explain the actual handler statements, including its real parameter values.
 * @param {number} who */
async function plansFor(who) {
  /** @type {any[]} */ const plans = [];
  const db = new Proxy(h.db, {
    apply(target, self, args) {
      const [parts, ...params] = args;
      const sql = parts.reduce(
        (
          /** @type {string} */ q,
          /** @type {string} */ s,
          /** @type {number} */ i,
        ) => q + (i ? `$${i}` : "") + s,
        "",
      );
      return target
        .unsafe(`explain (analyze,buffers,format json) ${sql}`, params)
        .then((rows) => {
          plans.push(rows[0]["QUERY PLAN"][0]);
          return [];
        });
    },
    get(target, key) {
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  await myStoreChanges({ db, actor: await actorFor(h.db, people[who].id) });
  return plans;
}
/** @param {any} plan @returns {any[]} */
function nodes(plan) {
  return [plan, ...(plan.Plans ?? []).flatMap(nodes)];
}

beforeAll(async () => {
  h = await startHarness({ installers: [install] });
  h.setHooks(identityHooks(h.env));
  const unit = await ensureRoot(h.db);
  for (const role of ["sales", "sales", "sales", "viewer"]) {
    const email = `census${people.length}@example.test`;
    const [u] =
      await h.db`insert into users(email,password_hash) values(${email},'unusable') returning id`;
    const [p] =
      await h.db`insert into profiles(user_id,name,email,role,status,org_unit_id)
      values(${u.id},'Census fixture',${email},${role},'active',${unit}) returning id`;
    const [s] =
      await h.db`insert into sessions(user_id,app,token_hash,expires_at)
      values(${u.id},'field-android',${sha256Hex(crypto.randomUUID())},now()+interval '1 hour') returning id`;
    const access = `spa_${crypto.randomUUID().replaceAll("-", "")}`;
    await h.db`insert into access_tokens(session_id,token_hash,expires_at)
      values(${s.id},${sha256Hex(access)},now()+interval '15 minutes')`;
    people.push({ id: u.id, profileId: p.id, access });
  }
  outlets = (
    await h.db`insert into outlets(organization_id,code,name,status,enrolment_status,custodian_org_unit_id,created_by,deleted_at)
      select 'sunpride','CENSUS-'||g,'Synthetic census store',
        case when g=4 then 'active' when g in (5,6) then 'inactive' else 'prospect' end,
        case when g=6 then 'rejected' when g in (4,5) then 'approved' else 'provisional' end,
        ${unit},${people[0].id},case when g=7 then now() else null end
      from generate_series(1,7) g returning id,code`
  )
    .sort((/** @type {any} */ a, /** @type {any} */ b) =>
      a.code.localeCompare(b.code),
    )
    .map((/** @type {any} */ r) => String(r.id));
  await h.db`insert into customer_profiles(outlet_id,approval_requested,updated_by)
    select id,code<>'CENSUS-2','fixture' from outlets`;
  // SP-0384 permits submitted customers without a pin; only an explicit unsubmitted row is draft.
  for (const id of [outlets[1], outlets[2]])
    await h.db`insert into outlet_pins(outlet_id,latitude,longitude,radius_meters,source,status,effective_from,proposed_by,proposed_at)
      values(${id},10.3,123.9,50,'gps','pending',${new Date(at)},${people[0].id},${new Date(at)})`;
  // More than the response limits, with newer pending entries and deleted rows.
  for (const [who, count] of [
    [0, 1005],
    [1, 2000],
    [2, 6],
  ]) {
    await h.db`insert into outlet_enrolments(organization_id,outlet_id,org_unit_id,status,provisional_code,client_request_id,proposed_by,proposed_by_profile_id,proposed_at,updated_at,decision_reason,deleted_at)
      select 'sunpride',(${h.db.array(outlets.slice(0, 6), "UUID")})[1+(g%6)],${unit},
        case when g%3=0 then 'pending' when g%3=1 then 'approved' else 'rejected' end,
        'fixture',${String(who)}||':'||g,${people[who].id},${people[who].profileId},${new Date(at)},
        ${new Date(at)}::timestamptz+g*interval '1 second','Fixture rejection',null
      from generate_series(1,${count}) g`;
  }
  // These used to be excluded by the lifecycle join/filter, so they must not consume the limit.
  await h.db`insert into outlet_enrolments(organization_id,outlet_id,org_unit_id,status,provisional_code,client_request_id,proposed_by,proposed_by_profile_id,proposed_at,updated_at,deleted_at)
    values('sunpride',${outlets[6]},${unit},'pending','fixture','deleted-outlet',${people[0].id},${people[0].profileId},${new Date(at)},now(),null),
    ('sunpride',${outlets[0]},${unit},'pending','fixture','deleted-enrolment',${people[0].id},${people[0].profileId},${new Date(at)},now(),now())`;
  const [batch] =
    await h.db`insert into census_batches(code,name,org_unit_id,expected_outlets,effective_from)
    values('CENSUS-PERF','Synthetic census',${unit},1,${new Date(at)}) returning id`;
  for (const [who, count] of [
    [0, 105],
    [1, 2000],
    [2, 6],
  ]) {
    await h.db`insert into census_captures(id,batch_id,actor_profile_id,payload_hash,name,address,captured_at,owner_name,owner_phone,kind,target_outlet_id)
      select gen_random_uuid(),${batch.id},${people[who].profileId},${String(who)}||':'||g,
      'Fixture change','Fixture address',${new Date(at)}::timestamptz-g*interval '1 second',
      'Fixture owner','','change',${outlets[0]} from generate_series(1,${count}) g`;
    await h.db`insert into census_reviews(capture_id,decision,actor_profile_id,reason,created_at)
      select id,case when split_part(payload_hash,':',2)::int%2=0 then 'accept' else 'reject' end,
        ${people[1].profileId},'Fixture review',${new Date(at)}::timestamptz+split_part(payload_hash,':',2)::int*interval '1 second'
      from census_captures where actor_profile_id=${people[who].profileId} and payload_hash<>${`${who}:105`}`;
  }
  for (const table of [
    "census_captures",
    "census_reviews",
    "outlet_enrolments",
    "outlets",
    "customer_profiles",
    "outlet_pins",
  ])
    await h.db.unsafe(`analyze ${table}`);
}, 60000);
afterAll(async () => {
  await h?.close();
}, 30000);

test("my changes preserves own newest decisions, lifecycle states, limits and access", async () => {
  const result = await request(0);
  expect(result.status).toBe(200);
  const edits =
    await h.db`select c.id,c.target_outlet_id,r.decision,r.reason,r.created_at
    from census_captures c join census_reviews r on r.capture_id=c.id
    where c.actor_profile_id=${people[0].profileId} and c.kind='change' order by r.created_at desc limit 100`;
  expect(result.body.items).toEqual(
    edits.map((/** @type {any} */ r) => ({
      captureId: r.id,
      targetOutletId: r.target_outlet_id,
      decision: r.decision === "accept" ? "accepted" : "rejected",
      reason: r.decision === "accept" ? null : r.reason,
      decidedAt: new Date(r.created_at).getTime(),
    })),
  );
  expect(result.body.items).toHaveLength(100);
  expect(result.body.customerStates).toHaveLength(1000);
  expect(
    result.body.customerStates.map((/** @type {any} */ r) => r.captureId),
  ).toEqual(Array.from({ length: 1000 }, (_, i) => `0:${1005 - i}`));
  const states = [
    "prospect",
    "draft",
    "prospect",
    "active",
    "inactive",
    "not_approved",
  ];
  for (const state of result.body.customerStates)
    expect(state.customerState).toBe(
      states[Number(state.captureId.split(":")[1]) % 6],
    );
  const decided = Array.from({ length: 1005 }, (_, i) => 1005 - i)
    .filter((g) => g % 3 !== 0)
    .slice(0, 100);
  expect(result.body.customers).toEqual(
    decided.map((g) => ({
      captureId: `0:${g}`,
      outletId: outlets[g % 6],
      decision: g % 3 === 1 ? "accepted" : "rejected",
      reason: g % 3 === 1 ? null : "Fixture rejection",
      code: g % 3 === 1 ? `CENSUS-${1 + (g % 6)}` : null,
      decidedAt: at + g * 1000,
    })),
  );
  expect((await request(3)).status).toBe(403);
  const denied = await h.fetch("/api/v1/masters/census/my-changes");
  expect(denied.status).toBe(401);
});

test("my changes seeks the caller's history instead of scanning other people's rows", async () => {
  // A small personal history amid larger unrelated history must use the actor indexes.
  // The boundary case above intentionally owns a third of this tiny fixture;
  // PostgreSQL may reasonably choose sequential scans for that unselective case.
  const plans = await plansFor(2);
  expect(plans).toHaveLength(3);
  for (const [i, plan] of plans.entries()) {
    const scans = nodes(plan.Plan).filter((n) =>
      ["census_captures", "census_reviews", "outlet_enrolments"].includes(
        n["Relation Name"],
      ),
    );
    console.log(
      "CENSUS_QUERY_PLAN",
      JSON.stringify({
        query: i,
        executionMs: plan["Execution Time"],
        sharedBlocks:
          plan.Plan["Shared Hit Blocks"] + plan.Plan["Shared Read Blocks"],
        scans: scans.map((n) => ({
          relation: n["Relation Name"],
          type: n["Node Type"],
          index: n["Index Name"],
          rows: n["Actual Rows"],
          removed: n["Rows Removed by Filter"] ?? 0,
          loops: n["Actual Loops"],
        })),
      }),
    );
  }
  for (const plan of plans) {
    const scans = nodes(plan.Plan).filter((n) =>
      ["census_captures", "census_reviews", "outlet_enrolments"].includes(
        n["Relation Name"],
      ),
    );
    expect(scans.length).toBeGreaterThan(0);
    for (const scan of scans) {
      expect(scan["Node Type"]).not.toBe("Seq Scan");
      expect(scan["Rows Removed by Filter"] ?? 0).toBeLessThan(10);
    }
  }
  const sparse = await request(2);
  expect(sparse.status).toBe(200);
  expect(sparse.body.items).toHaveLength(6);
  expect(sparse.body.customerStates).toHaveLength(6);
  expect(sparse.body.customers).toHaveLength(4);
  for (const row of [...sparse.body.customerStates, ...sparse.body.customers])
    expect(row.captureId.startsWith("2:")).toBe(true);
  const times = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    expect((await request(0)).status).toBe(200);
    times.push(performance.now() - start);
  }
  console.log(
    "CENSUS_LOCAL_HTTP",
    JSON.stringify({ samples: times.length, maxMs: Math.max(...times) }),
  );
  expect(Math.max(...times)).toBeLessThan(3000);
}, 30000);

test("my changes keeps retained decisions but refreshes live customer states", async () => {
  const before = (await request(2)).body;
  expect(
    before.customerStates.find((/** @type {any} */ r) => r.captureId === "2:2")
      ?.customerState,
  ).toBe("prospect");
  await h.db`update customer_profiles set approval_requested=false where outlet_id=${outlets[2]}`;
  await h.db`update outlet_enrolments set deleted_at=now() where proposed_by=${people[2].id} and client_request_id='2:4'`;
  const after = await request(2);
  expect(after.status).toBe(200);
  expect(
    after.body.customerStates.find(
      (/** @type {any} */ r) => r.captureId === "2:2",
    )?.customerState,
  ).toBe("draft");
  expect(
    after.body.customerStates.some(
      (/** @type {any} */ r) => r.captureId === "2:4",
    ),
  ).toBe(false);
  expect(
    after.body.customers.find((/** @type {any} */ r) => r.captureId === "2:4"),
  ).toMatchObject({
    outletId: outlets[4],
    decision: "accepted",
    code: "CENSUS-5",
    reason: null,
  });
});

test("SP-0338 actual customer responses carry private correlated timings through telemetry ingestion", async () => {
  const headers = {
    authorization: `Bearer ${people[2].access}`,
    "x-app": "field-android",
    "x-census-trace-id": people[2].profileId,
    "x-request-id": "SAMPLE-sensitive",
  };
  const res = await h.fetch(
    "/api/v1/masters/census/my-changes?ignored=SAMPLE-sensitive",
    { headers },
  );
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(await res.json()).toEqual((await request(2)).body);
  const trace = res.headers.get("x-census-trace-id");
  const phases = res.headers.get("server-timing");
  expect(trace).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  expect(trace).not.toBe(people[2].profileId);
  expect(res.headers.has("x-me-trace-id")).toBe(false);
  expect(phases).toMatch(
    /^app;dur=\d+\.\d, auth;dur=\d+\.\d, access;dur=\d+\.\d, edits;dur=\d+\.\d, states;dur=\d+\.\d, customers;dur=\d+\.\d$/,
  );
  expect(phases).not.toContain("SAMPLE");
  const eventId = crypto.randomUUID();
  // Synthetic phone elapsed time with the real local response timings, not live latency proof.
  const props = {
    endpoint: "GET /api/v1/masters/census/my-changes",
    method: "GET",
    status: 200,
    duration_ms: 4000,
    offline: false,
    request_id: trace,
    ...Object.fromEntries(
      [
        ...String(phases).matchAll(
          /(app|auth|access|edits|states|customers);dur=([\d.]+)/g,
        ),
      ].map((m) => [`${m[1]}_ms`, Number(m[2])]),
    ),
  };
  const uploaded = await h.fetch("/api/v1/telemetry/batch", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({
      app: "field_android",
      app_version: "SAMPLE-SP0338",
      build: "SAMPLE",
      install_id: crypto.randomUUID(),
      events: [
        { id: eventId, ts: new Date().toISOString(), type: "api_call", props },
      ],
    }),
  });
  expect(uploaded.status).toBe(200);
  expect((await uploaded.json()).accepted).toBe(1);
  const [stored] =
    await h.db`select props from telemetry_events where id=${eventId}`;
  expect(stored.props).toEqual(props);
  const refused = await h.fetch("/api/v1/masters/census/my-changes", {
    headers: { "x-app": "field-android" },
  });
  expect(refused.status).toBe(401);
  expect(refused.headers.get("x-census-trace-id")).not.toBe(trace);
  expect(refused.headers.get("server-timing")).toMatch(
    /^app;dur=[\d.]+, auth;dur=[\d.]+, access;dur=[\d.]+$/,
  );
  expect((await refused.json()).error.code).toBe("unauthenticated");
  const denied = await h.fetch("/api/v1/masters/census/my-changes", {
    headers: { authorization: `Bearer ${people[3].access}` },
  });
  expect(denied.status).toBe(403);
  expect(denied.headers.get("server-timing")).not.toContain("edits");
  const unrelated = await h.fetch("/healthz");
  expect(unrelated.headers.has("server-timing")).toBe(false);
  expect(unrelated.headers.has("x-census-trace-id")).toBe(false);
});
