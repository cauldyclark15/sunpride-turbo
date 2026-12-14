import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "./harness.js";
import { command, install } from "../src/domains/coverage/index.js";
import { read } from "../src/domains/coverage/reads.js";
import { requireApprovedMcp } from "../src/domains/coverage/plotting.js";
import { capabilitiesFor } from "../src/core/capabilities.js";
import { localDate } from "../src/domains/coverage/model.js";
import { tx } from "@sunpride/db/client";
import { digest } from "../src/domains/coverage/workflow.js";
/** @type {import('./harness.js').Harness} */ let h;
/** @type {any} */ let platform;
/** @type {any} */ let unit;
/** @type {any} */ let boss;
/** @type {any} */ let other;
/** @type {any} */ let seller;
/** @type {any} */ let territory;
/** @type {any} */ let plan;
const taskId = crypto.randomUUID();
const channelId = crypto.randomUUID();
/** @type {any} */ let approved;
/** @type {any[]} */ let stores = [];
const now = Date.parse("2026-12-09T12:00:00+08:00");
const month = "2030-01";
/** @param {string} name @param {string} role @param {string|null} [supervisor] */
async function person(name, role, supervisor = null) {
  const [u] =
    await h.db`insert into users(email,password_hash) values(${name + "@example.test"},'fixture-unused') returning id`;
  const [p] =
    await h.db`insert into profiles(user_id,name,email,role,status,org_unit_id,channel_scope) values(${u.id},${name},${name + "@example.test"},${role},'active',${unit.id},'SAMPLE Distribution Channel') returning *`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,supervisor_id,effective_from,actor_subject,reason) values(${p.id},${unit.id},${role},${supervisor},'2020-01-01','sample','SAMPLE')`;
  return p;
}
/** @param {any} p @param {number} [clock] */
const ctx = (p, clock = now) => ({
  db: h.db,
  now: clock,
  actor: {
    profileId: p.id,
    userId: p.user_id,
    subject: p.user_id,
    role: p.role,
    orgUnitId: unit.id,
    capabilities: new Set(capabilitiesFor(p.role)),
  },
  publish: async () => {},
});
/** @param {any} p @param {string} path @param {any} b @param {number} [clock] */
const run = (p, path, b, clock = now) =>
  command(ctx(p, clock), platform, path, {
    distributionChannelId: channelId,
    ...b,
    idempotencyKey: b.idempotencyKey ?? crypto.randomUUID(),
  });
/** @param {number} index @param {string} date @param {number} [sequence] */
const slot = (index, date, sequence = 1) => ({
  slotKey: `visit:${stores[index].id}:${date}`,
  storeWork: { activityIds: [taskId] },
  serviceDate: date,
  kind: "outlet_visit",
  outletId: stores[index].id,
  sequence,
  expectedDurationMinutes: 30,
  requiredObjectives: [],
  intents: [],
});
const valid = () => [
  slot(0, "2030-01-02", 1),
  slot(1, "2030-01-02", 2),
  slot(1, "2030-01-17"),
  slot(2, "2030-01-03"),
  slot(2, "2030-01-10"),
  slot(2, "2030-01-17", 2),
  slot(2, "2030-01-24"),
];
beforeAll(async () => {
  h = await startHarness({
    installers: [
      (/** @type {any} */ r, /** @type {any} */ p) => {
        platform = p;
        install(r, p);
      },
    ],
  });
  await h.db`insert into customer_reference_values(id,list,sales_org_code,code,name,sort_order,source) values(${channelId},'distribution_channel','SAMPLE','SP340','SAMPLE plotting channel',0,'SP-0340 fixture')`;
  await h.db`insert into store_activity_definitions(id,name,active,distribution_channel_ids,updated_by) values(${taskId},'SAMPLE plotting task',true,${h.db.array([channelId], "UUID")},'fixture')`;
  h.setHooks({
    loadProfile: async (db, userId) => {
      const [p] = await db`select * from profiles where user_id=${userId}`;
      return p
        ? {
            id: p.id,
            userId: p.user_id,
            name: p.name,
            role: p.role,
            orgUnitId: p.org_unit_id,
            status: p.status,
          }
        : null;
    },
  });
  [unit] =
    await h.db`insert into org_units(organization_id,code,name,type_code,status,effective_from) values('sunpride','SAMPLE-SP321','SAMPLE Branch','region','active','2020-01-01') returning *`;
  boss = await person("SAMPLE CDM", "manager");
  other = await person("SAMPLE unrelated CDM", "manager");
  seller = await person("SAMPLE salesman", "sales", boss.id);
  [territory] =
    await h.db`insert into territories(organization_id,code,name,status,effective_from,created_by) values('sunpride','SAMPLE-SP321','SAMPLE Territory','active','2020-01-01','sample') returning *`;
  await h.db`insert into territory_ownerships(territory_id,org_unit_id,effective_from,actor_subject,reason) values(${territory.id},${unit.id},'2020-01-01','sample','SAMPLE')`;
  await h.db`insert into territory_salespeople(territory_id,profile_id,kind,effective_from,actor_subject,reason) values(${territory.id},${seller.id},'primary','2020-01-01','sample','SAMPLE')`;
  for (const [i, n, days] of [
    [0, 1, 30],
    [1, 2, 15],
    [2, 4, 7],
  ]) {
    const [o] =
      await h.db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,visit_frequency_per_month,visit_frequency_days,created_by) values('sunpride',${"SAMPLE-" + i},${"SAMPLE Store " + i},'active',${unit.id},${n},${days},'sample') returning *`;
    stores.push(o);
    await h.db`insert into outlet_assignments(outlet_id,territory_id,effective_from,actor_subject,reason) values(${o.id},${territory.id},'2020-01-01','sample','SAMPLE')`;
  }
  plan = await run(seller, "plans/create", {
    assigneeProfileId: seller.id,
    localMonth: month,
  });
}, 30000);
afterAll(async () => {
  await h?.close();
});
test("automatic header and complete store roster come from the assignee, not a caller-selected territory", async () => {
  const header = await read(ctx(boss), "plotting/context", {
    assigneeProfileId: seller.id,
    localMonth: month,
  });
  expect(header.distributionChannel).toBe("SAMPLE Distribution Channel");
  expect(header.territories.map((/** @type {any} */ t) => t.id)).toEqual([
    territory.id,
  ]);
  expect(header.dateFrom).toBe("2030-01-01");
  expect(header.dateTo).toBe("2030-01-31");
  expect(header.outlets.map((/** @type {any} */ o) => o.required)).toEqual([
    1, 2, 4,
  ]);
  const d = await read(ctx(seller), "plans/detail", { planId: plan._id });
  expect(d.outlets).toHaveLength(3);
  const people = await read(ctx(boss), "people", {});
  expect(people.page.some((/** @type {any} */ p) => p._id === seller.id)).toBe(
    true,
  );
  expect(people.page.some((/** @type {any} */ p) => p._id === other.id)).toBe(
    false,
  );
});
test("another CDM in the SAME branch cannot create, inspect or approve this salesman plan; sales cannot change assignee", async () => {
  for (const path of ["plans/create"])
    await expect(
      run(other, path, { assigneeProfileId: seller.id, localMonth: month }),
    ).rejects.toMatchObject({ status: 403 });
  await expect(
    read(ctx(other), "plans/detail", { planId: plan._id }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    run(other, "plans/approve", { planId: plan._id }),
  ).rejects.toMatchObject({ status: 403 });
  await expect(
    run(seller, "plans/create", {
      assigneeProfileId: boss.id,
      localMonth: month,
    }),
  ).rejects.toMatchObject({ status: 403 });
});
test("manual saves refuse excess, adjacent biweekly visits, duplicate day/sequence and unassigned stores atomically", async () => {
  const before =
    await h.db`select * from coverage_plan_slots where plan_id=${plan._id}`;
  const bad = [
    [...valid(), slot(0, "2030-01-31")],
    valid().map((/** @type {any} */ s) =>
      s.serviceDate === "2030-01-17" && s.outletId === stores[1].id
        ? { ...s, serviceDate: "2030-01-09" }
        : s,
    ),
    valid().map((/** @type {any} */ s) =>
      s.outletId === stores[1].id ? { ...s, sequence: 1 } : s,
    ),
    [...valid(), { ...slot(0, "2030-01-30"), outletId: crypto.randomUUID() }],
  ];
  for (const slots of bad)
    await expect(
      run(seller, "plans/saveSlots", { planId: plan._id, slots }),
    ).rejects.toBeTruthy();
  expect(
    await h.db`select * from coverage_plan_slots where plan_id=${plan._id}`,
  ).toEqual(before);
});
test("all stores and configured frequency are mandatory on complete Save and Submit; an editable monthly override cannot lower the requirement", async () => {
  const detail = await read(ctx(seller), "plans/detail", { planId: plan._id });
  await expect(
    run(seller, "plans/saveDraft", {
      planId: plan._id,
      outlets: detail.outlets,
      slots: valid().slice(0, 1),
    }),
  ).rejects.toThrow("required visits");
  await run(seller, "plans/saveSlots", {
    planId: plan._id,
    slots: valid().slice(0, 1),
  });
  await expect(
    run(seller, "plans/submit", { planId: plan._id }),
  ).rejects.toThrow("required visits");
  await h.db`update outlets set visit_frequency_per_month=null,visit_frequency_days=null where id=${stores[0].id}`;
  await expect(
    run(seller, "plans/submit", { planId: plan._id }),
  ).rejects.toThrow("required visit frequency");
  await h.db`update outlets set visit_frequency_per_month=1,visit_frequency_days=30 where id=${stores[0].id}`;
});
test("completed plotting submits to the CDM, persists order, signs unique day routes and permits only the covered commercial month", async () => {
  const detail = await read(ctx(seller), "plans/detail", { planId: plan._id });
  await run(seller, "plans/saveDraft", {
    planId: plan._id,
    outlets: detail.outlets,
    slots: valid(),
    submit: true,
  });
  const queue = await read(ctx(boss), "summary", { month });
  expect(
    queue.rows.find((/** @type {any} */ r) => r.profileId === seller.id)
      .awaitsMyApproval,
  ).toBe(true);
  approved = await run(boss, "plans/approve", { planId: plan._id });
  expect(approved.status).toBe("approved");
  const [persisted] =
    await h.db`select signed_content,content_hash from coverage_plans where id=${plan._id}`;
  expect(digest(persisted.signed_content)).toBe(persisted.content_hash);
  expect(
    persisted.signed_content.plotting.outlets.map((/** @type {any} */ o) => [
      o.required,
      o.intervalDays,
    ]),
  ).toEqual([
    [1, 30],
    [2, 15],
    [4, 7],
  ]);
  const routes =
    await h.db`select * from coverage_daily_routes where plan_id=${plan._id}`;
  expect(routes).toHaveLength(5);
  expect(new Set(routes.map((/** @type {any} */ r) => r.code)).size).toBe(5);
  const d = await read(ctx(seller), "plans/detail", { planId: plan._id });
  expect(
    d.slots
      .filter((/** @type {any} */ s) => s.serviceDate === "2030-01-02")
      .map((/** @type {any} */ s) => s.sequence),
  ).toEqual([1, 2]);
  await expect(
    tx(h.db, (db) => requireApprovedMcp(db, seller.id, "2030-01-20")),
  ).resolves.toBe(plan._id);
  await expect(
    tx(h.db, (db) => requireApprovedMcp(db, seller.id, "2030-02-01")),
  ).rejects.toThrow("approved MCP");
});
test("submission and approval at the exact month boundary fail without state, receipt or audit writes", async () => {
  const p = await run(seller, "plans/create", {
    assigneeProfileId: seller.id,
    localMonth: "2030-02",
  });
  const slots = valid().map((/** @type {any} */ s) => ({
    ...s,
    slotKey: s.slotKey.replaceAll("2030-01", "2030-02"),
    serviceDate: s.serviceDate.replace("2030-01", "2030-02"),
  }));
  await run(seller, "plans/saveSlots", { planId: p._id, slots });
  const boundary = localDate("2030-02-01");
  await expect(
    run(seller, "plans/submit", { planId: p._id }, boundary),
  ).rejects.toThrow("before the covered month");
  await run(seller, "plans/submit", { planId: p._id });
  const before =
    await h.db`select * from coverage_audit_events where plan_id=${p._id} order by id`;
  await expect(
    run(boss, "plans/approve", { planId: p._id }, boundary),
  ).rejects.toThrow("before the covered month");
  expect(
    await h.db`select * from coverage_audit_events where plan_id=${p._id} order by id`,
  ).toEqual(before);
  expect(
    (await h.db`select status from coverage_plans where id=${p._id}`)[0].status,
  ).toBe("submitted");
});
test("real authenticated HTTP creates an on-behalf plan, returns its automatic roster and refuses an incomplete submission", async () => {
  const token = "sps_" + crypto.randomUUID().replaceAll("-", "");
  await h.db`insert into sessions(token_hash,user_id,app,expires_at) values(${new Bun.CryptoHasher("sha256").update(token).digest("hex")},${boss.user_id},'web',now()+interval '1 hour')`;
  const headers = {
    cookie: `sp_session=${token}`,
    "content-type": "application/json",
  };
  const response = await h.fetch("/api/v1/coverage/plans/create", {
    method: "POST",
    headers,
    body: JSON.stringify({
      assigneeProfileId: seller.id,
      localMonth: "2030-03",
      idempotencyKey: crypto.randomUUID(),
    }),
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  const d = await h.fetch("/api/v1/coverage/plans/detail?planId=" + body._id, {
    headers,
  });
  expect(d.status).toBe(200);
  expect((await d.json()).plotting.outlets).toHaveLength(3);
  const submitted = await h.fetch("/api/v1/coverage/plans/submit", {
    method: "POST",
    headers,
    body: JSON.stringify({
      planId: body._id,
      idempotencyKey: crypto.randomUUID(),
    }),
  });
  expect(submitted.status).toBe(422);
});
