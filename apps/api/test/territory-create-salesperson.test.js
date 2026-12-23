import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser, startHarness } from "./harness.js";
import { install } from "../src/domains/org/index.js";
import { manilaBusinessDate } from "../src/core/docnum.js";

/** @type {import('./harness.js').Harness} */ let h;
let cookie = "";
let root = "";
let seller = "";
let disabled = "";
let readerCookie = "";
let subject = "";
const reason = "Realignment of Agents";

/** @param {string} path @param {any} [body] @param {string} [key] @param {string} [auth] */
async function call(path, body, key, auth = cookie) {
  const response = await h.fetch(`/api/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      cookie: auth,
      "content-type": "application/json",
      ...(key ? { "idempotency-key": key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json() };
}
/** @param {string} email */
async function signIn(email) {
  const response = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "sample-territory-create-only" }),
  });
  expect(response.status).toBe(200);
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
}
/** @param {string} name */
const input = (name) => ({
  name: `SAMPLE SP-0319 ${name}`,
  orgUnitId: root,
  profileId: seller,
  effectiveFrom: Date.parse(`${manilaBusinessDate(Date.now())}T00:00:00+08:00`),
  reason,
});
async function snapshot() {
  return {
    counts: await h.db`select
      (select count(*) from territories)::int territories,
      (select count(*) from territory_ownerships)::int owners,
      (select count(*) from territory_salespeople)::int salespeople,
      (select count(*) from audit_logs)::int audits,
      (select count(*) from org_command_receipts)::int receipts`,
    counter:
      await h.db`select * from territory_code_counters order by organization_id`,
  };
}
/** @param {string} id @param {number} asOf */
async function assigned(id, asOf) {
  const result = await call(
    `territories/salespeople-at?territoryId=${id}&asOf=${asOf}`,
  );
  expect(result.status).toBe(200);
  return result.body;
}

beforeAll(async () => {
  h = await startHarness({ installers: [install], port: 5022 });
  subject = await createUser(
    h,
    "boss@example.com",
    "sample-territory-create-only",
  );
  cookie = await signIn("boss@example.com");
  const me = await (await h.fetch("/api/me", { headers: { cookie } })).json();
  root = me.profile.orgUnitId;
  await h.db`update org_units set effective_from='2020-01-01' where id=${root}`;
  for (const [name, status] of [
    ["SAMPLE SP-0319 salesperson", "active"],
    ["SAMPLE SP-0319 disabled", "disabled"],
  ]) {
    const [row] =
      await h.db`insert into profiles(name,email,role,status,org_unit_id,effective_from)
      values(${name},${`${crypto.randomUUID()}@example.test`},'sales',${status},${root},'2020-01-01') returning id`;
    if (status === "active") seller = row.id;
    else disabled = row.id;
  }
  const reader = await createUser(
    h,
    "reader@example.test",
    "sample-territory-create-only",
  );
  await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id,effective_from)
    values(${reader},${reader},'SAMPLE reader','reader@example.test','manager','active',${root},'2020-01-01')`;
  readerCookie = await signIn("reader@example.test");
}, 30000);

afterAll(async () => {
  await h?.close();
});

test("one create saves today's territory and its primary salesperson with matching dates and audit target", async () => {
  const body = { ...input("today"), effectiveTo: Date.now() + 86400000 };
  const result = await call("territories/create", body);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(await assigned(result.body, body.effectiveFrom)).toMatchObject([
    {
      profileId: seller,
      kind: "primary",
      effectiveFrom: body.effectiveFrom,
      effectiveTo: body.effectiveTo,
      reason,
    },
  ]);
  expect(await assigned(result.body, body.effectiveTo)).toEqual([]);
  const [row] =
    await h.db`select * from territory_salespeople where territory_id=${result.body}`;
  expect(row.actor_subject).toBe(subject);
  const detail = await call(`territories/detail?territoryId=${result.body}`);
  expect(detail.body.territory).toMatchObject({
    name: body.name,
    effectiveFrom: body.effectiveFrom,
    effectiveTo: body.effectiveTo,
  });
  const [audit] =
    await h.db`select entity_id from audit_logs where action='territories.create' and entity_id=${result.body}`;
  expect(audit?.entity_id).toBe(result.body);
});

test("a future territory schedules the assignment for exactly its own interval", async () => {
  const body = {
    ...input("future"),
    effectiveFrom: Date.now() + 86400000,
    effectiveTo: Date.now() + 172800000,
  };
  const result = await call("territories/create", body);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(await assigned(result.body, body.effectiveFrom - 1)).toEqual([]);
  expect(await assigned(result.body, body.effectiveFrom)).toMatchObject([
    { profileId: seller, kind: "primary" },
  ]);
  expect(await assigned(result.body, body.effectiveTo)).toEqual([]);
});

test("leaving the optional salesperson empty still creates an unassigned territory", async () => {
  for (const profileId of [undefined, null, ""]) {
    const body = { ...input("unassigned"), profileId };
    const result = await call("territories/create", body);
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(await assigned(result.body, body.effectiveFrom)).toEqual([]);
  }
});

test("an inactive salesperson rolls back the entire create, including the generated reference", async () => {
  const before = await snapshot();
  const result = await call(
    "territories/create",
    { ...input("refused"), profileId: disabled },
    crypto.randomUUID(),
  );
  expect(result.status).toBe(422);
  expect(result.body.error.message).toBe("Person is not active");
  expect(await snapshot()).toEqual(before);
});

test("invalid or missing people and unauthorized requests do not create territories", async () => {
  const before = await snapshot();
  expect(
    (
      await call("territories/create", {
        ...input("invalid"),
        profileId: "not-a-uuid",
      })
    ).status,
  ).toBe(400);
  expect(
    (
      await call("territories/create", {
        ...input("missing"),
        profileId: crypto.randomUUID(),
      })
    ).status,
  ).toBe(404);
  expect(
    (await call("territories/create", input("reader"), undefined, readerCookie))
      .status,
  ).toBe(403);
  expect(
    (await call("territories/create", input("anonymous"), undefined, ""))
      .status,
  ).toBe(401);
  expect(await snapshot()).toEqual(before);
});

test("concurrent identical retries produce one territory, one assignment and one receipt", async () => {
  const body = input("retry");
  const key = crypto.randomUUID();
  const results = await Promise.all([
    call("territories/create", body, key),
    call("territories/create", body, key),
  ]);
  expect(results[0].status, JSON.stringify(results[0].body)).toBe(200);
  expect(results[1]).toEqual(results[0]);
  const before = await snapshot();
  expect(await call("territories/create", body, key)).toEqual(results[0]);
  expect(await snapshot()).toEqual(before);
  const [count] =
    await h.db`select count(*)::int n from territory_salespeople where territory_id=${results[0].body}`;
  expect(count.n).toBe(1);
  expect(
    (await call("territories/create", { ...body, profileId: disabled }, key))
      .status,
  ).toBe(409);
});

test("creation picker filters active people before paging and preserves permission checks", async () => {
  const result = await call(
    `people/list?territorySalesperson=true&orgUnitId=${root}&q=SP-0319`,
  );
  expect(result.status).toBe(200);
  expect(result.body.page.map((/** @type {any} */ p) => p._id)).toEqual([
    seller,
  ]);
  const page = await call(
    `people/list?territorySalesperson=true&orgUnitId=${root}&paginationOpts=${encodeURIComponent(JSON.stringify({ numItems: 1, cursor: null }))}`,
  );
  expect(page.status).toBe(200);
  expect(page.body.page).toHaveLength(1);
  expect(page.body.isDone).toBe(false);
  const next = await call(
    `people/list?territorySalesperson=true&orgUnitId=${root}&paginationOpts=${encodeURIComponent(JSON.stringify({ numItems: 1, cursor: page.body.continueCursor }))}`,
  );
  expect(next.status).toBe(200);
  expect(next.body.page[0]._id).not.toBe(page.body.page[0]._id);
  expect(
    (
      await call(
        `people/list?territorySalesperson=true&orgUnitId=${root}`,
        undefined,
        undefined,
        readerCookie,
      )
    ).status,
  ).toBe(403);
});
