import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness } from "./harness.js";
import { read } from "../src/domains/coverage/reads.js";
import { command, install } from "../src/domains/coverage/index.js";
import { roster } from "../src/domains/org/extra-readers.js";
import { capabilitiesFor } from "../src/core/capabilities.js";

/** @type {Awaited<ReturnType<typeof startHarness>>} */ let h;
/** @type {any} */ let platform;
/** @type {any} */ let unit;
/** @type {any} */ let person;
/** @type {any} */ let territory;
/** @type {any} */ let other;
/** @type {any} */ let foreign;
/** @type {any} */ let plan;
/** @type {any[]} */ let stores;
const now = Date.parse("2026-12-09T06:00:00Z");
const from = new Date(now - 86400000);
/** @returns {any} */
const context = () => ({
  db: h.db,
  now,
  actor: {
    profileId: person.id,
    userId: person.user_id,
    subject: person.user_id,
    role: "sales",
    orgUnitId: unit.id,
    capabilities: new Set(capabilitiesFor("sales")),
  },
  publish: async () => {},
});
beforeAll(async () => {
  h = await startHarness({
    installers: [
      (/** @type {any} */ r, /** @type {any} */ p) => {
        platform = p;
        install(r, p);
      },
    ],
  });
  const db = h.db;
  [unit] =
    await db`insert into org_units(organization_id,code,name,type_code,status,effective_from) values ('sunpride','SAMPLE','SAMPLE branch','region','active',${from}) returning *`;
  const [user] =
    await db`insert into users(email,password_hash) values ('sample-labels@example.test','unused') returning id`;
  [person] =
    await db`insert into profiles(user_id,name,email,role,status,org_unit_id) values (${user.id},'SAMPLE seller','sample-labels@example.test','sales','active',${unit.id}) returning *`;
  await db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values (${person.id},${unit.id},'sales',${from},${user.id},'SAMPLE')`;
  /** @param {string} code @param {string} owner */
  const makeTerritory = async (code, owner) => {
    const [t] =
      await db`insert into territories(organization_id,code,name,status,effective_from,created_by) values ('sunpride',${code},${code},'active',${from},${user.id}) returning *`;
    await db`insert into territory_ownerships(territory_id,org_unit_id,effective_from,actor_subject,reason) values (${t.id},${owner},${from},${user.id},'SAMPLE')`;
    return t;
  };
  territory = await makeTerritory("SAMPLE-A", unit.id);
  other = await makeTerritory("SAMPLE-B", unit.id);
  const [foreignUnit] =
    await db`insert into org_units(organization_id,code,name,type_code,status,effective_from) values ('sunpride','FOREIGN','SAMPLE foreign branch','region','active',${from}) returning id`;
  foreign = await makeTerritory("SAMPLE-FOREIGN", foreignUnit.id);
  await db`insert into territory_salespeople(territory_id,profile_id,kind,effective_from,actor_subject,reason) values (${territory.id},${person.id},'primary',${from},${user.id},'SAMPLE')`;
  // Just over the old names-page boundary; the final active store and the prospect
  // cannot both be named by any single active-only, 100-row global page.
  stores =
    await db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,created_by)
    select 'sunpride','SAMPLE-'||lpad(n::text,3,'0'),'SAMPLE Store '||n,'active',${unit.id},${user.id} from generate_series(1,101) n returning *`;
  const [prospect] =
    await db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,created_by) values ('sunpride','SAMPLE-Z','SAMPLE Prospect','prospect',${unit.id},${user.id}) returning *`;
  stores.push(prospect);
  await db`insert into outlet_assignments(outlet_id,territory_id,effective_from,actor_subject,reason) select id,${territory.id},${from},${user.id},'SAMPLE' from outlets`;
  plan = await command(context(), platform, "plans/create", {
    assigneeProfileId: person.id,
    localMonth: "2026-12",
    idempotencyKey: crypto.randomUUID(),
  });
}, 30000);
afterAll(async () => {
  await h?.close();
});

test("coverage names every authorized roster row beyond 100, including routeless prospects; setup membership is unchanged", async () => {
  const c = context();
  const names = await read(c, "lookup/outlets", {
    paginationOpts: { numItems: 100, cursor: null },
  });
  expect(names.page).toHaveLength(100);
  expect(names.isDone).toBe(false);
  const rows = await read(c, "lookup/roster", {
    territoryId: territory.id,
    asOf: now,
  });
  const setup = await roster(c, "territory", {
    territoryId: territory.id,
    asOf: now,
  });
  expect(rows).toHaveLength(102);
  expect(rows.map((/** @type {any} */ r) => r.outletId).sort()).toEqual(
    setup.map((/** @type {any} */ r) => r.outletId).sort(),
  );
  for (const store of stores) {
    expect(
      rows.find((/** @type {any} */ r) => r.outletId === store.id),
    ).toMatchObject({ outletName: store.name, outletCode: store.code });
  }
  expect(rows.every((/** @type {any} */ r) => !r.routeId)).toBe(true);
  expect(
    await read(c, "lookup/roster", { territoryId: other.id, asOf: now }),
  ).toEqual([]);
  const firstIds = new Set(names.page.map((/** @type {any} */ r) => r._id));
  const next = await read(c, "lookup/outlets", {
    paginationOpts: { numItems: 100, cursor: names.continueCursor },
  });
  expect(next.page).toHaveLength(1);
  expect(rows.every((/** @type {any} */ r) => r.outletName)).toBe(true);
  expect(firstIds.has(stores[100].id)).toBe(false);
});

test("saved plan labels survive territory changes and reads do not alter plans or assignments; current scope still gates labels", async () => {
  const c = context(),
    chosen = stores[100];
  await command(c, platform, "plans/saveOutlets", {
    planId: plan._id,
    idempotencyKey: crypto.randomUUID(),
    outlets: [
      {
        outletId: chosen.id,
        territoryId: territory.id,
        frequency: "weekly",
        preferredWeekdays: [],
        customLocalDates: [],
        priority: 1,
        expectedDurationMinutes: 30,
        requiredObjectives: [],
      },
    ],
  });
  const snapshot = async () =>
    JSON.stringify([
      await h.db`select * from coverage_plans order by id`,
      await h.db`select * from coverage_plan_outlets order by id`,
      await h.db`select * from outlet_assignments order by id`,
      await h.db`select * from coverage_audit_events order by id`,
    ]);
  const before = await snapshot();
  const detail = await read(c, "plans/detail", { planId: plan._id });
  expect(detail.outlets[0]).toMatchObject({
    outletId: chosen.id,
    outletName: chosen.name,
    outletCode: chosen.code,
  });
  await read(c, "lookup/roster", { territoryId: other.id, asOf: now });
  expect(await snapshot()).toBe(before);
  await h.db`update outlet_assignments set territory_id=${foreign.id} where outlet_id=${chosen.id}`;
  const hidden = await read(c, "lookup/roster", {
    territoryId: foreign.id,
    asOf: now,
  });
  expect(hidden).toEqual([]);
  await expect(
    read(c, "plans/detail", { planId: plan._id }),
  ).rejects.toMatchObject({ status: 403 });
});
