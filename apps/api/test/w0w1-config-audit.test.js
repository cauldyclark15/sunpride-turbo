import { afterAll, beforeAll, expect, test } from "bun:test";
import { tx } from "@sunpride/db/client";
import { startHarness } from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as integrity } from "../src/domains/integrity/index.js";
import { install as callflow } from "../src/domains/callflow/index.js";

/** @type {import('./harness.js').Harness} */ let h;
let cookie = "",
  subject = "",
  unit = "";
/** @param {string} path @param {any} body */
async function command(path, body) {
  const res = await h.fetch("/api/v1/" + path, {
    method: "POST",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  expect(res.status, JSON.stringify(data)).toBe(200);
  return data;
}
/** @param {string} table @param {string} id @returns {Promise<any[]>} */
async function changes(table, id) {
  return h.db`select subject,action,details from audit_logs where entity_type=${table} and entity_id=${id} order by created_at,id`;
}
beforeAll(async () => {
  h = await startHarness({ installers: [org, integrity, callflow] });
  await h.db`insert into users(email,password_hash) values('boss@example.com',${await Bun.password.hash("sample-config-audit")})`;
  const login = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "boss@example.com",
      password: "sample-config-audit",
    }),
  });
  expect(login.status).toBe(200);
  cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const me = await (await h.fetch("/api/me", { headers: { cookie } })).json();
  unit = me.profile.orgUnitId;
  const [p] =
    await h.db`select auth_subject from profiles where id=${me.profile.id ?? me.profile._id}`;
  subject = p.auth_subject;
}, 30_000);
afterAll(async () => h?.close());

test("route configuration and fleet masters capture every row event into the shared index", async () => {
  for (const name of [
    "fleet_asset_versions",
    "integrity_policy_versions",
    "identity_providers",
    "call_flow_definitions",
    "call_flow_policies",
    "no_order_reasons",
    "call_flow_channel_bindings",
  ]) {
    /** @type {Array<{flags: number, tgenabled: string}>} */
    const rows =
      await h.db`select t.tgtype::int flags,t.tgenabled from pg_trigger t where t.tgrelid=to_regclass(${name}) and not t.tgisinternal and t.tgfoid='audit_capture_configuration_change()'::regprocedure`;
    expect(
      rows.some((r) => r.tgenabled === "O" && (r.flags & 29) === 29),
      name,
    ).toBe(true);
  }
});

test("publishing a replacement no-sale reason indexes both the new row and the closed previous interval with the current author", async () => {
  const start = Date.now() + 60_000;
  const first = await command("callflow/reason/publish", {
    code: "sample_audit_closed",
    label: "SAMPLE closed",
    effectiveFrom: start,
  });
  const second = await command("callflow/reason/publish", {
    code: "sample_audit_closed",
    label: "SAMPLE closed temporarily",
    effectiveFrom: start + 60_000,
  });
  const prior = await changes("no_order_reasons", first.id);
  const next = await changes("no_order_reasons", second.id);
  expect(prior.map((r) => r.action).sort()).toEqual([
    "data.insert",
    "data.update",
  ]);
  expect(next.map((r) => r.action)).toEqual(["data.insert"]);
  expect([...prior, ...next].every((r) => r.subject === subject)).toBe(true);
  const edit = JSON.parse(
    prior.find((r) => r.action === "data.update").details,
  );
  expect(edit.before.effective_to).toBeNull();
  expect(+new Date(edit.after.effective_to)).toBe(start + 60_000);
  expect(edit.after.label).toBe("SAMPLE closed");
  expect(JSON.parse(next[0].details).after.label).toBe(
    "SAMPLE closed temporarily",
  );
});

test("fleet replacement indexes the retired row and replacement without copying notes or peripheral details", async () => {
  const start = Date.now() + 60_000;
  const input = {
    assetTag: "SAMPLE-SP377-AUDIT",
    orgUnitId: unit,
    model: "SAMPLE handset",
    state: "spare",
    peripherals: [],
    mdmStatus: "unknown",
    mdmSource: "SAMPLE",
    dataPlan: "SAMPLE",
    sourceRef: "SAMPLE",
    note: "PRIVATE-NOTE-377",
    effectiveFrom: start,
  };
  const first = await command("integrity/fleet/save", input);
  const second = await command("integrity/fleet/save", {
    ...input,
    state: "repair",
    effectiveFrom: start + 60_000,
  });
  const prior = await changes("fleet_asset_versions", first.id);
  const next = await changes("fleet_asset_versions", second.id);
  expect(prior.map((r) => r.action).sort()).toEqual([
    "data.insert",
    "data.update",
  ]);
  expect(next).toHaveLength(1);
  expect([...prior, ...next].every((r) => r.subject === subject)).toBe(true);
  const snapshot = JSON.parse(next[0].details).after;
  expect(snapshot.asset_tag).toBe(input.assetTag);
  expect(snapshot.state).toBe("repair");
  expect(snapshot).not.toHaveProperty("note");
  expect(snapshot).not.toHaveProperty("peripherals");
  expect(JSON.stringify([...prior, ...next])).not.toContain(input.note);
});

test("unlabelled configuration edits do not reuse the recorded publisher and rollback leaves no index row", async () => {
  const first = await command("callflow/reason/publish", {
    code: "sample_audit_unknown",
    label: "SAMPLE unknown",
    effectiveFrom: Date.now() + 60_000,
  });
  const at = new Date(Date.now() + 120_000);
  await expect(
    tx(h.db, async (db) => {
      await db`select set_config('sunpride.actor',${subject},true)`;
      await db`update no_order_reasons set effective_to=${at},updated_at=now() where id=${first.id}`;
      throw new Error("SAMPLE rollback");
    }),
  ).rejects.toThrow("SAMPLE rollback");
  expect(await changes("no_order_reasons", first.id)).toHaveLength(1);
  await h.db`update no_order_reasons set effective_to=${at},updated_at=now() where id=${first.id}`;
  const edit = (await changes("no_order_reasons", first.id)).find(
    (r) => r.action === "data.update",
  );
  expect(edit.subject).toBe("system:unattributed");
});
