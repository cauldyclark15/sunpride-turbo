import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser, startHarness } from "./harness.js";
import { domainInstallers } from "../src/domains/index.js";
import { sapOwnsPrices } from "../src/domains/orders/price-ownership.js";

/** Real HTTP, sessions, persisted roles and PostgreSQL; no pricing or identity mocks. */
/** @type {import('./harness.js').Harness} */ let h;
let cookie = "";
let userId = "";
const from = Date.parse("2026-01-01T00:00:00+08:00");
/** @param {string} path @param {any} [body] @param {string} [key] */
async function api(path, body, key) {
  const res = await h.fetch(`/api/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      cookie,
      "content-type": "application/json",
      ...(key ? { "idempotency-key": key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json() };
}
/** @param {string} role */
async function role(role) {
  await h.db`update profiles set role=${role} where user_id=${userId}`;
  await h.db`update employee_assignments set role=${role} where profile_id=(select id from profiles where user_id=${userId})`;
}
beforeAll(async () => {
  h = await startHarness({
    installers: domainInstallers,
    env: { SAP_MODE: "mock" },
  });
  const password = "SP-0267 sample account only";
  userId = await createUser(h, "boss@example.com", password);
  const login = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "boss@example.com", password }),
  });
  expect(login.status).toBe(200);
  cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  expect((await h.fetch("/api/me", { headers: { cookie } })).status).toBe(200);
  await h.db`insert into products(organization_id,code,name,category,uom,unit_price,active,quantity_scale)
    values('sunpride','SP267-PRODUCT','SP-0267 sample product','Sample','PC',0,true,1)`;
}, 120000);
afterAll(async () => {
  await h?.close();
});

test("SP-0267 ownership distinguishes sample/off from a real SAP connection", () => {
  for (const env of [undefined, {}, { SAP_MODE: "mock" }, { SAP_MODE: "off" }])
    expect(sapOwnsPrices(env)).toBe(false);
  expect(sapOwnsPrices({ SAP_MODE: "real" })).toBe(true);
});

test("SP-0267 Super Admin, Admin and Operations can create, reopen and add office prices with the sample connection", async () => {
  for (const r of ["super_admin", "admin", "operations"]) {
    await role(r);
    const permissions = await api("org/permissions");
    expect(permissions.status).toBe(200);
    expect(permissions.body.sapOwnsPrices).toBe(false);
    const input = {
      code: `SP267-${r}`,
      name: `Sample ${r}`,
      channelKey: `sp267-${r}`,
      effectiveFrom: from,
      status: "active",
    };
    const key = crypto.randomUUID();
    const saved = await api("pricing/price-lists/save", input, key);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.ok).toBe(true);
    expect(saved.body.list.source).toBe("office");
    const id = saved.body.list.id;
    expect(
      (await api("pricing/price-lists/save", input, key)).body.list.id,
    ).toBe(id);
    const prices = {
      priceListCode: input.code,
      channelKey: input.channelKey,
      effectiveFrom: from,
      rows: [
        { productCode: "SP267-PRODUCT", uom: "PC", unitPriceCentavos: 1250 },
      ],
    };
    expect((await api("pricing/price-lists/import", prices)).body.ok).toBe(
      true,
    );
    expect((await api("pricing/price-lists/import", prices)).body.ok).toBe(
      true,
    );
    const detail = await api(`pricing/price-lists/detail?id=${id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.lines).toHaveLength(1);
    expect(detail.body.lines[0].unitPriceCentavos).toBe(1250);
    expect(detail.body.lines[0].productCode).toBe("SP267-PRODUCT");
    const all = await api("pricing/price-lists");
    expect(
      all.body.rows.find((/** @type {any} */ l) => l.id === id).lineCount,
    ).toBe(1);
    const updated = await api("pricing/price-lists/update", {
      ...saved.body.list,
      name: "Renamed sample list",
    });
    expect(updated.status).toBe(200);
    expect((await api(`pricing/price-lists/detail?id=${id}`)).body.name).toBe(
      "Renamed sample list",
    );
  }
}, 120000);

test("SP-0267 sample connection does not permit changing imported SAP lists", async () => {
  await role("super_admin");
  const [list] =
    await h.db`insert into price_lists(organization_id,code,name,channel_key,currency,status,source,effective_from)
    values('sunpride','SP267-SAP','Imported sample SAP list','sp267-sap','PHP','active','sap',${new Date(from)}) returning id`;
  for (const [action, body] of /** @type {[string,any][]} */ ([
    [
      "update",
      {
        id: list.id,
        code: "SP267-SAP",
        name: "Changed",
        channelKey: "sp267-sap",
        effectiveFrom: from,
      },
    ],
    ["delete", { id: list.id }],
    [
      "import",
      {
        priceListCode: "SP267-SAP",
        channelKey: "sp267-sap",
        effectiveFrom: from,
        rows: [
          { productCode: "SP267-PRODUCT", uom: "PC", unitPriceCentavos: 999 },
        ],
      },
    ],
  ])) {
    const refused = await api(`pricing/price-lists/${action}`, body);
    expect(refused.status).toBe(422);
    expect(refused.body.error.message).toContain("comes from SAP");
  }
  const [unchanged] =
    await h.db`select name,status,deleted_at from price_lists where id=${list.id}`;
  expect(unchanged).toMatchObject({
    name: "Imported sample SAP list",
    status: "active",
    deleted_at: null,
  });
  expect(
    (await api(`pricing/price-lists/detail?id=${list.id}`)).body.lines,
  ).toHaveLength(0);
});

test("SP-0267 real SAP ownership still refuses office writes", async () => {
  h.env.SAP_MODE = "real";
  try {
    expect((await api("org/permissions")).body.sapOwnsPrices).toBe(true);
    const all = await api("pricing/price-lists");
    const list = all.body.rows.find(
      (/** @type {any} */ l) => l.source === "office",
    );
    for (const [action, body] of /** @type {[string,any][]} */ ([
      ["save", { code: "SP267-REAL", name: "Not saved", effectiveFrom: from }],
      ["update", { ...list, name: "Not saved" }],
      ["delete", { id: list.id }],
      [
        "import",
        {
          priceListCode: list.code,
          channelKey: list.channelKey,
          effectiveFrom: from,
          rows: [
            { productCode: "SP267-PRODUCT", uom: "PC", unitPriceCentavos: 999 },
          ],
        },
      ],
    ])) {
      const refused = await api(`pricing/price-lists/${action}`, body);
      expect(refused.status).toBe(422);
      expect(refused.body.error.message).toContain("SAP owns prices");
    }
    expect(
      (await api(`pricing/price-lists/detail?id=${list.id}`)).body.name,
    ).toBe(list.name);
  } finally {
    h.env.SAP_MODE = "mock";
  }
});

test("SP-0267 read-only roles cannot add price lists", async () => {
  try {
    for (const r of ["analyst", "viewer", "sales"]) {
      await role(r);
      const refused = await api("pricing/price-lists/save", {
        code: `SP267-DENIED-${r}`,
        name: "Not saved",
        effectiveFrom: from,
      });
      expect(refused.status).toBe(403);
    }
  } finally {
    await role("super_admin");
  }
});
