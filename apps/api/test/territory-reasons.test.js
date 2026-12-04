import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness, createUser } from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as masters } from "../src/domains/masters/index.js";

/** @type {import('./harness.js').Harness} */ let h;
let cookie = "",
  root = "",
  profile = "";
const defaults = [
  "Expansion of Coverage",
  "Realignment of Territories",
  "Realignment of Agents",
];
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
/** @returns {Promise<{id:string,name:string,version:number}[]>} */
const list = async () => (await call("territories/reasons")).body.rows;
const save = "masters/reference/territory-reason-save";
/** @param {string} code @param {string} [reason] */
const input = (code, reason = defaults[0]) => ({
  code,
  name: `SAMPLE ${code}`,
  orgUnitId: root,
  effectiveFrom: Date.now(),
  reason,
});
beforeAll(async () => {
  h = await startHarness({ installers: [org, masters] });
  await createUser(h, "boss@example.com", "test-only-password");
  const login = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json", connection: "close" },
    body: JSON.stringify({
      email: "boss@example.com",
      password: "test-only-password",
    }),
  });
  expect(login.status).toBe(200);
  cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const me = (
    await (
      await h.fetch("/api/me", { headers: { cookie, connection: "close" } })
    ).json()
  ).profile;
  root = me.orgUnitId;
  profile = me.id;
  await h.db`update org_units set effective_from=now()-interval '1 day' where id=${root}`;
}, 30000);
afterAll(async () => {
  if (h) await h.close();
});

test("SP-0271 seeds the three requested choices in their requested order", async () => {
  expect((await list()).map((r) => r.name)).toEqual(defaults);
});
test("blank, missing and unlisted create reasons never write territories, history or receipts", async () => {
  const before = await h.db`select count(*)::int n from audit_logs`;
  for (const reason of [
    undefined,
    null,
    "",
    "   ",
    "Any free text",
    "Not given",
  ]) {
    const result = await call("territories/create", {
      ...input("REFUSED"),
      reason,
    });
    expect(result.status, JSON.stringify(result.body)).toBe(422);
  }
  expect(
    (
      await h.db`select count(*)::int n from territories where code='REFUSED'`
    )[0].n,
  ).toBe(0);
  expect(
    (await h.db`select count(*)::int n from org_command_receipts`)[0].n,
  ).toBe(0);
  expect(await h.db`select count(*)::int n from audit_logs`).toEqual(before);
});
test("every requested choice saves and reads back through ownership history", async () => {
  for (const [i, reason] of defaults.entries()) {
    const result = await call(
      "territories/create",
      input(`CHOICE${i}`, reason),
    );
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    const history = await call(
      `territories/ownership-history?territoryId=${result.body}`,
    );
    expect(history.body[0].reason).toBe(reason);
  }
});
test("all office territory changes require a listed reason before any business writes", async () => {
  const result = await call("territories/create", input("CHANGES"));
  expect(result.status).toBe(200);
  const territoryId = result.body;
  const from = Date.now() + 60000;
  const before = await h.db`select count(*)::int n from audit_logs`;
  /** @type {[string,Record<string,any>][]} */
  const changes = [
    ["edit", { name: "SHOULD NOT SAVE" }],
    ["transferOwner", { orgUnitId: root, effectiveFrom: from }],
    ["assignSalesperson", { profileId: profile, effectiveFrom: from }],
    ["deactivate", { effectiveTo: from }],
  ];
  for (const [action, body] of changes) {
    for (const reason of ["", "Unlisted"]) {
      const refused = await call(`territories/${action}`, {
        territoryId,
        ...body,
        reason,
      });
      expect(refused.status).toBe(422);
    }
  }
  expect(
    (await call(`territories/detail?territoryId=${territoryId}`)).body.territory
      .name,
  ).toBe("SAMPLE CHANGES");
  expect(await h.db`select count(*)::int n from audit_logs`).toEqual(before);
  expect(
    (
      await call("territories/edit", {
        territoryId,
        name: "SAMPLE renamed",
        territoryType: "customer_group",
        reason: defaults[1],
      })
    ).status,
  ).toBe(200);
  const log = (await call("masters/reference-log?kind=territory")).body.rows;
  expect(log[0].reason).toBe(defaults[1]);
  expect(
    (
      await call("territories/transferOwner", {
        territoryId,
        orgUnitId: root,
        effectiveFrom: from,
        reason: defaults[1],
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await call("territories/assignSalesperson", {
        territoryId,
        profileId: profile,
        effectiveFrom: from,
        reason: defaults[2],
      })
    ).status,
  ).toBe(200);
  const [assignment] =
    await h.db`select * from territory_salespeople where territory_id=${territoryId}`;
  expect(assignment.reason).toBe(defaults[2]);
  const end = { assignmentId: assignment.id, effectiveTo: from + 60000 };
  expect((await call("territories/endSalespersonAssignment", end)).status).toBe(
    422,
  );
  expect(
    (
      await call("territories/endSalespersonAssignment", {
        ...end,
        reason: defaults[2],
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await call("territories/deactivate", {
        territoryId,
        effectiveTo: from + 120000,
        reason: defaults[1],
      })
    ).status,
  ).toBe(200);
});
test("admin can add a choice, retry without duplicates, use it, rename it and preserve historical reasons", async () => {
  const key = crypto.randomUUID();
  const body = { name: "  SAMPLE client-approved reason  " };
  const added = await call(save, body, key);
  expect(added.status, JSON.stringify(added.body)).toBe(200);
  expect((await call(save, body, key)).body).toEqual(added.body);
  const reason = (await list()).find((r) => r.id === added.body.id);
  if (!reason) throw new Error("Added reason must be readable");
  expect(reason.name).toBe("SAMPLE client-approved reason");
  expect((await list()).filter((r) => r.name === reason.name)).toHaveLength(1);
  const createBody = input("CUSTOM", reason.name),
    createKey = crypto.randomUUID();
  const territory = await call("territories/create", createBody, createKey);
  expect(territory.status).toBe(200);
  const renamed = await call(save, {
    id: reason.id,
    baseVersion: reason.version,
    name: "SAMPLE revised reason",
  });
  expect(renamed.status).toBe(200);
  expect((await list()).find((r) => r.id === reason.id)).toMatchObject({
    name: "SAMPLE revised reason",
    version: 2,
  });
  expect(
    (await call(`territories/ownership-history?territoryId=${territory.body}`))
      .body[0].reason,
  ).toBe(reason.name);
  expect((await call("territories/create", createBody, createKey)).body).toBe(
    territory.body,
  );
  expect(
    (await call("territories/create", input("STALE_CHOICE", reason.name)))
      .status,
  ).toBe(422);
  expect(
    (
      await call(
        "territories/create",
        input("UPDATED_CHOICE", "SAMPLE revised reason"),
      )
    ).status,
  ).toBe(200);
  const log = (await call("masters/reference-log?kind=territory_reason")).body
    .rows;
  expect(log).toHaveLength(2);
  expect(log[0]).toMatchObject({
    before: { name: reason.name },
    after: { name: "SAMPLE revised reason" },
  });
});
test("reason maintenance rejects blanks, duplicates, stale edits and request-key changes", async () => {
  for (const name of [
    undefined,
    null,
    "",
    "   ",
    "x".repeat(121),
    "expansion of coverage",
  ])
    expect((await call(save, { name })).status).toBe(422);
  const reason = (await list())[1];
  const before = await list();
  expect(
    (await call(save, { id: reason.id, baseVersion: 0, name: "Stale" })).status,
  ).toBe(422);
  expect(
    (
      await call(save, {
        id: reason.id,
        baseVersion: reason.version,
        name: defaults[0],
      })
    ).status,
  ).toBe(422);
  const key = crypto.randomUUID();
  expect((await call(save, { name: "SAMPLE first request" }, key)).status).toBe(
    200,
  );
  expect(
    (await call(save, { name: "SAMPLE changed request" }, key)).status,
  ).toBe(409);
  expect((await list()).slice(0, before.length)).toEqual(before);
});
test("only administrators maintain choices and revoked access cannot reuse an earlier receipt", async () => {
  const user = await createUser(h, "admin@example.test", "test-only-password");
  const [p] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id,effective_from) values(${user},${user},'SAMPLE Admin','admin@example.test','admin','active',${root},now()-interval '1 day') returning id`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${p.id},${root},'admin',now()-interval '1 day','system:test','fixture')`;
  const login = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json", connection: "close" },
    body: JSON.stringify({
      email: "admin@example.test",
      password: "test-only-password",
    }),
  });
  const who = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const body = { name: "SAMPLE admin choice" },
    key = crypto.randomUUID();
  expect((await call(save, body, key, who)).status).toBe(200);
  expect(
    (await call("territories/reasons", undefined, undefined, who)).status,
  ).toBe(200);
  await h.db`update profiles set role='operations' where id=${p.id}`;
  await h.db`update employee_assignments set role='operations' where profile_id=${p.id}`;
  expect((await call(save, body, key, who)).status).toBe(403);
  expect(
    (await call("territories/reasons", undefined, undefined, who)).status,
  ).toBe(403);
  expect(
    (await call("territories/reasons", undefined, undefined, "")).status,
  ).toBe(401);
});
