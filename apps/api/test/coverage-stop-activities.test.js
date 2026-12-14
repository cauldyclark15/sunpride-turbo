import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "./harness.js";
import { install } from "../src/domains/coverage/index.js";
import { identityHooks } from "../src/domains/org/identity.js";
import { setHooks } from "../src/core/hooks.js";

/** @type {Awaited<ReturnType<typeof startHarness>>} */ let h;
/** @type {any} */ let admin;
/** @type {any} */ let seller;
/** @type {any} */ let plan;
/** @type {any} */ let shared;
/** @type {any} */ let routeTask;
/** @type {any} */ let tradeTask;
/** @type {any} */ let routine;
/** @type {any[]} */ let stores = [];
const month = "2030-01";
/** @param {any} who @param {string} path @param {any} [body] */
async function request(who, path, body) {
  const res = await h.fetch(`/api/v1/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { cookie: who.cookie, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: /** @type {any} */ (await res.json()) };
}
/** @param {any} who @param {string} path @param {any} body */
async function post(who, path, body) {
  const r = await request(who, path, body);
  expect(r.status, JSON.stringify(r.data)).toBe(200);
  return r.data;
}
/** @param {string} action @param {any} body */
const command = (action, body) =>
  post(seller, `coverage/plans/${action}`, {
    idempotencyKey: crypto.randomUUID(),
    ...body,
  });
/** @param {string} action @param {any} body */
const attempt = (action, body) =>
  request(seller, `coverage/plans/${action}`, {
    idempotencyKey: crypto.randomUUID(),
    ...body,
  });
async function detail() {
  return (
    await request(
      seller,
      `coverage/plans/detail?input=${encodeURIComponent(JSON.stringify({ planId: plan._id }))}`,
    )
  ).data;
}
/** @param {number} i @param {string} date @param {string[]} ids @param {number} [sequence] */
const stop = (i, date, ids, sequence = 1) => ({
  slotKey: `${stores[i].id}:${date}`,
  outletId: stores[i].id,
  kind: "outlet_visit",
  serviceDate: date,
  sequence,
  expectedDurationMinutes: 20,
  requiredObjectives: [],
  intents: [],
  storeWork: { activityIds: ids },
});
async function state() {
  return {
    plans: await h.db`select * from coverage_plans order by id`,
    slots: await h.db`select * from coverage_plan_slots order by id`,
    outlets: await h.db`select * from coverage_plan_outlets order by id`,
    audits: await h.db`select * from coverage_audit_events order by id`,
    commands:
      await h.db`select * from coverage_commands order by actor_id,command_key`,
  };
}
beforeAll(async () => {
  h = await startHarness({
    installers: [install, () => setHooks(identityHooks({}))],
  });
  const [unit] =
    await h.db`insert into org_units(organization_id,code,name,type_code,status,effective_from) values('sunpride','SUNPRIDE','SAMPLE office','national','active','2020-01-01') returning id`;
  for (const role of ["super_admin", "sales"]) {
    const [u] =
      await h.db`insert into users(email,password_hash) values(${`SAMPLE340-${role}@example.test`},'unused fixture') returning id`;
    const [p] =
      await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id,channel_scope) values(${u.id},${u.id},${`SAMPLE340 ${role}`},${`SAMPLE340-${role}@example.test`},${role},'active',${unit.id},'Route Sales') returning *`;
    await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${p.id},${unit.id},${role},'2020-01-01',${u.id},'SAMPLE340')`;
    const token = `sps_${crypto.randomUUID().replaceAll("-", "")}`;
    await h.db`insert into sessions(token_hash,user_id,app,expires_at) values(${new Bun.CryptoHasher("sha256").update(token).digest("hex")},${u.id},'web',${new Date(Date.now() + 3600000)})`;
    if (role === "sales") seller = { ...p, cookie: `sp_session=${token}` };
    else admin = { ...p, cookie: `sp_session=${token}` };
  }
  const [territory] =
    await h.db`insert into territories(organization_id,code,name,channel,status,effective_from,created_by) values('sunpride','SAMPLE340','SAMPLE territory','General Trade','active','2020-01-01',${admin.user_id}) returning id`;
  await h.db`insert into territory_ownerships(territory_id,org_unit_id,effective_from,actor_subject,reason) values(${territory.id},${unit.id},'2020-01-01',${admin.user_id},'SAMPLE340')`;
  await h.db`insert into territory_salespeople(territory_id,profile_id,kind,effective_from,actor_subject,reason) values(${territory.id},${seller.id},'primary','2020-01-01',${admin.user_id},'SAMPLE340')`;
  for (const i of [0, 1]) {
    const [o] =
      await h.db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,visit_frequency_per_month,visit_frequency_days,created_by) values('sunpride',${`SAMPLE340-${i}`},${`SAMPLE store ${i}`},'active',${unit.id},${i === 0 ? 2 : 1},${i === 0 ? 15 : 30},${admin.user_id}) returning *`;
    stores.push(o);
    await h.db`insert into outlet_assignments(outlet_id,territory_id,effective_from,actor_subject,reason) values(${o.id},${territory.id},'2020-01-01',${admin.user_id},'SAMPLE340')`;
  }
}, 30000);
afterAll(async () => {
  await h?.close();
});

test("office channel applicability uses the maintained list and filters complete routines as well as individual tasks", async () => {
  shared = await post(admin, "store-work/activity", {
    name: "SAMPLE shared task",
    active: true,
  });
  routeTask = await post(admin, "store-work/activity", {
    name: "SAMPLE route task",
    active: true,
    distributionChannels: ["Route Sales"],
  });
  tradeTask = await post(admin, "store-work/activity", {
    name: "SAMPLE trade task",
    active: true,
    distributionChannels: ["General Trade"],
  });
  routine = await post(admin, "store-work/routine", {
    name: "SAMPLE route routine",
    active: true,
    activityIds: [shared.id, routeTask.id],
  });
  await post(admin, "store-work/routine", {
    name: "SAMPLE incompatible routine",
    active: true,
    activityIds: [shared.id, tradeTask.id],
  });
  expect(
    (
      await request(admin, "store-work/activity", {
        name: "Invalid channels",
        active: true,
        distributionChannels: ["invented"],
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await request(admin, "store-work/activity", {
        name: "Duplicate channels",
        active: true,
        distributionChannels: ["Route Sales", "Route Sales"],
      })
    ).status,
  ).toBe(422);
  const all = (await request(seller, "store-work/catalog")).data;
  expect(all.activities).toHaveLength(3);
  expect(all.distributionChannels).toContain("Route Sales");
  const scoped = (
    await request(
      seller,
      "store-work/catalog?distributionChannel=Route%20Sales",
    )
  ).data;
  expect(
    scoped.activities.map((/** @type {any} */ a) => a.activityId).sort(),
  ).toEqual([shared.id, routeTask.id].sort());
  expect(scoped.routines.map((/** @type {any} */ r) => r.routineId)).toEqual([
    routine.id,
  ]);
  const noChannel = (
    await request(seller, "store-work/catalog?distributionChannel=")
  ).data;
  expect(
    noChannel.activities.map((/** @type {any} */ a) => a.activityId),
  ).toEqual([shared.id]);
});

test("plan creation fixes the selected channel, not the person's later channel", async () => {
  const base = { assigneeProfileId: seller.id, localMonth: month };
  const before = await state();
  expect((await attempt("create", base)).status).toBe(422);
  expect(
    (await attempt("create", { ...base, distributionChannel: "not assigned" }))
      .status,
  ).toBe(422);
  expect(await state()).toEqual(before);
  plan = await command("create", {
    ...base,
    distributionChannel: "Route Sales",
  });
  expect(plan.distributionChannel).toBe("Route Sales");
  await h.db`update profiles set channel_scope='General Trade' where id=${seller.id}`;
  expect((await detail()).plotting.distributionChannel).toBe("Route Sales");
});

test("all store cards require work on Save; invalid activity and routine channels roll back the complete request", async () => {
  const d = await detail();
  const slots = [
    stop(0, "2030-01-02", [shared.id]),
    stop(1, "2030-01-02", [], 2),
    stop(0, "2030-01-17", [routeTask.id]),
  ];
  const before = await state();
  for (const action of ["saveSlots", "saveDraft"]) {
    const r = await attempt(action, {
      planId: plan._id,
      outlets: d.outlets,
      slots,
    });
    expect(r.status).toBe(422);
    expect(r.data.error.message).toContain("every store card");
    expect(await state()).toEqual(before);
  }
  slots[1].storeWork.activityIds = [shared.id];
  for (const work of [
    { activityIds: [tradeTask.id] },
    {
      routineId: (
        await request(seller, "store-work/catalog")
      ).data.routines.find(
        (/** @type {any} */ r) => r.name === "SAMPLE incompatible routine",
      ).routineId,
    },
  ]) {
    const changed = slots.map((s, i) =>
      i === 1 ? { ...s, storeWork: work } : s,
    );
    expect(
      (
        await attempt("saveDraft", {
          planId: plan._id,
          outlets: d.outlets,
          slots: changed,
        })
      ).status,
    ).toBe(422);
    expect(await state()).toEqual(before);
  }
  slots[0].storeWork = /** @type {any} */ ({
    routineId: routine.id,
    activityIds: [],
  });
  await command("saveDraft", { planId: plan._id, outlets: d.outlets, slots });
  const reopened = await detail();
  expect(
    reopened.slots.map((/** @type {any} */ s) =>
      s.storeWork.activities.map((/** @type {any} */ a) => a.activityId),
    ),
  ).toEqual([[shared.id, routeTask.id], [shared.id], [routeTask.id]]);
  expect(reopened.slots[0].storeWork.routineName).toBe("SAMPLE route routine");
  const saved = await state();
  const cleared = reopened.slots.map(
    (/** @type {any} */ s, /** @type {number} */ i) =>
      i === 1 ? { ...s, storeWork: { activityIds: [], activities: [] } } : s,
  );
  expect(
    (await attempt("saveSlots", { planId: plan._id, slots: cleared })).status,
  ).toBe(422);
  expect(await state()).toEqual(saved);
});

test("legacy empty checklists cannot Submit or Approve; unchanged work cannot bypass a changed channel rule", async () => {
  let d = await detail();
  const target = d.slots[0];
  await h.db`update coverage_plan_slots set store_work=${{ activities: [] }} where id=${target._id}`;
  let before = await state();
  expect((await attempt("submit", { planId: plan._id })).status).toBe(422);
  expect(await state()).toEqual(before);
  await h.db`update coverage_plan_slots set store_work=${target.storeWork} where id=${target._id}`;
  await post(admin, "store-work/activity", {
    id: routeTask.id,
    name: "SAMPLE route task",
    active: true,
    distributionChannels: ["General Trade"],
  });
  before = await state();
  expect(
    (
      await attempt("saveDraft", {
        planId: plan._id,
        outlets: d.outlets,
        slots: d.slots,
      })
    ).status,
  ).toBe(422);
  expect((await attempt("submit", { planId: plan._id })).status).toBe(422);
  expect(await state()).toEqual(before);
  await post(admin, "store-work/activity", {
    id: routeTask.id,
    name: "SAMPLE route task",
    active: true,
    distributionChannels: ["Route Sales"],
  });
  await command("submit", { planId: plan._id });
  await h.db`update coverage_plan_slots set store_work=${{ activities: [] }} where id=${target._id}`;
  before = await state();
  expect(
    (
      await request(admin, "coverage/plans/approve", {
        planId: plan._id,
        idempotencyKey: crypto.randomUUID(),
      })
    ).status,
  ).toBe(422);
  expect(await state()).toEqual(before);
  await h.db`update coverage_plan_slots set store_work=${target.storeWork} where id=${target._id}`;
  await post(admin, "coverage/plans/approve", {
    planId: plan._id,
    idempotencyKey: crypto.randomUUID(),
  });
  d = await detail();
  expect(d.signatureValid).toBe(true);
  expect(d.slots[0].approvedSnapshot.storeWork.activities[1].name).toBe(
    "SAMPLE route task",
  );
  const revised = await command("createRevision", {
    planId: plan._id,
    effectiveFromDate: "2030-01-17",
    reason: "SAMPLE prospective revision",
  });
  expect(revised.distributionChannel).toBe("Route Sales");
});

test("channel backfill retains the original signed channel rather than a later person assignment", async () => {
  const [before] =
    await h.db`select signed_content,content_hash from coverage_plans where id=${plan._id}`;
  await h.db`update coverage_plans set distribution_channel=null where id=${plan._id}`;
  const migration = await Bun.file(
    new URL(
      "../../../packages/db/migrations/0865_coverage_store_activities.sql",
      import.meta.url,
    ),
  ).text();
  await h.db.unsafe(
    migration.slice(migration.indexOf("update coverage_plans")),
  );
  const [after] =
    await h.db`select distribution_channel,signed_content,content_hash from coverage_plans where id=${plan._id}`;
  expect(after.distribution_channel).toBe("Route Sales");
  expect(after.signed_content).toEqual(before.signed_content);
  expect(after.content_hash).toBe(before.content_hash);
});
