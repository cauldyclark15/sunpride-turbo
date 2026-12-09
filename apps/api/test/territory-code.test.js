import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser, startHarness } from "./harness.js";
import { install } from "../src/domains/org/index.js";

/** @type {import('./harness.js').Harness} */ let h;
let cookie = "";
let root = "";
/** @param {string} path @param {Record<string,any>} [body] @param {string} [key] */
async function call(path, body, key) {
  const response = await h.fetch(`/api/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      cookie,
      "content-type": "application/json",
      ...(key ? { "idempotency-key": key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, body: await response.json() };
}
/** @param {string} name */
const input = (name) => ({
  name: `SAMPLE ${name}`,
  orgUnitId: root,
  effectiveFrom: Date.now(),
  reason: "Realignment of Agents",
});
/** @param {string} id */
async function saved(id) {
  const result = await call(`territories/detail?territoryId=${id}`);
  expect(result.status).toBe(200);
  return result.body.territory;
}

beforeAll(async () => {
  h = await startHarness({ installers: [install] });
  const password = "test-only-territory-sequence";
  await createUser(h, "boss@example.com", password);
  const signIn = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "boss@example.com", password }),
  });
  expect(signIn.status).toBe(200);
  cookie = signIn.headers.get("set-cookie")?.split(";")[0] ?? "";
  const me = await (await h.fetch("/api/me", { headers: { cookie } })).json();
  root = me.profile.orgUnitId;
  await h.db`update org_units set effective_from='2020-01-01' where id=${root}`;
}, 30000);
afterAll(async () => {
  if (h) await h.close();
});

test("creates without a human reference and returns its generated reference in list and detail", async () => {
  const result = await call("territories/create", input("first territory"));
  expect(result.status).toBe(200);
  expect((await saved(result.body)).code).toBe("TR000001");
  const list = await call("territories/list?q=first%20territory");
  expect(list.status).toBe(200);
  const listed = list.body.page.find(
    (/** @type {any} */ row) => row._id === result.body,
  );
  expect(listed?.code).toBe("TR000001");
});

test("ignores supplied references, even duplicates, and generates the next numbers", async () => {
  for (const [index, code] of ["MANUAL", "MANUAL", "TR999999"].entries()) {
    const result = await call("territories/create", {
      ...input(`typed ${index}`),
      code,
    });
    expect(result.status).toBe(200);
    expect((await saved(result.body)).code).toBe(`TR00000${index + 2}`);
  }
});

test("preserves legacy references and skips their numbers, including inactive and deleted territories", async () => {
  const legacy = [];
  for (const [code, status, deleted] of [
    ["CEB-OLD", "active", false],
    ["TR000010", "inactive", false],
    ["TR000011", "active", true],
    ["TR999999999999999999999999", "active", false],
  ]) {
    const [row] =
      await h.db`insert into territories(organization_id,code,name,status,effective_from,created_by,deleted_at)
      values('sunpride',${code},'SAMPLE legacy',${status},'2020-01-01','system:test',${deleted ? new Date() : null}) returning id,code`;
    legacy.push(row);
  }
  const before =
    await h.db`select * from territories where id in ${h.db(legacy.map((r) => r.id))} order by id`;
  const result = await call(
    "territories/create",
    input("after existing references"),
  );
  expect(result.status).toBe(200);
  expect((await saved(result.body)).code).toBe("TR000012");
  expect(
    await h.db`select * from territories where id in ${h.db(legacy.map((r) => r.id))} order by id`,
  ).toEqual(before);
});

test("concurrent creates receive different consecutive references", async () => {
  const results = await Promise.all(
    [1, 2, 3].map((n) => call("territories/create", input(`concurrent ${n}`))),
  );
  expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
  const rows = await Promise.all(results.map((r) => saved(r.body)));
  expect(rows.map((r) => r.code).sort()).toEqual([
    "TR000013",
    "TR000014",
    "TR000015",
  ]);
});

test("a refused create rolls back its allocation and related writes", async () => {
  const counter = await h.db`select * from territory_code_counters`;
  const counts =
    await h.db`select (select count(*) from territories)::int territories,(select count(*) from territory_ownerships)::int owners,(select count(*) from audit_logs where action='territories.create')::int audits`;
  // Coverage validation happens after the territory and ownership inserts.
  const result = await call("territories/create", {
    ...input("invalid coverage"),
    territoryType: "invalid",
  });
  expect(result.status).toBe(422);
  expect(await h.db`select * from territory_code_counters`).toEqual(counter);
  expect(
    await h.db`select (select count(*) from territories)::int territories,(select count(*) from territory_ownerships)::int owners,(select count(*) from audit_logs where action='territories.create')::int audits`,
  ).toEqual(counts);
});

test("idempotent retry keeps the original territory and does not advance the sequence twice", async () => {
  const body = input("retry");
  const key = crypto.randomUUID();
  const first = await call("territories/create", body, key);
  expect(first.status).toBe(200);
  const counter = await h.db`select * from territory_code_counters`;
  const again = await call("territories/create", body, key);
  expect(again).toEqual(first);
  expect((await saved(again.body)).code).toBe("TR000016");
  expect(await h.db`select * from territory_code_counters`).toEqual(counter);
  const [count] =
    await h.db`select count(*)::int n from territories where name=${body.name}`;
  expect(count.n).toBe(1);
  expect(
    (await call("territories/create", { ...body, name: "Different" }, key))
      .status,
  ).toBe(409);
});

test("editing cannot replace the generated reference; route references stay human-entered", async () => {
  const result = await call("territories/create", input("editable name"));
  expect(result.status).toBe(200);
  const original = (await saved(result.body)).code;
  expect(
    (
      await call("territories/edit", {
        territoryId: result.body,
        name: "SAMPLE renamed",
        code: "REPLACE",
        reason: "Realignment of Agents",
      })
    ).status,
  ).toBe(200);
  expect((await saved(result.body)).code).toBe(original);
  const route = await call("territories/routes/create", {
    territoryId: result.body,
    code: "ROUTE1",
    name: "SAMPLE route",
    effectiveFrom: Date.now(),
  });
  expect(route.status).toBe(200);
  const detail = await call(`territories/routes/detail?routeId=${route.body}`);
  expect(detail.body.route.code).toBe("ROUTE1");
});

test("the numeric part grows beyond six digits without truncation", async () => {
  await h.db`insert into territories(organization_id,code,name,status,effective_from,created_by) values('sunpride','TR999999','SAMPLE six digit boundary','active','2020-01-01','system:test')`;
  const result = await call("territories/create", input("seven digits"));
  expect(result.status).toBe(200);
  expect((await saved(result.body)).code).toBe("TR1000000");
});
