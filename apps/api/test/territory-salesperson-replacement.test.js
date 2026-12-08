import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness, createUser } from "./harness.js";
import { install } from "../src/domains/org/index.js";

/** @type {import('./harness.js').Harness} */
let h;
let cookie = "",
  readerCookie = "",
  root = "";
const reason = "Realignment of Agents";
/** @type {Record<string,string>} */
const people = {};

/** @param {string} path @param {any} [body] @param {string} [key] @param {string} [who] */
async function call(path, body, key = crypto.randomUUID(), who = cookie) {
  const res = await h.fetch(`/api/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      cookie: who,
      "content-type": "application/json",
      "idempotency-key": key,
      connection: "close",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: /** @type {any} */ (await res.json()) };
}
/** @param {string} email */
async function signIn(email) {
  const res = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json", connection: "close" },
    body: JSON.stringify({ email, password: "sample-proof-password" }),
  });
  expect(res.status).toBe(200);
  return res.headers.get("set-cookie")?.split(";")[0] ?? "";
}

beforeAll(async () => {
  h = await startHarness({ installers: [install], port: 5000 });
  await createUser(h, "boss@example.com", "sample-proof-password");
  cookie = await signIn("boss@example.com");
  const me = await h.fetch("/api/me", {
    headers: { cookie, connection: "close" },
  });
  root = (await me.json()).profile.orgUnitId;
  await h.db`update org_units set effective_from='2020-01-01' where id=${root}`;
  for (const name of ["Original", "Replacement", "Other", "Disabled"]) {
    const [p] =
      await h.db`insert into profiles(name,email,role,status,org_unit_id,effective_from)
      values(${`SAMPLE ${name}`},${`${name}@example.test`},'sales',${name === "Disabled" ? "disabled" : "active"},${root},'2020-01-01') returning id`;
    people[name] = p.id;
    await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason)
      values(${p.id},${root},'sales','2020-01-01','system:test','SAMPLE fixture')`;
  }
  const user = await createUser(
    h,
    "reader@example.test",
    "sample-proof-password",
  );
  const [p] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id,effective_from)
    values(${user},${user},'SAMPLE Reader','reader@example.test','manager','active',${root},'2020-01-01') returning id`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason)
    values(${p.id},${root},'manager','2020-01-01','system:test','SAMPLE fixture')`;
  readerCookie = await signIn("reader@example.test");
}, 30000);
afterAll(async () => {
  await h?.close();
});

/** @param {'primary'|'secondary'} [kind] @param {boolean} [bounded] */
async function fixture(kind = "primary", bounded = false) {
  const start = Date.parse(
    `${new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)}T00:00:00+08:00`,
  );
  const at = Date.now() + 60000;
  const end = bounded ? at + 86400000 : undefined;
  const territory = await call("territories/create", {
    name: "SAMPLE SP-0305 territory",
    orgUnitId: root,
    effectiveFrom: start,
    reason,
  });
  expect(territory.status, JSON.stringify(territory.body)).toBe(200);
  const assigned = await call("territories/assignSalesperson", {
    territoryId: territory.body,
    profileId: people.Original,
    kind,
    effectiveFrom: start,
    ...(end ? { effectiveTo: end } : {}),
    reason,
  });
  expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
  return { territoryId: territory.body, assignmentId: assigned.body, at, end };
}
/** @param {string} territoryId @param {number} at @returns {Promise<import('../src/domains/org/model.js').Row[]>} */
const roster = async (territoryId, at) => {
  const result = await call(
    `territories/salespeople-at?territoryId=${territoryId}&asOf=${at}`,
  );
  expect(result.status).toBe(200);
  return result.body;
};
/** @param {string} territoryId */
async function snapshot(territoryId) {
  return {
    rows: await h.db`select * from territory_salespeople where territory_id=${territoryId} order by id`,
    audits: await h.db`select * from audit_logs order by id`,
    receipts:
      await h.db`select * from org_command_receipts order by profile_id,command,request_key`,
  };
}
const endpoint = "territories/endSalespersonAssignment";

test("SP-0305 replaces the selected salesperson at the exact removal instant with one request", async () => {
  const f = await fixture();
  const result = await call(endpoint, {
    assignmentId: f.assignmentId,
    effectiveTo: f.at,
    replacementProfileId: people.Replacement,
    reason,
  });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(
    (await roster(f.territoryId, f.at - 1)).map((p) => p.profileId),
  ).toEqual([people.Original]);
  expect(await roster(f.territoryId, f.at)).toMatchObject([
    {
      profileId: people.Replacement,
      personName: "SAMPLE Replacement",
      kind: "primary",
      effectiveFrom: f.at,
      reason,
    },
  ]);
  /** @type {import('../src/domains/org/model.js').Row[]} */
  const rows =
    await h.db`select * from territory_salespeople where territory_id=${f.territoryId}`;
  expect(rows).toHaveLength(2);
  expect(
    rows.find((r) => r.id === f.assignmentId)?.effective_to.getTime(),
  ).toBe(f.at);
  expect(
    rows.find((r) => r.profile_id === people.Replacement)?.actor_subject,
  ).toBeTruthy();
});

test.each([undefined, null, ""])(
  "SP-0305 leaving the replacement %p still removes without adding anyone",
  async (replacementProfileId) => {
    const f = await fixture();
    const result = await call(endpoint, {
      assignmentId: f.assignmentId,
      effectiveTo: f.at,
      replacementProfileId,
      reason,
    });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(await roster(f.territoryId, f.at)).toEqual([]);
    expect((await snapshot(f.territoryId)).rows).toHaveLength(1);
  },
);

test("SP-0305 preserves a secondary slot and its existing scheduled end, leaving the primary alone", async () => {
  const f = await fixture("secondary", true);
  if (!f.end) throw new Error("Expected a scheduled end");
  expect(
    (
      await call("territories/assignSalesperson", {
        territoryId: f.territoryId,
        profileId: people.Other,
        effectiveFrom: f.at - 1000,
        reason,
      })
    ).status,
  ).toBe(200);
  const result = await call(endpoint, {
    assignmentId: f.assignmentId,
    effectiveTo: f.at,
    replacementProfileId: people.Replacement,
    reason,
  });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  const active = await roster(f.territoryId, f.at);
  expect(active).toHaveLength(2);
  expect(active.find((p) => p.profileId === people.Replacement)).toMatchObject({
    kind: "secondary",
    effectiveTo: f.end,
  });
  expect(active.find((p) => p.profileId === people.Other)).toMatchObject({
    kind: "primary",
  });
  expect((await roster(f.territoryId, f.end)).map((p) => p.profileId)).toEqual([
    people.Other,
  ]);
});

test("SP-0305 invalid, missing, inactive or identical replacements preserve the original and all audit/receipt rows", async () => {
  const f = await fixture();
  const before = await snapshot(f.territoryId);
  /** @type {[string, number][]} */
  const invalid = [
    ["not-a-uuid", 400],
    [crypto.randomUUID(), 404],
    [people.Disabled, 422],
    [people.Original, 422],
  ];
  for (const [replacementProfileId, status] of invalid) {
    const result = await call(endpoint, {
      assignmentId: f.assignmentId,
      effectiveTo: f.at,
      replacementProfileId,
      reason,
    });
    expect(result.status, JSON.stringify(result.body)).toBe(status);
    expect(await snapshot(f.territoryId)).toEqual(before);
  }
});

test("SP-0305 an overlapping replacement rolls the removal back", async () => {
  const f = await fixture("secondary");
  expect(
    (
      await call("territories/assignSalesperson", {
        territoryId: f.territoryId,
        profileId: people.Replacement,
        kind: "secondary",
        effectiveFrom: f.at - 1000,
        reason,
      })
    ).status,
  ).toBe(200);
  const before = await snapshot(f.territoryId);
  const result = await call(endpoint, {
    assignmentId: f.assignmentId,
    effectiveTo: f.at,
    replacementProfileId: people.Replacement,
    reason,
  });
  expect(result.status, JSON.stringify(result.body)).toBe(422);
  expect(result.body.error.message).toBe("Overlapping salesperson assignment");
  expect(await snapshot(f.territoryId)).toEqual(before);
});

test("SP-0305 keeps permission, reason and selected-assignment validation", async () => {
  const f = await fixture();
  const body = {
    assignmentId: f.assignmentId,
    effectiveTo: f.at,
    replacementProfileId: people.Replacement,
    reason,
  };
  const before = await snapshot(f.territoryId);
  expect((await call(endpoint, body, undefined, "")).status).toBe(401);
  expect((await call(endpoint, body, undefined, readerCookie)).status).toBe(
    403,
  );
  expect((await call(endpoint, { ...body, reason: "" })).status).toBe(422);
  expect((await call(endpoint, { ...body, effectiveTo: 0 })).status).toBe(422);
  expect(
    (await call(endpoint, { ...body, assignmentId: crypto.randomUUID() }))
      .status,
  ).toBe(404);
  expect(await snapshot(f.territoryId)).toEqual(before);
});

test("SP-0305 concurrent retries replace only once and a changed replacement cannot reuse the request key", async () => {
  const f = await fixture();
  const body = {
    assignmentId: f.assignmentId,
    effectiveTo: f.at,
    replacementProfileId: people.Replacement,
    reason,
  };
  const key = crypto.randomUUID();
  const results = await Promise.all([
    call(endpoint, body, key),
    call(endpoint, body, key),
  ]);
  for (const result of results)
    expect(result.status, JSON.stringify(result.body)).toBe(200);
  const after = await snapshot(f.territoryId);
  expect(after.rows).toHaveLength(2);
  expect((await call(endpoint, body, key)).status).toBe(200);
  expect(
    (await call(endpoint, { ...body, replacementProfileId: people.Other }, key))
      .status,
  ).toBe(409);
  expect(await snapshot(f.territoryId)).toEqual(after);
});
