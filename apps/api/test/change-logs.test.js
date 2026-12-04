import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser, profileStore, startHarness } from "./harness.js";
import { install } from "../src/domains/integrity/index.js";
import { parseChangeLog } from "../src/domains/integrity/change-logs.js";

const token = "sample-publisher-credential-for-SP0273-only";
/** @type {import('./harness.js').Harness} */
let h;
/** @type {ReturnType<typeof profileStore>} */
let profiles;
beforeAll(async () => {
  h = await startHarness({
    installers: [install],
    env: { SP_APP_RELEASE_TOKEN: token },
  });
  profiles = profileStore(h);
});
afterAll(async () => {
  await h?.close();
});

/** @param {string} role */
async function cookieFor(role) {
  const email = `${crypto.randomUUID()}@example.test`;
  const userId = await createUser(h, email, "change-log-test-secret");
  profiles.set(userId, { role });
  const res = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: "change-log-test-secret" }),
  });
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}
/** @param {any} body @param {Record<string,string>} headers */
const post = (body, headers) =>
  h.fetch("/api/v1/change-logs", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const entry = (/** @type {Record<string, any>} */ extra = {}) => ({
  product: "website",
  title: "SAMPLE Website update, 5 Dec 2026",
  published_at: "2026-12-05T08:00:00Z",
  items: [{ kind: "new", text: "SAMPLE a new thing" }],
  ...extra,
});
const bearer = { authorization: `Bearer ${token}` };

test("migration seeds the 13 initial entries", async () => {
  const [{ n }] = await h.db`select count(*)::int n from change_log_entries`;
  expect(n).toBe(13);
  const [{ w }] =
    await h.db`select count(*)::int w from change_log_entries where product = ${"website"}`;
  expect(w).toBe(6);
});

test("every signed-in role reads newest first; signed-out is refused; product filter", async () => {
  expect((await h.fetch("/api/v1/change-logs")).status).toBe(401);
  for (const role of [
    "super_admin",
    "admin",
    "operations",
    "manager",
    "approver",
    "sales",
    "analyst",
    "viewer",
  ]) {
    const res = await h.fetch("/api/v1/change-logs", {
      headers: { cookie: await cookieFor(role) },
    });
    expect(res.status).toBe(200);
    const { entries } = /** @type {any} */ (await res.json());
    expect(entries.length).toBeGreaterThanOrEqual(13);
    const times = entries.map((/** @type {any} */ e) =>
      Date.parse(e.published_at),
    );
    expect(times).toEqual([...times].sort((a, b) => b - a));
  }
  const cookie = await cookieFor("viewer");
  const field = /** @type {any} */ (
    await (
      await h.fetch("/api/v1/change-logs?product=field_app", {
        headers: { cookie },
      })
    ).json()
  );
  expect(field.entries.length).toBe(7);
  expect(
    field.entries.every((/** @type {any} */ e) => e.product === "field_app"),
  ).toBe(true);
  expect(field.entries[0].title).toBe("Field app 1.0.0-beta.89");
  expect(field.entries[0].items[0].kind).toBe("new");
  expect(
    (await h.fetch("/api/v1/change-logs?product=van", { headers: { cookie } }))
      .status,
  ).toBe(400);
});

test("publishing needs the system token or a super_admin, and upserts by product and title", async () => {
  expect((await post(entry(), {})).status).toBe(403);
  expect(
    (await post(entry(), { authorization: "Bearer sample-wrong-credential" }))
      .status,
  ).toBe(403);
  expect(
    (await post(entry(), { cookie: await cookieFor("admin") })).status,
  ).toBe(403);
  const created = await post(entry(), bearer);
  expect(created.status).toBe(200);
  const first = /** @type {any} */ (await created.json());
  expect(first.title).toBe("SAMPLE Website update, 5 Dec 2026");
  expect(first.version).toBeNull();
  expect(first.published_at).toBe("2026-12-05T08:00:00.000Z");
  const again = /** @type {any} */ (
    await (
      await post(
        entry({
          summary: "SAMPLE summary",
          items: [{ kind: "fixed", text: "SAMPLE fixed thing" }],
        }),
        { cookie: await cookieFor("super_admin") },
      )
    ).json()
  );
  expect(again.id).toBe(first.id);
  expect(again.summary).toBe("SAMPLE summary");
  expect(again.items).toEqual([{ kind: "fixed", text: "SAMPLE fixed thing" }]);
  const [{ n }] =
    await h.db`select count(*)::int n from change_log_entries where title=${first.title}`;
  expect(n).toBe(1);
  const list = /** @type {any} */ (
    await (
      await h.fetch("/api/v1/change-logs?product=website", {
        headers: { cookie: await cookieFor("viewer") },
      })
    ).json()
  );
  expect(list.entries[0].title).toBe(first.title);
});

test("publishing validates the product, kinds, text and date", async () => {
  for (const bad of [
    entry({ product: "van" }),
    entry({ title: "  " }),
    entry({ published_at: "yesterday" }),
    entry({ items: "none" }),
    entry({ items: [{ kind: "removed", text: "SAMPLE" }] }),
    entry({ items: [{ kind: "new", text: "   " }] }),
    entry({ items: [{ kind: "new" }] }),
  ])
    expect((await post(bad, bearer)).status).toBe(400);
  expect((await post("not an object", bearer)).status).toBe(400);
  const parsed = parseChangeLog(
    entry({ version: " 1.0 ", summary: "", items: [] }),
  );
  expect(parsed.version).toBe("1.0");
  expect(parsed.summary).toBeNull();
  expect(parsed.items).toEqual([]);
});
