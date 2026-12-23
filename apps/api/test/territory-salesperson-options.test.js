import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness, createUser } from "./harness.js";
import { install } from "../src/domains/org/index.js";

/** @type {import('./harness.js').Harness} */
let h;
let bossCookie = "";
let siblingAdminCookie = "";
let readerCookie = "";
let root = "";
let owner = "";
let child = "";
let sibling = "";
let territory = "";
const ids = {
  outsider: "00000000-0000-4000-8000-000000000001",
  child: "00000000-0000-4000-8000-000000000002",
  owner: "00000000-0000-4000-8000-000000000003",
  disabled: "00000000-0000-4000-8000-000000000004",
  unassigned: "00000000-0000-4000-8000-000000000005",
  moved: "00000000-0000-4000-8000-000000000006",
  ended: "00000000-0000-4000-8000-000000000007",
  movedIn: "00000000-0000-4000-8000-000000000008",
};
const password = "territory-picker-test-only";

/** @param {string} path @param {string} [cookie] @param {any} [body] */
async function call(path, cookie = bossCookie, body) {
  const res = await h.fetch(`/api/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: { cookie, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: /** @type {any} */ (await res.json()) };
}
/** @param {string} email */
async function signIn(email) {
  const res = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status).toBe(200);
  return res.headers.get("set-cookie")?.split(";")[0] ?? "";
}
/** @param {string} code @param {string} parent */
async function unit(code, parent) {
  const [row] =
    await h.db`insert into org_units(organization_id,code,name,type_code,parent_id,status,effective_from)
    values('sunpride',${code},${code},'REGION',${parent},'active',now()-interval '1 day') returning id`;
  await h.db`insert into org_unit_parent_edges(unit_id,parent_id,effective_from,actor_subject,reason)
    values(${row.id},${parent},now()-interval '1 day','system:test','fixture')`;
  return /** @type {string} */ (row.id);
}
/** @param {string} id @param {string} name @param {string|null} projected @param {string|null} [effective] @param {string} [status] */
async function person(
  id,
  name,
  projected,
  effective = projected,
  status = "active",
) {
  await h.db`insert into profiles(id,name,email,role,status,org_unit_id,effective_from)
    values(${id},${name},${`${id}@example.test`},'sales',${status},${projected},now()-interval '1 day')`;
  if (effective)
    await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason)
      values(${id},${effective},'sales',now()-interval '1 day','system:test','fixture')`;
}
/** @param {string} email @param {string} role @param {string} unitId */
async function staff(email, role, unitId) {
  const userId = await createUser(h, email, password);
  await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id,effective_from)
    values(${userId},${userId},${email},${email},${role},'active',${unitId},now()-interval '1 day')`;
  return signIn(email);
}
/** @param {string} id @param {Record<string,unknown>} [params] */
function options(id = territory, params = {}) {
  return `people/list?${new URLSearchParams({ territoryId: id, ...params }).toString()}`;
}

beforeAll(async () => {
  h = await startHarness({ installers: [install], port: 5022 });
  await createUser(h, "boss@example.com", password);
  bossCookie = await signIn("boss@example.com");
  const me = await h.fetch("/api/me", { headers: { cookie: bossCookie } });
  const body = /** @type {any} */ (await me.json());
  expect(me.status).toBe(200);
  root = body.profile.orgUnitId;
  await h.db`update org_units set effective_from=now()-interval '2 days' where id=${root}`;
  owner = await unit("PICKER_OWNER", root);
  child = await unit("PICKER_CHILD", owner);
  sibling = await unit("PICKER_SIBLING", root);
  const [row] =
    await h.db`insert into territories(organization_id,code,name,status,effective_from,created_by)
    values('sunpride','PICKER','Picker territory','active',now()-interval '1 day','system:test') returning id`;
  territory = row.id;
  await h.db`insert into territory_ownerships(territory_id,org_unit_id,effective_from,actor_subject,reason)
    values(${territory},${owner},now()-interval '1 day','system:test','fixture')`;
  await person(ids.outsider, "Sibling salesperson", sibling);
  await person(ids.child, "Child salesperson", child);
  await person(ids.owner, "Owner salesperson", owner);
  await person(ids.disabled, "Disabled salesperson", owner, owner, "disabled");
  await person(ids.unassigned, "Unassigned salesperson", null);
  await person(ids.moved, "Moved out salesperson", owner, sibling);
  await person(ids.ended, "Ended salesperson", owner);
  await h.db`update employee_assignments set effective_to=now()-interval '1 hour' where profile_id=${ids.ended}`;
  await person(ids.movedIn, "Moved in salesperson", sibling, owner);
  siblingAdminCookie = await staff(
    "sibling-admin@example.test",
    "admin",
    sibling,
  );
  readerCookie = await staff("reader@example.test", "manager", root);
}, 30000);

afterAll(async () => {
  await h?.close();
});

test("filters the owning unit and descendants before paging and searching", async () => {
  const first = await call(options(territory, { limit: 1 }));
  expect(first.status).toBe(200);
  expect(first.body.page.map((/** @type {any} */ p) => p._id)).toEqual([
    ids.child,
  ]);
  expect(first.body.isDone).toBe(false);
  const next = await call(
    options(territory, { limit: 1, cursor: first.body.continueCursor }),
  );
  expect(next.body.page.map((/** @type {any} */ p) => p._id)).toEqual([
    ids.owner,
  ]);
  const result = await call(
    options(territory, { q: "salesperson", limit: 50 }),
  );
  expect(result.body.page.map((/** @type {any} */ p) => p._id)).toEqual([
    ids.child,
    ids.owner,
    ids.movedIn,
  ]);
  expect((await call(options(territory, { q: "Sibling" }))).body.page).toEqual(
    [],
  );
  const general = await call("people/list?q=Sibling");
  expect(general.body.page.map((/** @type {any} */ p) => p._id)).toContain(
    ids.outsider,
  );
});

test("a territory without an owner does not offer unrelated people", async () => {
  const [row] =
    await h.db`insert into territories(organization_id,code,name,status,effective_from,created_by)
    values('sunpride','NO_OWNER','No owner','active',now()-interval '1 day','system:test') returning id`;
  const result = await call(options(row.id));
  expect(result.status).toBe(200);
  expect(result.body.page).toEqual([]);
});

test("creation filters by the chosen owning unit and does not fall back to everyone", async () => {
  const result = await call(
    `people/list?territorySalesperson=true&orgUnitId=${owner}&q=salesperson`,
  );
  expect(result.status).toBe(200);
  expect(result.body.page.map((/** @type {any} */ p) => p._id)).toEqual([
    ids.child,
    ids.owner,
    ids.movedIn,
  ]);
  expect(
    (await call("people/list?territorySalesperson=true")).body.page,
  ).toEqual([]);
});

test("the chosen date resolves employee assignments, territory ownership and hierarchy", async () => {
  const at = Date.now() + 86400000;
  await h.db`update employee_assignments set effective_to=${new Date(at)} where profile_id=${ids.owner}`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason)
    values(${ids.owner},${sibling},'sales',${new Date(at)},'system:test','fixture')`;
  await h.db`update org_unit_parent_edges set effective_to=${new Date(at)} where unit_id=${child}`;
  await h.db`insert into org_unit_parent_edges(unit_id,parent_id,effective_from,actor_subject,reason)
    values(${child},${sibling},${new Date(at)},'system:test','fixture')`;
  const before = await call(
    options(territory, { asOf: at - 1, q: "salesperson" }),
  );
  expect(before.body.page.map((/** @type {any} */ p) => p._id)).toEqual([
    ids.child,
    ids.owner,
    ids.movedIn,
  ]);
  const after = await call(options(territory, { asOf: at, q: "salesperson" }));
  expect(after.body.page.map((/** @type {any} */ p) => p._id)).toEqual([
    ids.movedIn,
  ]);
  const creation = await call(
    `people/list?territorySalesperson=true&orgUnitId=${owner}&asOf=${at}&q=salesperson`,
  );
  expect(creation.body.page).toEqual(after.body.page);
  await h.db`update territory_ownerships set effective_to=${new Date(at)} where territory_id=${territory}`;
  await h.db`insert into territory_ownerships(territory_id,org_unit_id,effective_from,actor_subject,reason)
    values(${territory},${sibling},${new Date(at)},'system:test','fixture')`;
  const transferred = await call(
    options(territory, { asOf: at, q: "salesperson" }),
  );
  expect(transferred.body.page.map((/** @type {any} */ p) => p._id)).toEqual([
    ids.outsider,
    ids.child,
    ids.owner,
    ids.moved,
  ]);
  expect(
    transferred.body.page.find((/** @type {any} */ p) => p._id === ids.owner)
      .orgUnitId,
  ).toBe(sibling);
});

test("the picker keeps its permission and input checks", async () => {
  expect((await call(options(), siblingAdminCookie)).status).toBe(200);
  expect((await call(options(), readerCookie)).status).toBe(403);
  expect((await call(options(), "")).status).toBe(401);
  expect((await call(options("not-a-uuid"))).status).toBe(400);
  expect((await call(options(territory, { asOf: "invalid" }))).status).toBe(
    422,
  );
});

test("a person offered from the owning unit saves and appears as primary", async () => {
  const effectiveFrom = Date.now() + 60000;
  const choices = await call(
    options(territory, { asOf: effectiveFrom, q: "Moved in" }),
  );
  expect(choices.body.page.map((/** @type {any} */ p) => p._id)).toEqual([
    ids.movedIn,
  ]);
  const saved = await call("territories/assignSalesperson", bossCookie, {
    territoryId: territory,
    kind: "primary",
    effectiveFrom,
    reason: "Realignment of Agents",
    profileId: choices.body.page[0]._id,
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const stored = await call(
    `territories/salespeople-at?territoryId=${territory}&asOf=${effectiveFrom}`,
  );
  expect(stored.status).toBe(200);
  expect(stored.body).toHaveLength(1);
  expect(stored.body[0]).toMatchObject({
    profileId: ids.movedIn,
    personName: "Moved in salesperson",
    kind: "primary",
  });
});
