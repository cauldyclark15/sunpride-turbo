import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness, deviceKey, registerDevice } from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as masters } from "../src/domains/masters/index.js";
import { seedDemo } from "../../../packages/db/seed/index.js";
import { rowId } from "../../../packages/db/seed/store.js";

/** @type {import('./harness.js').Harness} */ let h;
/** @type {Record<string, string>} */ const cookies = {};
const unit = rowId("org_units", "territory-0");
const foreignUnit = rowId("org_units", "territory-1");
const profile = rowId("profiles", "agent");

/** @param {string} role @param {string} path @param {any} [body] */
async function request(role, path, body) {
  const response = await h.fetch(path, {
    method: body ? "POST" : "GET",
    headers: { cookie: cookies[role], "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json() };
}

beforeAll(async () => {
  h = await startHarness({ installers: [org, masters] });
  await seedDemo(h.db, { days: 1 });
  const password = (
    await Bun.file(`${process.env.HOME}/.sunpride-keys/v2-test-password`).text()
  ).trim();
  for (const role of ["admin", "supervisor", "approver", "agent", "viewer"]) {
    const response = await h.fetch("/api/auth/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: `${role}@sunpride.test`, password }),
    });
    expect(response.status).toBe(200);
    cookies[role] = response.headers.get("set-cookie")?.split(";")[0] ?? "";
  }
}, 240000);
afterAll(async () => {
  await h?.close();
});

test("SP-0302 draft totals match all scoped pages, deduplicate saved customers and exclude closed drafts", async () => {
  const path = "/api/v1/customers/drafts";
  expect(await request("supervisor", `${path}?countOnly=true`)).toEqual({
    status: 200,
    body: { total: 0 },
  });
  expect((await request("supervisor", path)).body).toEqual({
    rows: [],
    hasMore: false,
    total: 0,
  });

  // Synthetic reader fixtures: three saved drafts here and one in another territory.
  /** @type {string[]} */ const saved = [];
  for (const [index, custodianOrgUnitId] of [
    unit,
    unit,
    unit,
    foreignUnit,
  ].entries()) {
    const response = await request("admin", "/api/v1/customers", {
      saveAsDraft: true,
      custodianOrgUnitId,
      customer: { customerName: `SP302 sample saved draft ${index}` },
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    saved.push(response.body.id);
  }
  const device = await registerDevice(h, {
    profileId: profile,
    orgUnitId: unit,
    key: await deviceKey(),
  });
  const ids = Array.from({ length: 51 }, (_, i) =>
    i === 0 ? saved[0] : crypto.randomUUID(),
  );
  await h.db`insert into customer_enrollment_drafts(device_id,draft_id,actor_profile_id,org_unit_id,revision,status,profile)
    select ${device}::uuid,id,${profile}::uuid,${unit}::uuid,1,'draft','{}'::jsonb
    from unnest(${h.db.array(ids, "UUID")}::uuid[]) id`;
  await h.db`insert into customer_capture_revisions(profile_id,draft_id,outlet_id,revision,customer_hash)
    values(${profile},${ids[1]},${saved[1]},1,'SP302 synthetic reader fixture')`;
  const foreignDraft = crypto.randomUUID();
  for (const [scope, status] of [
    [foreignUnit, "draft"],
    [unit, "discarded"],
    [unit, "submitted"],
  ]) {
    await h.db`insert into customer_enrollment_drafts(device_id,draft_id,actor_profile_id,org_unit_id,revision,status,profile)
      values(${device},${status === "draft" ? foreignDraft : crypto.randomUUID()},${profile},${scope},1,${status},'{}')`;
  }
  // Office readers have company-wide access, including the other territory.
  const expected = [...ids, saved[2], saved[3], foreignDraft];
  const count = await request("supervisor", `${path}?countOnly=true`);
  expect(count).toEqual({ status: 200, body: { total: expected.length } });
  const first = await request("supervisor", path);
  const second = await request("supervisor", `${path}?offset=50`);
  expect(first.status).toBe(200);
  expect(second.status).toBe(200);
  expect(first.body.rows).toHaveLength(50);
  expect(first.body.hasMore).toBe(true);
  expect(second.body.hasMore).toBe(false);
  expect(first.body.total).toBe(expected.length);
  expect(second.body.total).toBe(expected.length);
  expect(
    [...first.body.rows, ...second.body.rows].map((r) => r.id).sort(),
  ).toEqual(expected.sort());
  expect((await request("supervisor", `${path}?offset=100`)).body).toEqual({
    rows: [],
    hasMore: false,
    total: expected.length,
  });
  // Every permitted office role sees the same company-wide draft set.
  for (const role of ["admin", "approver"]) {
    expect((await request(role, `${path}?countOnly=true`)).body.total).toBe(
      expected.length,
    );
  }
  await h.db`update customer_enrollment_drafts set status='discarded' where device_id=${device} and draft_id=${ids[2]}`;
  expect(
    (await request("supervisor", `${path}?countOnly=true`)).body.total,
  ).toBe(expected.length - 1);
  await h.db`update customer_enrollment_drafts set status='submitted' where device_id=${device} and draft_id=${ids[3]}`;
  expect(
    (await request("supervisor", `${path}?countOnly=true`)).body.total,
  ).toBe(expected.length - 2);
  await h.db`update outlets set status='active',enrolment_status='approved' where id=${saved[2]}`;
  expect(
    (await request("supervisor", `${path}?countOnly=true`)).body.total,
  ).toBe(expected.length - 3);
  await h.db`update outlets set status='inactive',enrolment_status='rejected' where id=${saved[3]}`;
  expect(
    (await request("supervisor", `${path}?countOnly=true`)).body.total,
  ).toBe(expected.length - 4);
});

test("SP-0302 the count keeps the same access restrictions as the drafts list", async () => {
  for (const role of ["agent", "viewer"]) {
    expect(
      (await request(role, "/api/v1/customers/drafts?countOnly=true")).status,
    ).toBe(403);
  }
  expect(
    (await h.fetch("/api/v1/customers/drafts?countOnly=true")).status,
  ).toBe(401);
});
