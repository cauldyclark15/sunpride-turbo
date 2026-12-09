import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "./harness.js";
import { install } from "../src/domains/coverage/index.js";

/** @type {Awaited<ReturnType<typeof startHarness>>} */ let h;
/** @type {Record<string, any>} */ const people = {};
/** @type {Record<string, string>} */ const cookies = {};
let rootId = "",
  branchId = "";
const endpoint = "/api/v1/coverage/non-visit-activities";
/** @param {string} who @param {string} path @param {any} [body] */
async function request(who, path, body) {
  const res = await h.fetch(path, {
    method: body ? "POST" : "GET",
    headers: { cookie: cookies[who] ?? "", "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, data: /** @type {any} */ (await res.json()) };
}
/** @param {string} who @param {string} action @param {any} body */
async function plan(who, action, body) {
  return request(who, `/api/v1/coverage/${action}`, {
    ...body,
    idempotencyKey: crypto.randomUUID(),
  });
}
/** @param {any} result */
function ok(result) {
  expect(result.status).toBe(200);
  return result.data;
}
const slot = (
  activityKind = "SAMPLE office meeting",
  slotKey = "activity:sample",
) => ({
  slotKey,
  serviceDate: "2030-01-03",
  kind: "non_visit",
  activityKind,
  sequence: 1,
  expectedDurationMinutes: 30,
  requiredObjectives: [],
  intents: [],
});
beforeAll(async () => {
  h = await startHarness({ installers: [install] });
  const db = h.db;
  const [root] =
    await db`insert into org_units(organization_id,code,name,type_code,status,effective_from) values('sunpride','SAMPLE-ROOT','Sample national office','national','active','2020-01-01') returning id`;
  const [branch] =
    await db`insert into org_units(organization_id,code,name,type_code,status,effective_from) values('sunpride','SAMPLE-BRANCH','Sample branch','region','active','2020-01-01') returning id`;
  rootId = root.id;
  branchId = branch.id;
  const [ds] =
    await db`insert into positions(organization_id,code,label,category,active) values('sunpride','DS','Distributor Specialist','field',true) returning id`;
  for (const [name, role, unit] of [
    ["office", "admin", rootId],
    ["owner", "super_admin", rootId],
    ["regional", "admin", branchId],
    ["sales", "sales", branchId],
    ["manager", "manager", rootId],
    ["viewer", "viewer", rootId],
    ["analyst", "analyst", rootId],
    ["operations", "operations", rootId],
  ]) {
    const [u] =
      await db`insert into users(email,password_hash) values(${`${name}@example.test`},'unused-test-password') returning id`;
    const [p] =
      await db`insert into profiles(user_id,name,email,role,status,org_unit_id,position_id) values(${u.id},${name},${`${name}@example.test`},${role},'active',${unit},${ds.id}) returning *`;
    await db`insert into employee_assignments(profile_id,org_unit_id,role,position_id,effective_from,actor_subject,reason) values(${p.id},${unit},${role},${ds.id},'2020-01-01',${u.id},'Sample fixture')`;
    people[name] = p;
    const token = `sps_${crypto.randomUUID().replaceAll("-", "")}`;
    await db`insert into sessions(token_hash,user_id,app,expires_at) values(${new Bun.CryptoHasher("sha256").update(token).digest("hex")},${u.id},'web',${new Date(Date.now() + 3600000)})`;
    cookies[name] = `sp_session=${token}`;
  }
  h.setHooks({
    rootUnitId: async () => rootId,
    loadProfile: async (db, userId) => {
      const [p] =
        await db`select * from profiles where user_id=${userId} and deleted_at is null`;
      return p
        ? {
            id: p.id,
            userId: p.user_id,
            role: p.role,
            name: p.name,
            status: p.status,
            orgUnitId: p.org_unit_id,
          }
        : null;
    },
  });
}, 30000);
afterAll(async () => {
  await h?.close();
});

test("empty office list; only national administrators maintain it, all plan readers can choose", async () => {
  expect(ok(await request("office", endpoint))).toEqual({
    canManage: true,
    activities: [],
  });
  expect((await request("", endpoint)).status).toBe(401);
  for (const who of [
    "regional",
    "sales",
    "manager",
    "viewer",
    "analyst",
    "operations",
  ]) {
    expect(ok(await request(who, endpoint)).canManage).toBe(false);
    expect(
      (await request(who, endpoint, { name: "Not authorized", active: true }))
        .status,
    ).toBe(403);
  }
  expect(await h.db`select * from non_visit_activity_definitions`).toHaveLength(
    0,
  );
  expect(
    await h.db`select * from audit_logs where action='non_visit_activity.saved'`,
  ).toHaveLength(0);
});

test("add, rename, turn off and reactivate are audited; unchanged saves and stale versions are safe", async () => {
  const added = ok(
    await request("office", endpoint, {
      name: " SAMPLE audit activity ",
      active: true,
    }),
  );
  const save = (/** @type {any} */ body) =>
    request("office", endpoint, { id: added.id, ...body });
  ok(
    await save({
      name: "SAMPLE renamed activity",
      active: true,
      baseVersion: 1,
    }),
  );
  expect(
    (await save({ name: "Stale edit", active: true, baseVersion: 1 })).status,
  ).toBe(422);
  ok(
    await save({
      name: "SAMPLE renamed activity",
      active: false,
      baseVersion: 2,
    }),
  );
  ok(
    await save({
      name: "SAMPLE renamed activity",
      active: true,
      baseVersion: 3,
    }),
  );
  ok(
    await save({
      name: "SAMPLE renamed activity",
      active: true,
      baseVersion: 4,
    }),
  );
  const [row] =
    await h.db`select * from non_visit_activity_definitions where id=${added.id}`;
  expect(row).toMatchObject({
    name: "SAMPLE renamed activity",
    active: true,
    version: 4,
  });
  const events =
    await h.db`select * from audit_logs where entity_id=${added.id} order by created_at,id`;
  expect(events).toHaveLength(4);
  expect(
    events.every(
      (/** @type {any} */ e) =>
        e.subject === people.office.user_id && e.created_at,
    ),
  ).toBe(true);
  expect(JSON.parse(events[0].details)).toEqual({
    before: null,
    after: { name: "SAMPLE audit activity", active: true },
  });
  expect(JSON.parse(events[2].details)).toEqual({
    before: { name: "SAMPLE renamed activity", active: true },
    after: { name: "SAMPLE renamed activity", active: false },
  });
  expect(
    (
      await request("office", endpoint, {
        name: "sample renamed activity",
        active: true,
      })
    ).status,
  ).toBe(422);
  expect(
    (await request("office", endpoint, { name: " ", active: true })).status,
  ).toBe(422);
  expect(
    (await request("office", endpoint, { name: "Work-With", active: true }))
      .status,
  ).toBe(422);
});

test("real cookie plan save, rename/off, resave, sign and revision preserve saved names; new free text/off choices fail", async () => {
  const activity = ok(
    await request("office", endpoint, {
      name: "SAMPLE office meeting",
      active: true,
    }),
  );
  const p = ok(
    await plan("sales", "plans/create", {
      assigneeProfileId: people.sales.id,
      localMonth: "2030-01",
    }),
  );
  ok(
    await plan("sales", "plans/saveDraft", {
      planId: p._id,
      outlets: [],
      slots: [slot()],
      submit: false,
    }),
  );
  ok(
    await request("office", endpoint, {
      id: activity.id,
      name: "SAMPLE renamed meeting",
      active: false,
      baseVersion: 1,
    }),
  );
  const detailPath = `/api/v1/coverage/plans/detail?input=${encodeURIComponent(JSON.stringify({ planId: p._id }))}`;
  expect(ok(await request("sales", detailPath)).slots[0].activityKind).toBe(
    "SAMPLE office meeting",
  );
  ok(
    await plan("sales", "plans/saveSlots", {
      planId: p._id,
      slots: [{ ...slot(), serviceDate: "2030-01-04" }],
    }),
  );
  for (const changed of [
    slot("Arbitrary text"),
    slot("SAMPLE renamed meeting"),
    slot("SAMPLE office meeting", "new-key"),
    slot("Invented routine", "routine:fake"),
  ]) {
    expect(
      (
        await plan("sales", "plans/saveSlots", {
          planId: p._id,
          slots: [changed],
        })
      ).status,
    ).toBe(422);
  }
  expect(ok(await request("sales", detailPath)).slots[0].serviceDate).toBe(
    "2030-01-04",
  );
  ok(await plan("sales", "plans/submit", { planId: p._id }));
  ok(await plan("owner", "plans/approve", { planId: p._id }));
  const [signed] =
    await h.db`select signed_content,content_hash from coverage_plans where id=${p._id}`;
  expect(signed.signed_content.slots[0].activityKind).toBe(
    "SAMPLE office meeting",
  );
  const revised = ok(
    await plan("sales", "plans/createRevision", {
      planId: p._id,
      effectiveFromDate: "2030-01-02",
    }),
  );
  const copy = ok(
    await request(
      "sales",
      `/api/v1/coverage/plans/detail?input=${encodeURIComponent(JSON.stringify({ planId: revised._id }))}`,
    ),
  );
  expect(copy.slots[0].activityKind).toBe("SAMPLE office meeting");
  expect(
    (await h.db`select content_hash from coverage_plans where id=${p._id}`)[0]
      .content_hash,
  ).toBe(signed.content_hash);
  // Pre-list plans have only the saved text: keep it, but never admit it as a new choice.
  await h.db`update coverage_plan_slots set activity_kind=' Legacy saved name ' where plan_id=${revised._id}`;
  ok(
    await plan("sales", "plans/saveDraft", {
      planId: revised._id,
      outlets: [],
      slots: [slot(" Legacy saved name ")],
      submit: false,
    }),
  );
  expect(
    (
      await h.db`select activity_kind from coverage_plan_slots where plan_id=${revised._id}`
    )[0].activity_kind,
  ).toBe(" Legacy saved name ");
});

test("DS Work-With stays available and approval still requires its named truck", async () => {
  const p = ok(
    await plan("sales", "plans/create", {
      assigneeProfileId: people.sales.id,
      localMonth: "2030-02",
    }),
  );
  const work = { ...slot("Work-With"), serviceDate: "2030-02-03" };
  ok(
    await plan("sales", "plans/saveDraft", {
      planId: p._id,
      outlets: [],
      slots: [work],
      submit: true,
    }),
  );
  const refused = await plan("owner", "plans/approve", { planId: p._id });
  expect(refused.status).toBe(422);
  expect(JSON.stringify(refused.data)).toContain("named truck");
  ok(await plan("owner", "plans/returnPlan", { planId: p._id, reason: "" }));
  ok(
    await plan("sales", "plans/saveDraft", {
      planId: p._id,
      outlets: [],
      slots: [{ ...work, namedTruckRef: "SAMPLE-TRUCK-01" }],
      submit: true,
    }),
  );
  ok(await plan("owner", "plans/approve", { planId: p._id }));
  const [row] =
    await h.db`select signed_content from coverage_plans where id=${p._id}`;
  expect(row.signed_content.slots[0]).toMatchObject({
    activityKind: "Work-With",
    namedTruckRef: "SAMPLE-TRUCK-01",
  });
});

test("maintenance rechecks persisted access and concurrent duplicate additions create one audited name", async () => {
  const results = await Promise.all(
    [1, 2].map(() =>
      request("office", endpoint, {
        name: "SAMPLE concurrent name",
        active: true,
      }),
    ),
  );
  expect(results.map((r) => r.status).sort()).toEqual([200, 422]);
  expect(
    await h.db`select id from non_visit_activity_definitions where name='SAMPLE concurrent name'`,
  ).toHaveLength(1);
  await h.db`update profiles set org_unit_id=${branchId} where id=${people.office.id}`;
  expect(
    (
      await request("office", endpoint, {
        name: "Not national anymore",
        active: true,
      })
    ).status,
  ).toBe(403);
  await h.db`update profiles set org_unit_id=${rootId},status='disabled' where id=${people.office.id}`;
  expect(
    (
      await request("office", endpoint, {
        name: "No longer active",
        active: true,
      })
    ).status,
  ).toBe(403);
});
