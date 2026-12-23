import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { startHarness } from "./harness.js";
import { createSession } from "../src/core/auth.js";
import { install as org } from "../src/domains/org/index.js";
import { install as partners } from "../src/domains/partners/index.js";
import { install as distributors } from "../src/domains/distributors/index.js";
import { install as masters } from "../src/domains/masters/index.js";

/** @type {import('./harness.js').Harness} */ let h;
/** @type {any} */ const f = {};
/** @param {string} name @param {string} role @param {string} unit */
async function person(name, role, unit) {
  const [u] =
    await h.db`insert into users(email,password_hash) values(${name + "@sp422.test"},'not-a-login') returning id`;
  const [p] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,employee_code,role,status,org_unit_id,effective_from) values(${u.id},${u.id},${name},${name + "@sp422.test"},${name.toUpperCase()},${role},'active',${unit},now()-interval '1 day') returning id`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${p.id},${unit},${role},now()-interval '1 day','sample','SP-0422 fixture')`;
  const session = await createSession(h.db, u.id, "web", null);
  return { id: p.id, userId: u.id, cookie: `sp_session=${session.token}` };
}
/** @param {string} path @param {any} [who] */
async function get(path, who = f.boss) {
  const res = await h.fetch("/api/v1/" + path, {
    headers: { cookie: who.cookie },
  });
  return { status: res.status, body: await res.json() };
}
beforeAll(async () => {
  h = await startHarness({
    installers: [org, partners, distributors, masters],
  });
  const [root] =
    await h.db`insert into org_units(organization_id,code,name,type_code,status,effective_from) values('sunpride','SUNPRIDE','Sample company','national','active','2026-01-01') returning id`;
  f.root = root.id;
  for (const n of ["A", "B"]) {
    const [u] =
      await h.db`insert into org_units(organization_id,code,name,type_code,parent_id,status,effective_from) values('sunpride',${n},${"Sample Branch " + n},'area',${root.id},'active','2026-01-01') returning id`;
    f[n] = u.id;
    await h.db`insert into org_unit_parent_edges(unit_id,parent_id,effective_from,actor_subject,reason) values(${u.id},${root.id},'2026-01-01','sample','fixture')`;
  }
  f.boss = await person("Boss", "super_admin", root.id);
  f.sales = await person("Seller", "sales", f.A);
  f.other = await person("Other", "sales", f.B);
  f.analyst = await person("Analyst", "analyst", root.id);
  for (const n of ["A", "B"]) {
    const [t] =
      await h.db`insert into territories(organization_id,code,name,status,effective_from,created_by) values('sunpride',${"T" + n},${"Sample Territory " + n},'active','2026-01-01','sample') returning id`;
    f["t" + n] = t.id;
    await h.db`insert into territory_ownerships(territory_id,org_unit_id,effective_from,actor_subject,reason) values(${t.id},${f[n]},'2026-01-01','sample','fixture')`;
    await h.db`insert into territory_salespeople(territory_id,profile_id,kind,effective_from,actor_subject,reason) values(${t.id},${n === "A" ? f.sales.id : f.other.id},'primary','2026-01-01','sample','fixture')`;
    const [r] =
      await h.db`insert into routes(organization_id,code,name,status,effective_from,created_by) values('sunpride',${"R" + n},${"Sample Route " + n},'active','2026-01-01','sample') returning id`;
    f["r" + n] = r.id;
    await h.db`insert into route_territories(route_id,territory_id,effective_from,actor_subject,reason) values(${r.id},${t.id},'2026-01-01','sample','fixture')`;
    await h.db`insert into route_salespeople(route_id,profile_id,is_primary,effective_from,actor_subject,reason) values(${r.id},${n === "A" ? f.sales.id : f.other.id},true,'2026-01-01','sample','fixture')`;
    const [g] =
      await h.db`insert into customer_groups(code,name) values(${"G" + n},${"Sample Group " + n}) returning id`;
    await h.db`insert into territory_coverage(territory_id,customer_group_id) values(${t.id},${g.id})`;
    const [o] =
      await h.db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,created_by) values('sunpride',${"O" + n},${"Sample Store " + n},'active',${f[n]},'sample') returning id`;
    // Inserting an outlet can create its initial assignment; retain it and set the route.
    await h.db`update outlet_assignments set territory_id=${t.id},route_id=${r.id} where outlet_id=${o.id} and effective_to is null`;
    if (
      !(await h.db`select 1 from outlet_assignments where outlet_id=${o.id}`)
        .length
    )
      await h.db`insert into outlet_assignments(outlet_id,territory_id,route_id,effective_from,actor_subject,reason) values(${o.id},${t.id},${r.id},'2026-01-01','sample','fixture')`;
  }
  const [team] =
    await h.db`insert into teams(code,name,org_unit_id,status,effective_from,created_by) values('TEAM','Sample Team',${f.A},'active','2026-01-01','sample') returning id`;
  f.team = team.id;
  await h.db`insert into team_memberships(team_id,profile_id,effective_from,actor_subject,reason) values(${team.id},${f.sales.id},'2026-01-01','sample','fixture')`;
  await h.db`insert into team_memberships(team_id,profile_id,effective_from,actor_subject,reason) values(${team.id},${f.other.id},now()+interval '1 day','sample','fixture')`;
  const [d] =
    await h.db`insert into registered_devices(profile_id,app,platform,inventory_tag,public_key_spki,key_id,status,org_unit_id,app_version_name) values(${f.sales.id},'field-android','android','SAMPLE-PHONE','SAMPLE-NOT-A-KEY',${"4".repeat(64)},'active',${f.A},'sample-1') returning id`;
  f.phone = d.id;
  await h.db`insert into phone_checkins(profile_id,app,key_id,unsent_count,app_version) values(${f.sales.id},'field-android',${"4".repeat(64)},0,'sample-2')`;
  for (const n of ["A", "B"])
    await h.db`insert into distributors(code,name,org_unit_id,status,source,partner_kind) values(${"AG" + n},${"Sample Agency " + n},${f[n]},'accredited','office','agency')`;
}, 30000);
afterAll(async () => {
  if (h) await h.close();
});
describe("SP-0422 authorized directory facts", () => {
  test("complete place choices retain ordinary paging and authorization", async () => {
    await h.db`insert into ph_regions(code,name) values('9900000000','SAMPLE proof region')`;
    await h.db`insert into ph_provinces(code,region_code,name,kind) values('9901000000','9900000000','SAMPLE proof province','province')`;
    await h.db`insert into ph_municipalities(code,province_code,region_code,name,kind) select '99'||lpad(n::text,8,'0'),'9901000000','9900000000','SAMPLE page place '||n,'municipality' from generate_series(1,56) n`;
    const ordinary = await get(
      "territories/places?kind=municipality&q=SAMPLE%20page",
    );
    expect(ordinary.body.options).toHaveLength(50);
    expect(ordinary.body.hasMore).toBe(true);
    const complete = await get(
      "territories/places?kind=municipality&q=SAMPLE%20page&complete=true",
    );
    expect(complete.status).toBe(200);
    expect(complete.body.options).toHaveLength(56);
    expect(complete.body.hasMore).toBe(false);
    expect(
      (
        await h.fetch(
          "/api/v1/territories/places?kind=municipality&complete=true",
        )
      ).status,
    ).toBe(401);
  });
  test("complete person history reads beyond the former 500-row bound without granting sales access", async () => {
    const p = await person("History Sample", "sales", f.A);
    await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,effective_to,actor_subject,reason)
      select ${p.id},${f.A},'sales','2024-01-01'::timestamptz+n*interval '1 day','2024-01-01'::timestamptz+(n+1)*interval '1 day','sample','SAMPLE history proof' from generate_series(0,500) n`;
    const complete = await get(`people/history?profileId=${p.id}`);
    expect(complete.status).toBe(200);
    expect(complete.body).toHaveLength(502);
    expect(
      (await get(`people/history?profileId=${p.id}`, f.sales)).status,
    ).toBe(403);
  });
  test("customer history includes changes after the former 50-entry prefix and rechecks scope", async () => {
    const [o] = await h.db`select id from outlets where code='OA'`;
    await h.db`insert into audit_logs(subject,action,entity_type,entity_id,details)
      select ${f.boss.userId},'customer.update','outlets',${o.id},jsonb_build_object('changes',jsonb_build_array(jsonb_build_object('field','customerName','label','Customer name','before','SAMPLE old '||n,'after','SAMPLE new '||n))) from generate_series(1,56) n`;
    const r = await get(`customers/${o.id}`);
    expect(r.status).toBe(200);
    expect(r.body.history).toHaveLength(56);
    expect(r.body.historyTruncated).toBe(false);
    expect((await h.fetch(`/api/v1/customers/${o.id}`)).status).toBe(401);
  });
  test("territories include separate branch, salesperson, coverage and current store count", async () => {
    const r = await get("territories/list");
    expect(r.status).toBe(200);
    const t = r.body.page.find((/** @type {any} */ r) => r._id === f.tA);
    expect(t).toMatchObject({
      branchName: "Sample Branch A",
      salespersonNames: "Seller",
      places: "Sample Group A",
      storeCount: 1,
    });
  });
  test("sales cannot see a foreign territory or its facts", async () => {
    const r = await get("territories/list", f.sales);
    expect(r.status).toBe(200);
    expect(r.body.page.map((/** @type {any} */ r) => r._id)).toEqual([f.tA]);
    expect(JSON.stringify(r.body)).not.toContain("Sample Branch B");
  });
  test("store lists say whether a city or barangay is on file, matching setup health", async () => {
    const [o] = await h.db`select id from outlets where code='OA'`;
    const read = async () =>
      (await get("outlets/list")).body.page.find(
        (/** @type {any} */ r) => r._id === o.id,
      );
    expect((await read()).hasPlace).toBe(false);
    await h.db`insert into customer_profiles(outlet_id,municipality_code,updated_by) values(${o.id},'0702217000',${f.boss.userId}) on conflict(outlet_id) do update set municipality_code=excluded.municipality_code`;
    expect((await read()).hasPlace).toBe(true);
  });
  test("routes contain their territory, branch, current salesperson and store count", async () => {
    const r = await get("territories/routes/list", f.sales);
    expect(r.status).toBe(200);
    expect(r.body.page).toHaveLength(1);
    expect(r.body.page[0]).toMatchObject({
      territoryName: "Sample Territory A",
      branchName: "Sample Branch A",
      salespersonNames: "Seller",
      storeCount: 1,
    });
  });
  test("future-only ownership and route membership are not current directory facts", async () => {
    const [futureTerritory] =
      await h.db`insert into territories(organization_id,code,name,status,effective_from,created_by) values('sunpride','FUTURE','Sample future-only territory','active','2026-01-01','sample') returning id`;
    await h.db`insert into territory_ownerships(territory_id,org_unit_id,effective_from,actor_subject,reason) values(${futureTerritory.id},${f.B},now()+interval '1 day','sample','fixture')`;
    const [futureRoute] =
      await h.db`insert into routes(organization_id,code,name,status,effective_from,created_by) values('sunpride','FUTURE','Sample future-only route','active','2026-01-01','sample') returning id`;
    await h.db`insert into route_territories(route_id,territory_id,effective_from,actor_subject,reason) values(${futureRoute.id},${f.tB},now()+interval '1 day','sample','fixture')`;
    const territories = await get("territories/list");
    expect(
      territories.body.page.find(
        (/** @type {any} */ r) => r._id === futureTerritory.id,
      ).branchName,
    ).toBeUndefined();
    const routes = await get("territories/routes/list");
    expect(
      routes.body.page.find((/** @type {any} */ r) => r._id === futureRoute.id)
        .territoryName,
    ).toBeUndefined();
  });
  test("team member counts exclude future membership and include numeric zero", async () => {
    const r = await get("org/teams/list");
    expect(r.status).toBe(200);
    expect(
      r.body.page.find((/** @type {any} */ r) => r._id === f.team).memberCount,
    ).toBe(1);
    await h.db`update team_memberships set effective_to=now() where team_id=${f.team} and profile_id=${f.sales.id}`;
    const empty = await get("org/teams/list");
    expect(
      empty.body.page.find((/** @type {any} */ r) => r._id === f.team)
        .memberCount,
    ).toBe(0);
  });
  test("phones return the reported app version, zero waiting work and its timestamp", async () => {
    const r = await get("people/devices/list");
    expect(r.status).toBe(200);
    const d = r.body.page.find(
      (/** @type {any} */ r) => r.deviceId === f.phone,
    );
    expect(d).toMatchObject({
      branchName: "Sample Branch A",
      appVersion: "sample-2",
      waitingItems: 0,
    });
    expect(d.waitingCheckedAt).toBeGreaterThan(0);
  });
  test("latest sign-in stays limited to the existing sign-in report roles", async () => {
    const r = await get("people/list");
    expect(r.status).toBe(200);
    expect(
      r.body.page.find((/** @type {any} */ r) => r._id === f.sales.id)
        .lastSignInAt,
    ).toBeGreaterThan(0);
    const a = await get("people/list", f.analyst);
    expect(a.status).toBe(200);
    expect(
      a.body.page.every((/** @type {any} */ r) => !("lastSignInAt" in r)),
    ).toBe(true);
    expect((await get("people/list", f.sales)).status).toBe(403);
  });
  test("agency list has separate code, status, branch, numeric counts and date", async () => {
    const r = await get("partners");
    expect(r.status).toBe(200);
    expect(
      r.body.rows.find((/** @type {any} */ r) => r.code === "AGA"),
    ).toMatchObject({
      name: "Sample Agency A",
      status: "accredited",
      branch_name: "Sample Branch A",
      staff_count: 0,
      store_count: 0,
    });
  });
  test("distributor pagination keeps separate facts and unauthorized callers are denied", async () => {
    const r = await get("distributors");
    expect(r.status).toBe(200);
    expect(r.body.next).toBeNull();
    expect(r.body.rows[0]).toMatchObject({
      branch: "Sample Branch A",
      staff_count: 0,
      store_count: 0,
    });
    expect(r.body.rows[0].updatedAt).toBeDefined();
    expect((await get("distributors", f.sales)).status).toBe(403);
  });
  test("secondary complete reads include every import run and correction without widening access", async () => {
    const [d] =
      await h.db`insert into distributors(code,name,org_unit_id,status,source) values('SP422-COMPLETE','SAMPLE complete imports',${f.A},'accredited','sample') returning id`;
    await h.db`insert into distributor_ingest_runs(distributor_id,source_key,payload_hash,adapter,submitted_by) select ${d.id},'SAMPLE complete file '||n,repeat('a',64),'canonical',${f.boss.id} from generate_series(1,206) n`;
    await h.db`insert into distributor_staging_lines(run_id,ordinal,raw,status,reason) select id,0,jsonb_build_object('sample',true,'invoiceNo',source_key),'mapping','SAMPLE unmapped line' from distributor_ingest_runs where distributor_id=${d.id}`;
    const normal = await get(`distributors/secondary?distributorId=${d.id}`);
    expect(normal.status).toBe(200);
    expect(normal.body.runs).toHaveLength(200);
    expect(normal.body.queue).toHaveLength(200);
    expect(normal.body.runsTruncated).toBe(true);
    expect(normal.body.queueTruncated).toBe(true);
    const all = await get(
      `distributors/secondary?distributorId=${d.id}&complete=true`,
    );
    expect(all.status).toBe(200);
    expect(all.body.runs).toHaveLength(206);
    expect(all.body.queue).toHaveLength(206);
    expect(
      new Set(all.body.runs.map((/** @type {any} */ r) => r.id)).size,
    ).toBe(206);
    expect(
      new Set(all.body.queue.map((/** @type {any} */ r) => r.id)).size,
    ).toBe(206);
    expect(all.body.runsTruncated).toBe(false);
    expect(all.body.queueTruncated).toBe(false);
    expect(all.body.next).toBeNull();
    expect(
      (
        await get(
          `distributors/secondary?distributorId=${d.id}&complete=true`,
          f.sales,
        )
      ).status,
    ).toBe(403);
  });
  test("complete store locations keep every approved verified store and its current scope", async () => {
    const rows =
      await h.db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,created_by) select 'sunpride','SP422-LOCATION-'||n,'SAMPLE verified location '||n,'active',${f.A},${f.boss.userId} from generate_series(1,56) n returning id`;
    for (const o of rows)
      await h.db`insert into outlet_pins(outlet_id,latitude,longitude,radius_meters,source,status,effective_from,proposed_by,proposed_at,verified_by,verified_at) values(${o.id},10,123,50,'office','verified',now()-interval '1 second',${f.sales.userId},now()-interval '1 second',${f.boss.userId},now())`;
    const normal = await get("masters/store-locations?limit=25", f.sales);
    expect(normal.status).toBe(200);
    expect(normal.body.rows).toHaveLength(25);
    expect(normal.body.truncated).toBe(true);
    const all = await get("masters/store-locations?complete=true", f.sales);
    expect(all.status).toBe(200);
    expect(all.body.rows).toHaveLength(56);
    expect(all.body.truncated).toBe(false);
    expect(
      all.body.rows.every(
        (/** @type {any} */ r) =>
          r.status === "active" &&
          r.located &&
          r.latitude === 10 &&
          r.longitude === 123,
      ),
    ).toBe(true);
    expect(new Set(all.body.rows.map((/** @type {any} */ r) => r.id))).toEqual(
      new Set(rows.map((/** @type {any} */ r) => r.id)),
    );
    const foreign = await get("masters/store-locations?complete=true", f.other);
    expect(foreign.status).toBe(200);
    expect(foreign.body.rows).toHaveLength(0);
    expect(foreign.body.total).toBe(0);
    expect(
      (await h.fetch("/api/v1/masters/store-locations?complete=true")).status,
    ).toBe(401);
  });
});
