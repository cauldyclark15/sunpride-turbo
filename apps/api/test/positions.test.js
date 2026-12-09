import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "./harness.js";
import { install } from "../src/domains/org/index.js";

/** @type {import("./harness.js").Harness} */ let h;
/** @type {string} */ let root;
/** @type {string} */ let branch;
/** @type {string} */ let oldPosition;
/** @type {any} */ let target;
/** @type {Record<string, any>} */ const actors = {};
const password = "sample-position-proof-only";
const junior = {
  code: "JR_SALESMAN",
  label: "Junior Salesman",
  category: "field",
};
/** @param {string} path @param {string} role @param {any} [body] @param {string} [key] */
async function call(path, role, body, key) {
  const res = await h.fetch(`/api/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      cookie: actors[role]?.cookie ?? "",
      "content-type": "application/json",
      ...(key ? { "idempotency-key": key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: /** @type {any} */ (await res.json()) };
}
/** @param {string} role @param {string} unit */
async function person(role, unit) {
  const email = `${role}@positions.example.com`;
  const [u] =
    await h.db`insert into users(email,password_hash) values(${email},${await Bun.password.hash(password)}) returning id`;
  const [p] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id,position_id,effective_from) values(${u.id},${u.id},${role},${email},${role},'active',${unit},${oldPosition},now()-interval '1 day') returning *`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,position_id,effective_from,actor_subject,reason) values(${p.id},${unit},${role},${oldPosition},now()-interval '1 day','system:test','fixture')`;
  const res = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status).toBe(200);
  actors[role] = { cookie: res.headers.get("set-cookie")?.split(";")[0], ...p };
  return p;
}
async function preserved() {
  return {
    people:
      await h.db`select id,user_id,email,role,org_unit_id,position_id,supervisor_subject,app_mode,scope_epoch from profiles order by id`,
    assignments: await h.db`select * from employee_assignments order by id`,
    routes: await h.db`select * from route_salespeople order by id`,
    territories: await h.db`select * from territory_salespeople order by id`,
    users: await h.db`select id,email,password_hash from users order by id`,
    standards: await h.db`select * from position_standards order by id`,
  };
}
beforeAll(async () => {
  h = await startHarness({ installers: [install] });
  await h.db`insert into users(email,password_hash) values('boss@example.com',${await Bun.password.hash(password)})`;
  const res = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "boss@example.com", password }),
  });
  expect(res.status).toBe(200);
  actors.super_admin = { cookie: res.headers.get("set-cookie")?.split(";")[0] };
  const me = await h.fetch("/api/me", {
    headers: { cookie: actors.super_admin.cookie },
  });
  root = /** @type {any} */ (await me.json()).profile.orgUnitId;
  await h.db`update org_units set effective_from=now()-interval '2 days' where id=${root}`;
  const [b] =
    await h.db`insert into org_units(organization_id,code,name,type_code,parent_id,status,effective_from) values('sunpride','PROOF','Sample branch','REGION',${root},'active',now()-interval '1 day') returning id`;
  branch = b.id;
  await h.db`insert into org_unit_parent_edges(unit_id,parent_id,effective_from,actor_subject,reason) values(${branch},${root},now()-interval '1 day','system:test','fixture')`;
  const [position] =
    await h.db`insert into positions(organization_id,code,label,category,active) values('sunpride','SENIOR','Senior Routesalesman','field',true) returning id`;
  oldPosition = position.id;
  for (const role of [
    "admin",
    "operations",
    "manager",
    "approver",
    "sales",
    "analyst",
    "viewer",
  ])
    await person(role, branch);
  target = actors.sales;
  const [route] =
    await h.db`insert into routes(organization_id,code,name,status,effective_from,created_by) values('sunpride','SAMPLE','Sample route','active',now()-interval '1 day','system:test') returning id`;
  await h.db`insert into route_salespeople(route_id,profile_id,is_primary,effective_from,actor_subject,reason) values(${route.id},${target.id},true,now()-interval '1 day','system:test','fixture')`;
}, 120000);
afterAll(async () => {
  if (h) await h.close();
});

test("super admin and branch office admin create selectable job titles without changing accounts or assignments", async () => {
  const before = await preserved();
  const created = await call(
    "catalog/createPosition",
    "admin",
    { ...junior, code: " jr_salesman ", label: "  Junior   Salesman  " },
    "junior-add",
  );
  expect(created.status).toBe(200);
  expect(typeof created.body).toBe("string");
  expect((await call("catalog/positions", "admin")).body).toContainEqual(
    expect.objectContaining({ _id: created.body, ...junior, active: true }),
  );
  expect(await preserved()).toEqual(before);
  const [audit] =
    await h.db`select subject,entity_id from audit_logs where action='catalog.createPosition' and entity_id=${created.body}`;
  expect(audit).toMatchObject({
    subject: actors.admin.auth_subject,
    entity_id: created.body,
  });
  const second = await call("catalog/createPosition", "super_admin", {
    code: "OFFICE_COORD",
    label: "Office coordinator",
    category: "support",
  });
  expect(second.status).toBe(200);
  expect(
    (
      await call(
        "catalog/createPosition",
        "admin",
        { ...junior, code: " jr_salesman ", label: "  Junior   Salesman  " },
        "junior-add",
      )
    ).body,
  ).toBe(created.body);
  expect(
    (
      await call(
        "catalog/createPosition",
        "admin",
        { ...junior, code: "OTHER" },
        "junior-add",
      )
    ).status,
  ).toBe(409);
});

test("operations, manager, approver, sales, analyst, viewer and signed-out callers cannot create positions", async () => {
  const [before] = await h.db`select count(*)::int n from positions`;
  for (const role of [
    "operations",
    "manager",
    "approver",
    "sales",
    "analyst",
    "viewer",
    "anonymous",
  ])
    expect(
      (
        await call("catalog/createPosition", role, {
          code: `DENIED_${role}`,
          label: `Denied ${role}`,
          category: "field",
        })
      ).status,
    ).toBe(role === "anonymous" ? 401 : 403);
  const [after] = await h.db`select count(*)::int n from positions`;
  expect(after).toEqual(before);
});

test("blank/invalid inputs and duplicate codes or names (including case and repeated whitespace) make no writes", async () => {
  const before = await h.db`select * from positions order by id`;
  for (const patch of [
    { code: "" },
    { code: "   " },
    { label: "" },
    { label: " \t\n " },
    { category: "" },
    { category: "sales" },
    { code: "bad code" },
    { code: "A".repeat(41) },
    { label: "A".repeat(201) },
    { label: null },
  ])
    expect(
      (
        await call("catalog/createPosition", "admin", {
          code: "NEW",
          label: "New title",
          category: "field",
          ...patch,
        })
      ).status,
    ).toBe(422);
  for (const input of [
    { ...junior, code: "jr_salesman", label: "Different title" },
    { ...junior, code: "UNIQUE", label: "  junior \t salesman " },
    { ...junior, code: "UNIQUE", label: "senior   ROUTESALESMAN" },
  ])
    expect((await call("catalog/createPosition", "admin", input)).status).toBe(
      409,
    );
  expect(await h.db`select * from positions order by id`).toEqual(before);
});

test("concurrent duplicate names create only one position", async () => {
  const results = await Promise.all([
    call("catalog/createPosition", "admin", {
      code: "RACE_A",
      label: "Sample new position",
      category: "specialist",
    }),
    call("catalog/createPosition", "super_admin", {
      code: "RACE_B",
      label: "sample NEW position",
      category: "specialist",
    }),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
});

test("People saves and reopens the created position through assignment history, preserving role/account/route and the other people", async () => {
  const before = await preserved();
  const positions = await call("catalog/positions", "admin");
  const positionId = positions.body.find(
    (/** @type {any} */ p) => p.code === junior.code,
  )._id;
  const saved = await call("people/assign", "admin", {
    profileId: target.id,
    employeeCode: "POSITIONS-TARGET",
    role: "sales",
    orgUnitId: branch,
    positionId,
    reason: "Set job title",
  });
  expect(saved.status).toBe(200);
  const read = await call(
    `people/list?q=${encodeURIComponent(target.email)}`,
    "admin",
  );
  expect(read.status).toBe(200);
  expect(read.body.page).toContainEqual(
    expect.objectContaining({
      _id: target.id,
      positionId,
      role: "sales",
      orgUnitId: branch,
      userId: target.user_id,
    }),
  );
  const history = await call(`people/history?profileId=${target.id}`, "admin");
  expect(history.body).toContainEqual(
    expect.objectContaining({ positionId, role: "sales", orgUnitId: branch }),
  );
  expect(history.body).toContainEqual(
    expect.objectContaining({
      positionId: oldPosition,
      role: "sales",
      orgUnitId: branch,
      effectiveTo: expect.any(Number),
    }),
  );
  const after = await preserved();
  expect(after.users).toEqual(before.users);
  expect(after.routes).toEqual(before.routes);
  expect(after.territories).toEqual(before.territories);
  expect(after.standards).toEqual(before.standards);
  expect(
    after.people.filter((/** @type {any} */ p) => p.id !== target.id),
  ).toEqual(before.people.filter((/** @type {any} */ p) => p.id !== target.id));
  expect(
    after.people.find((/** @type {any} */ p) => p.id === target.id),
  ).toMatchObject({
    user_id: target.user_id,
    role: "sales",
    org_unit_id: branch,
    position_id: positionId,
    supervisor_subject: target.supervisor_subject,
    app_mode: target.app_mode,
  });
});

test("the 100-position bound cannot be exceeded by an office add", async () => {
  await h.db`insert into positions(organization_id,code,label,category,active) select 'sunpride','LIMIT_'||n,'Sample limit '||n,'support',true from generate_series(1,100-(select count(*)::int from positions where organization_id='sunpride' and active)) n`;
  expect(
    (
      await call("catalog/createPosition", "admin", {
        code: "OVERFLOW",
        label: "Overflow",
        category: "support",
      })
    ).status,
  ).toBe(422);
  expect((await call("catalog/positions", "admin")).body).toHaveLength(100);
});
