import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness, createUser } from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as reports } from "../src/domains/fieldreports/index.js";
import { visiblePeople, manilaDate } from "../src/domains/fieldsync/model.js";
import { actorFor } from "../src/core/context.js";
import { roster } from "../src/domains/fieldreports/common.js";
import { runDueJobs } from "../src/core/jobs.js";

/** @type {any[]} */ let [
  h,
  boss,
  a,
  b,
  child,
  supervisor,
  replacement,
  member,
  foreign,
  disabled,
] = [];
const password = "SP0306-fixture-only-password";
/** @param {string} path @param {any} [who] @param {any} [body] @param {string} [key] */
async function call(path, who = boss, body, key) {
  const res = await h.fetch(`/api/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      cookie: who.cookie,
      "content-type": "application/json",
      ...(key ? { "idempotency-key": key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json() };
}
/** @param {string} name @param {string} role @param {string} unit */
async function person(name, role, unit) {
  const email = `sp306-${crypto.randomUUID()}@example.com`;
  const userId = await createUser(h, email, password);
  const [p] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id,effective_from) values(${userId},${userId},${name},${email},${role},'active',${unit},now()-interval '1 day') returning *`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${p.id},${unit},${role},now()-interval '1 day','fixture','SP-0306')`;
  const r = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(r.status).toBe(200);
  return { ...p, userId, cookie: r.headers.get("set-cookie").split(";")[0] };
}
beforeAll(async () => {
  h = await startHarness({ installers: [org, reports] });
  const userId = await createUser(h, "boss@example.com", password);
  const r = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "boss@example.com", password }),
  });
  boss = { userId, cookie: r.headers.get("set-cookie").split(";")[0] };
  const me = await h.fetch("/api/me", { headers: { cookie: boss.cookie } });
  boss.profileId = (await me.json()).profile.id;
  const [root] = await h.db`select * from org_units where code='SUNPRIDE'`;
  await h.db`update org_units set effective_from=now()-interval '2 days' where id=${root.id}`;
  /** @param {string} code @param {string} parent @param {string} type */
  async function unit(code, parent, type) {
    const [u] =
      await h.db`insert into org_units(organization_id,code,name,type_code,parent_id,status,effective_from) values('sunpride',${code},${code},${type},${parent},'active',now()-interval '1 day') returning *`;
    await h.db`insert into org_unit_parent_edges(unit_id,parent_id,effective_from,actor_subject,reason) values(${u.id},${parent},now()-interval '1 day','fixture','SP-0306')`;
    return u;
  }
  a = await unit("SP306_A", root.id, "REGION");
  b = await unit("SP306_B", root.id, "REGION");
  child = await unit("SP306_CHILD", a.id, "AREA");
  supervisor = await person("SP306 Supervisor", "manager", a.id);
  replacement = await person("SP306 Replacement", "manager", child.id);
  member = await person("SP306 Member", "sales", a.id);
  foreign = await person("SP306 Foreign", "manager", b.id);
  disabled = await person("SP306 Disabled", "manager", a.id);
  await h.db`update profiles set status='disabled' where id=${disabled.id}`;
}, 30000);
afterAll(async () => {
  if (h) await h.close();
});

test("SP-0306 picker filters before paging: active branch subtree, search, and later pages", async () => {
  const all = [];
  let cursor = null;
  do {
    const r = await call(
      `org/teams/supervisor-options?orgUnitId=${a.id}&paginationOpts=${encodeURIComponent(JSON.stringify({ numItems: 1, cursor }))}`,
    );
    expect(r.status).toBe(200);
    all.push(...r.body.page.map((/** @type {any} */ p) => p._id));
    cursor = r.body.isDone ? null : r.body.continueCursor;
  } while (cursor);
  expect(new Set(all)).toEqual(
    new Set([supervisor.id, replacement.id, member.id]),
  );
  const q = await call(
    `org/teams/supervisor-options?orgUnitId=${a.id}&q=Replacement`,
  );
  expect(q.body.page.map((/** @type {any} */ p) => p._id)).toEqual([
    replacement.id,
  ]);
  expect(
    (await call(`org/teams/supervisor-options?orgUnitId=${a.id}`, member))
      .status,
  ).toBe(403);
});

test("SP-0306 optional supervisor, same-date corrections and team retirement retain dated history", async () => {
  const from = Date.now();
  const created = await call("org/teams/create", boss, {
    code: "SP306_OPTIONAL",
    name: "Optional supervisor",
    orgUnitId: a.id,
    effectiveFrom: from,
    reason: "Start without supervisor",
  });
  expect(created.status).toBe(200);
  const teamId = created.body;
  expect(
    (await call(`org/teams/detail?teamId=${teamId}`)).body.team
      .supervisorProfileId,
  ).toBeUndefined();
  expect(
    (
      await call("org/teams/edit", boss, {
        teamId,
        name: "Assigned supervisor",
        supervisorProfileId: supervisor.id,
        effectiveFrom: from,
        reason: "Same-date correction",
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await call("org/teams/edit", boss, {
        teamId,
        name: "Keep supervisor",
        effectiveFrom: from + 1,
        reason: "Name only",
      })
    ).status,
  ).toBe(200);
  const changed = await call(
    `org/teams/detail?teamId=${teamId}&asOf=${from + 1}`,
  );
  expect(changed.body.team.supervisorProfileId).toBe(supervisor.id);
  const changes = await call(`org/teams/change-history?teamId=${teamId}`);
  expect(changes.body).toHaveLength(3);
  expect(
    changes.body.find(
      (/** @type {any} */ v) => v.reason === "Start without supervisor",
    ),
  ).toMatchObject({ effectiveFrom: from, effectiveTo: from });
  const end = from + 1000;
  expect(
    (
      await call("org/teams/deactivate", boss, {
        teamId,
        effectiveTo: end,
        reason: "Close team",
      })
    ).status,
  ).toBe(200);
  const [open] =
    await h.db`select count(*)::int as n from team_versions where team_id=${teamId} and (effective_to is null or effective_to>${new Date(end)})`;
  expect(open.n).toBe(0);
});

test("SP-0306 create/edit/clear are audited and effective; both supervision readers change at the exact boundary", async () => {
  const from = Date.now() - 1000;
  const created = await call(
    "org/teams/create",
    boss,
    {
      code: "SP306_TEAM",
      name: "SP306 Screen team",
      orgUnitId: a.id,
      supervisorProfileId: supervisor.id,
      effectiveFrom: from,
      reason: "Form team",
    },
    "SP306-create",
  );
  expect(created.status).toBe(200);
  const teamId = created.body;
  expect(
    (
      await call("org/teams/addMember", boss, {
        teamId,
        profileId: member.id,
        effectiveFrom: from,
        reason: "Join",
      })
    ).status,
  ).toBe(200);
  const listing = await call("org/teams/list");
  expect(
    listing.body.page.find((/** @type {any} */ t) => t._id === teamId)
      .supervisorName,
  ).toBe(supervisor.name);
  const web = await call(
    `fieldreports/supervision/team/day?args=${encodeURIComponent(JSON.stringify({ serviceDate: manilaDate(Date.now()), directOnly: true }))}`,
    supervisor,
  );
  expect(web.status).toBe(200);
  expect(web.body.people.map((/** @type {any} */ p) => p.profileId)).toContain(
    member.id,
  );
  const at = Date.now() + 10000;
  const body = {
    teamId,
    name: "SP306 Renamed",
    supervisorProfileId: replacement.id,
    effectiveFrom: at,
    reason: "New supervisor",
  };
  expect((await call("org/teams/edit", boss, body, "SP306-edit")).status).toBe(
    200,
  );
  expect((await call("org/teams/edit", boss, body, "SP306-edit")).status).toBe(
    200,
  );
  const [stored] = await h.db`select * from teams where id=${teamId}`;
  expect(stored.supervisor_profile_id).toBe(supervisor.id);
  for (const [time, oldHas, newHas] of [
    [at - 1, true, false],
    [at, false, true],
  ]) {
    for (const [person, has] of [
      [supervisor, oldHas],
      [replacement, newHas],
    ]) {
      const c = {
        db: h.db,
        now: time,
        actor: await actorFor(h.db, person.userId),
      };
      expect(
        (await visiblePeople(c, true, "people.read")).some(
          (/** @type {any} */ p) => p.id === member.id,
        ),
      ).toBe(has);
      expect(
        (await roster(c, { directOnly: true })).some(
          (/** @type {any} */ p) => p.id === member.id,
        ),
      ).toBe(has);
    }
    const d = await call(`org/teams/detail?teamId=${teamId}&asOf=${time}`);
    expect(d.body.team.supervisorProfileId).toBe(
      newHas ? replacement.id : supervisor.id,
    );
  }
  const changes = await call(`org/teams/change-history?teamId=${teamId}`);
  expect(changes.body).toHaveLength(2);
  expect(changes.body[1]).toMatchObject({
    supervisorName: replacement.name,
    reason: "New supervisor",
    actorName: expect.any(String),
    effectiveFrom: at,
  });
  expect(
    (
      await h.db`select * from audit_logs where entity_id=${teamId} and action='org.teams.edit'`
    ).length,
  ).toBe(1);
  const clearAt = at + 1000;
  expect(
    (
      await call("org/teams/edit", boss, {
        ...body,
        supervisorProfileId: null,
        effectiveFrom: clearAt,
      })
    ).status,
  ).toBe(200);
  expect(
    (await call(`org/teams/detail?teamId=${teamId}&asOf=${clearAt}`)).body.team
      .supervisorProfileId,
  ).toBeUndefined();
  const c = {
    db: h.db,
    now: clearAt,
    actor: await actorFor(h.db, replacement.userId),
  };
  expect(
    (await visiblePeople(c, true, "people.read")).some(
      (/** @type {any} */ p) => p.id === member.id,
    ),
  ).toBe(false);
  // An invalid supervisor must roll back name/history/audit/receipts together.
  const before =
    await h.db`select * from team_versions where team_id=${teamId} order by id`;
  for (const id of [foreign.id, disabled.id])
    expect(
      (
        await call(
          "org/teams/edit",
          boss,
          { ...body, supervisorProfileId: id, effectiveFrom: clearAt + 1000 },
          "bad-" + id,
        )
      ).status,
    ).toBe(422);
  expect(
    await h.db`select * from team_versions where team_id=${teamId} order by id`,
  ).toEqual(before);
  // Materialization uses the same current resolver, not the scheduled future value.
  // Run the queued materializer early to prove it still resolves the current version.
  await h.db`update jobs set run_at=now() where kind='org.materialize'`;
  await runDueJobs(h.db, { limit: 20 });
  expect(
    (await h.db`select supervisor_profile_id from teams where id=${teamId}`)[0]
      .supervisor_profile_id,
  ).toBe(supervisor.id);
});
