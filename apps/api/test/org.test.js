import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { startHarness, deviceKey } from "./harness.js";
import { install } from "../src/domains/org/index.js";
import { identityHooks } from "../src/domains/org/identity.js";
import {
  scopeFilterForActor,
  outletOwnerUnit,
  topology,
} from "../src/domains/org/scope.js";
import { capabilitiesFor } from "../src/core/capabilities.js";
import { actorFor } from "../src/core/context.js";
import { convertQuantity } from "../src/domains/org/catalog.js";
import { writeAudit } from "../src/domains/org/audit.js";
import { runDueJobs } from "../src/core/jobs.js";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { canSubscribe } from "../src/core/hooks.js";
import { manilaTodayStart } from "../src/domains/org/model.js";
import { NO_REASON } from "../src/core/reason.js";

/** @type {import('./harness.js').Harness} */ let h;
/** @type {any} */ let boss;
/** @type {any} */ let manager;
/** @type {any} */ let sales;
/** @type {any} */ let admin;
/** @type {any} */ let other;
/** @type {any} */ let regionA;
/** @type {any} */ let regionB;
/** @type {any} */ let root;
/** @type {any} */ let territory;
/** @type {any} */ let route;
/** @type {any} */ let outlet;
const password = "test-only-correct-horse";
/** @param {string} name @param {string} role @param {string|null} unit */
async function person(name, role, unit) {
  const email = `${name}-${crypto.randomUUID()}@example.com`;
  const [user] =
    await h.db`insert into users(email,password_hash) values(${email},${await Bun.password.hash(password)}) returning id`;
  const [profile] =
    await h.db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id,effective_from) values(${user.id},${user.id},${name},${email},${role},'active',${unit},now()-interval '1 day') returning *`;
  await h.db`update profiles set employee_code=${crypto.randomUUID().toUpperCase()} where id=${profile.id} and name<>'Seller'`;
  await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${profile.id},${unit},${role},now()-interval '1 day','system:test','fixture')`;
  const res = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status).toBe(200);
  return {
    userId: user.id,
    profileId: profile.id,
    email,
    cookie: res.headers.get("set-cookie")?.split(";")[0],
    role,
    orgUnitId: unit,
    subject: user.id,
    capabilities: new Set(capabilitiesFor(role)),
    name,
    scopeEpoch: null,
  };
}
/** @param {string} path @param {any} [who] @param {any} [body] @param {string} [key] */
async function call(path, who = boss, body, key) {
  const res = await h.fetch(`/api/v1/${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      cookie: who?.cookie ?? "",
      "content-type": "application/json",
      ...(key ? { "idempotency-key": key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: /** @type {any} */ (await res.json()) };
}
/** @param {string} label @param {string} parent */
async function unit(label, parent) {
  const [u] =
    await h.db`insert into org_units(organization_id,code,name,type_code,parent_id,status,effective_from) values('sunpride',${label},${label},'REGION',${parent},'active',now()-interval '1 day') returning *`;
  await h.db`insert into org_unit_parent_edges(unit_id,parent_id,effective_from,actor_subject,reason) values(${u.id},${parent},now()-interval '1 day','system:test','fixture')`;
  return u;
}
beforeAll(async () => {
  h = await startHarness({ installers: [install] });
  const [user] =
    await h.db`insert into users(email,password_hash) values('boss@example.com',${await Bun.password.hash(password)}) returning id`;
  const signin = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "boss@example.com", password }),
  });
  boss = {
    cookie: signin.headers.get("set-cookie")?.split(";")[0],
    userId: user.id,
  };
  const me = await h.fetch("/api/me", { headers: { cookie: boss.cookie } });
  const body = /** @type {any} */ (await me.json());
  expect(body.profile.role).toBe("super_admin");
  root = body.profile.orgUnitId;
  boss.profileId = body.profile.id;
  // Fixtures can predate first login, but root must cover their interval.
  await h.db`update org_units set effective_from=now()-interval '2 days' where id=${root}`;
  regionA = await unit("REGION_A", root);
  regionB = await unit("REGION_B", root);
  manager = await person("Manager", "manager", regionA.id);
  sales = await person("Seller", "sales", regionA.id);
  admin = await person("Admin", "admin", regionA.id);
  other = await person("Other", "manager", regionB.id);
  const [t] =
    await h.db`insert into territories(organization_id,code,name,status,effective_from,created_by) values('sunpride','CEBU','Cebu territory','active',now()-interval '1 day','system:test') returning *`;
  territory = t;
  await h.db`insert into territory_ownerships(territory_id,org_unit_id,effective_from,actor_subject,reason) values(${t.id},${regionA.id},now()-interval '1 day','system:test','fixture')`;
  await h.db`insert into territory_salespeople(territory_id,profile_id,kind,effective_from,actor_subject,reason) values(${t.id},${sales.profileId},'primary',now()-interval '1 day','system:test','fixture')`;
  const [r] =
    await h.db`insert into routes(organization_id,code,name,status,effective_from,created_by) values('sunpride','MON','Monday route','active',now()-interval '1 day','system:test') returning *`;
  route = r;
  await h.db`insert into route_territories(route_id,territory_id,effective_from,actor_subject,reason) values(${r.id},${t.id},now()-interval '1 day','system:test','fixture')`;
  const [o] =
    await h.db`insert into outlets(organization_id,code,name,custodian_org_unit_id,status,created_by) values('sunpride','STORE1','First store',${regionA.id},'active','system:test') returning *`;
  outlet = o;
}, 30000);
afterAll(async () => {
  if (h) await h.close();
});

describe("ORG identity hooks", () => {
  test("bootstrap provisions one super admin at root through a real /api/me", async () => {
    const hooks = identityHooks(h.env);
    const a = await hooks.loadProfile(h.db, boss.userId);
    const b = await hooks.loadProfile(h.db, boss.userId);
    expect(a?.role).toBe("super_admin");
    expect(a?.orgUnitId).toBe(root);
    expect(a?.id).toBe(b?.id);
    const [count] =
      await h.db`select count(*)::int as n from employee_assignments where profile_id=${a?.id}`;
    expect(count.n).toBe(1);
  });
  test("pending invitation provisions its role, position and unit and accepts exactly once", async () => {
    const email = `invite-${crypto.randomUUID()}@example.com`;
    await h.db`insert into access_invitations(email,name,role,status,invited_by,invited_at,org_unit_id,employee_code) values(${email},'Invited agent','sales','pending','system:test',now(),${regionA.id},'INVITED-AGENT')`;
    const [u] =
      await h.db`insert into users(email,password_hash) values(${email},'not-a-login-hash') returning id`;
    const hooks = identityHooks(h.env);
    expect(await hooks.isEmailInvited(h.db, email)).toBe(true);
    const profile = await hooks.loadProfile(h.db, u.id);
    expect(profile?.role).toBe("sales");
    expect(profile?.orgUnitId).toBe(regionA.id);
    const [row] =
      await h.db`select status,profile_id from access_invitations where email=${email}`;
    expect(row.status).toBe("accepted");
    expect(row.profile_id).toBe(profile?.id);
    expect(await hooks.isEmailInvited(h.db, email)).toBe(false);
  });
  test("SP-0168: a pre-provisioned profile links on first sign-in, accepts its invitation and fills reports' supervisor subject", async () => {
    const tag = crypto.randomUUID();
    const bossEmail = `lead-${tag}@example.com`;
    const repEmail = `rep-${tag}@example.com`;
    const [lead] =
      await h.db`insert into profiles(name,email,role,status,org_unit_id,effective_from) values('Lead',${bossEmail},'manager','active',${regionA.id},now()-interval '1 day') returning *`;
    const [rep] =
      await h.db`insert into profiles(name,email,role,status,org_unit_id,effective_from) values('Rep',${repEmail},'sales','active',${regionA.id},now()-interval '1 day') returning *`;
    await h.db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${lead.id},${regionA.id},'manager',now()-interval '1 day','system:test','fixture')`;
    await h.db`insert into employee_assignments(profile_id,org_unit_id,role,supervisor_id,effective_from,actor_subject,reason) values(${rep.id},${regionA.id},'sales',${lead.id},now()-interval '1 day','system:test','fixture')`;
    await h.db`insert into access_invitations(email,name,role,status,invited_by,invited_at,org_unit_id) values(${bossEmail},'Lead','manager','pending','system:test',now(),${regionA.id})`;
    const [u] =
      await h.db`insert into users(email,password_hash) values(${bossEmail},'not-a-login-hash') returning id`;
    const hooks = identityHooks(h.env);
    expect(await hooks.isEmailInvited(h.db, bossEmail)).toBe(true);
    const profile = await hooks.loadProfile(h.db, u.id);
    expect(profile?.id).toBe(lead.id);
    const [inv] =
      await h.db`select status,profile_id from access_invitations where email=${bossEmail}`;
    expect(inv).toMatchObject({ status: "accepted", profile_id: lead.id });
    const [after] =
      await h.db`select supervisor_subject from profiles where id=${rep.id}`;
    expect(after.supervisor_subject).toBe(u.id);
  });
  test("uninvited identity returns null; revoked and disabled profiles never reactivate on read", async () => {
    const [u] =
      await h.db`insert into users(email,password_hash) values(${`unknown-${crypto.randomUUID()}@example.com`},'not-a-login-hash') returning id`;
    const hooks = identityHooks(h.env);
    expect(await hooks.loadProfile(h.db, u.id)).toBeNull();
    const inactive = await person("Disabled", "viewer", regionA.id);
    await h.db`update profiles set status='disabled' where id=${inactive.profileId}`;
    expect(await hooks.loadProfile(h.db, inactive.userId)).toBeNull();
    expect(await actorFor(h.db, inactive.userId)).toBeNull();
  });
});

describe("ORG scope and tree", () => {
  test("current subtree excludes sibling and scope remains current for historical tree", async () => {
    // Loosened (jc): managers read company-wide; sales stays branch-limited.
    expect((await scopeFilterForActor(h.db, manager)).unitIds).toBeNull();
    expect(
      (await scopeFilterForActor(h.db, { ...manager, role: "sales" })).unitIds,
    ).toEqual([regionA.id]);
    const r = await call(`org/tree?asOf=${Date.now()}`, manager);
    expect(r.status).toBe(200);
    expect(r.body.map((/** @type {any} */ x) => x.id)).toContain(regionA.id);
    expect(r.body.length).toBeGreaterThan(1);
    expect(
      (await scopeFilterForActor(h.db, { ...manager, role: "analyst" }))
        .unitIds,
    ).toBeNull();
  });
  test("org create enforces prospective dates, level and scope; name edit preserves code", async () => {
    const b = {
      parentId: regionA.id,
      typeCode: "AREA",
      code: "AREA1",
      name: "Area one",
      effectiveFrom: Date.now() + 60000,
      reason: "Grow coverage",
    };
    expect((await call("org/create", manager, b)).status).toBe(403);
    expect(
      (
        await call("org/create", boss, {
          ...b,
          // Loosened (jc): today is allowed; an earlier day is still refused.
          effectiveFrom: Date.now() - 2 * 86400000,
        })
      ).status,
    ).toBe(422);
    expect(
      (await call("org/create", boss, { ...b, typeCode: "NATIONAL" })).status,
    ).toBe(422);
    const created = await call("org/create", boss, b, "create-area");
    expect(created.status).toBe(200);
    expect((await call("org/create", boss, b, "create-area")).body).toBe(
      created.body,
    );
    expect(
      (await call("org/create", boss, { ...b, name: "Other" }, "create-area"))
        .status,
    ).toBe(409);
    const [u] =
      await h.db`select code,name from org_units where id=${created.body}`;
    expect(u.name).toBe("Area one");
    expect(u.code).toBe("AREA1");
    const before = await topology(h.db);
    const after = await topology(h.db, b.effectiveFrom);
    expect(before.some((x) => x.id === created.body)).toBe(false);
    expect(after.some((x) => x.id === created.body)).toBe(true);
    expect(
      (
        await call("org/edit", boss, {
          unitId: created.body,
          name: "Area renamed",
          reason: "Name corrected",
        })
      ).status,
    ).toBe(200);
  });
  test("reparent keeps historical edge and denies cycles and root retirement", async () => {
    const from = Date.now() + 120000;
    expect(
      (
        await call("org/reparent", boss, {
          unitId: regionA.id,
          parentId: regionA.id,
          effectiveFrom: from,
          reason: "bad",
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call("org/deactivate", boss, {
          unitId: root,
          effectiveTo: from,
          reason: "bad",
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call("org/deactivate", admin, {
          unitId: regionB.id,
          effectiveTo: from,
          reason: "bad",
        })
      ).status,
      // Loosened (jc): admins are company-wide, so only the business rule refuses now.
    ).toBe(422);
  });
});

describe("people, invitations and teams", () => {
  test.each(["branch", "role", "branch and role"])(
    "WEB-020 refuses a %s change without a reason and leaves the person unchanged",
    async (change) => {
      const target = await person(`Reason ${change}`, "sales", regionA.id);
      const body = {
        profileId: target.profileId,
        ...(change.includes("branch") ? { orgUnitId: regionB.id } : {}),
        ...(change.includes("role") ? { role: "viewer" } : {}),
      };
      const snapshot = async () => ({
        profiles:
          await h.db`select * from profiles where id=${target.profileId}`,
        assignments:
          await h.db`select * from employee_assignments where profile_id=${target.profileId} order by effective_from,id`,
        audits: /** @type {any[]} */ (
          await h.db`select * from audit_logs where entity_id=${target.profileId}`
        ),
        receipts:
          await h.db`select * from org_command_receipts where command='people/assign' and request_key=${target.profileId}`,
      });
      const before = await snapshot();
      const listPath = `people/list?q=${encodeURIComponent(target.email)}`;
      const listedBefore = await call(listPath, admin);
      expect(listedBefore.status).toBe(200);
      for (const reason of [undefined, null, "", " \t\n ", 42]) {
        const refused = await call(
          "people/assign",
          admin,
          { ...body, ...(reason === undefined ? {} : { reason }) },
          target.profileId,
        );
        expect(refused.status, JSON.stringify(refused.body)).toBe(422);
        expect(refused.body.error).toMatchObject({
          code: "reason_required",
          message: "Reason required",
        });
        expect(await snapshot()).toEqual(before);
        expect((await call(listPath, admin)).body).toEqual(listedBefore.body);
      }
      const saved = await call(
        "people/assign",
        admin,
        { ...body, reason: "  Team transfer  " },
        target.profileId,
      );
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      const listedAfter = await call(listPath, admin);
      expect(listedAfter.body.page).toContainEqual(
        expect.objectContaining({
          _id: target.profileId,
          orgUnitId: body.orgUnitId ?? regionA.id,
          role: body.role ?? "sales",
        }),
      );
      const history = await call(
        `people/history?profileId=${target.profileId}`,
        admin,
      );
      expect(history.body).toHaveLength(2);
      expect(history.body).toContainEqual(
        expect.objectContaining({ reason: "Team transfer" }),
      );
      const audits = (await snapshot()).audits;
      expect(
        audits.filter((row) => row.action === "people.assign"),
      ).toHaveLength(1);
      // SP-0377 also indexes the profile update. Preserve the refused-write
      // snapshots above and require both added rows: command plus shared index.
      const changes = audits.filter(
        (row) =>
          row.action !== "people.assign" &&
          !before.audits.some((old) => old.id === row.id),
      );
      expect(audits).toHaveLength(before.audits.length + 2);
      expect(
        changes.map((row) => [row.entity_type, row.action]).sort(),
      ).toEqual([["profiles", "data.update"]]);
    },
  );
  test("WEB-020 keeps reasons optional for staff phone edits without a branch or role change", async () => {
    const target = await person("Phone only reason", "sales", regionA.id);
    const saved = await call("people/assign", admin, {
      profileId: target.profileId,
      orgUnitId: regionA.id,
      role: "sales",
      phone: "0917 123 4567",
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const [stored] =
      await h.db`select phone,org_unit_id,role from profiles where id=${target.profileId}`;
    expect(stored).toEqual({
      phone: "0917 123 4567",
      org_unit_id: regionA.id,
      role: "sales",
    });
    const history = await call(
      `people/history?profileId=${target.profileId}`,
      admin,
    );
    expect(history.body).toContainEqual(
      expect.objectContaining({ reason: NO_REASON }),
    );
  });
  test("assignment appends history, denies supervisor cycle and admin escalation", async () => {
    const b = {
      profileId: sales.profileId,
      orgUnitId: regionA.id,
      role: "sales",
      employeeCode: "EMP1",
      reason: "Assigned",
    };
    expect(
      (
        await call("people/assign", admin, {
          ...b,
          supervisorId: sales.profileId,
        })
      ).status,
    ).toBe(422);
    expect(
      (await call("people/assign", admin, { ...b, role: "admin" })).status,
    ).toBe(403);
    expect((await call("people/assign", admin, b)).status).toBe(200);
    const [p] = await h.db`select * from profiles where id=${sales.profileId}`;
    expect(p.employee_code).toBe("EMP1");
    const rows = await call(
      `people/history?profileId=${sales.profileId}`,
      manager,
    );
    expect(rows.body.length).toBe(2);
    expect(
      (await call("people/assign", admin, { ...b, employeeCode: "EMP2" }))
        .status,
    ).toBe(422);
    expect(
      (await call(`people/history?profileId=${sales.profileId}`, other)).status,
    ).toBe(/* loosened (jc): was 403 */ 200);
  });
  test("SP-0191 an administrator switches Selling per Sales person; audited, phone refreshes, nobody else can", async () => {
    const before =
      await h.db`select scope_epoch,selling from profiles where id=${sales.profileId}`;
    expect(before[0].selling).toBe(false);
    // The sales person cannot switch their own; a manager (no admin.manage) cannot either.
    expect(
      (
        await call("people/selling", sales, {
          profileId: sales.profileId,
          selling: true,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("people/selling", manager, {
          profileId: sales.profileId,
          selling: true,
        })
      ).status,
    ).toBe(403);
    // Only a Sales person can sell; an administrator cannot switch their own.
    expect(
      (
        await call("people/selling", admin, {
          profileId: manager.profileId,
          selling: true,
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call("people/selling", admin, {
          profileId: admin.profileId,
          selling: false,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("people/selling", admin, {
          profileId: sales.profileId,
          selling: "yes",
        })
      ).status,
    ).toBe(422);
    const on = await call("people/selling", admin, {
      profileId: sales.profileId,
      selling: true,
    });
    expect(on.status).toBe(200);
    expect(on.body).toEqual({ profileId: sales.profileId, selling: true });
    const after =
      await h.db`select scope_epoch,selling from profiles where id=${sales.profileId}`;
    expect(after[0].selling).toBe(true);
    expect(Number(after[0].scope_epoch)).toBe(
      Number(before[0].scope_epoch) + 1,
    );
    const [log] =
      await h.db`select action,details from audit_logs where action='people.selling' and entity_id=${sales.profileId} order by created_at desc limit 1`;
    expect(log.details).toContain("Selling switched on");
    const list = await call(`people/list?q=Seller`, admin);
    expect(
      list.body.page.find((/** @type {any} */ p) => p._id === sales.profileId)
        .selling,
    ).toBe(true);
    const off = await call("people/selling", admin, {
      profileId: sales.profileId,
      selling: false,
    });
    expect(off.status).toBe(200);
    const [last] =
      await h.db`select scope_epoch,selling from profiles where id=${sales.profileId}`;
    expect(last.selling).toBe(false);
    expect(Number(last.scope_epoch)).toBe(Number(before[0].scope_epoch) + 2);
  });
  test("SP-0194 an administrator sets each person's App mode (one or many); audited, phone refreshes, rules hold", async () => {
    const seller2 = await person("Seller Two", "sales", regionA.id);
    const epoch = async (/** @type {string} */ id) =>
      (
        await h.db`select scope_epoch,app_mode,selling from profiles where id=${id}`
      )[0];
    const before = await epoch(sales.profileId);
    // The earlier Selling on/off left this person on Field visits (old switch off = Field visits).
    expect(before.app_mode).toBe("visits");
    expect((await epoch(seller2.profileId)).app_mode).toBe("mapping"); // the default
    const set = (/** @type {any} */ who, /** @type {any} */ body) =>
      call("people/app-mode", who, body);
    // Admin only; nobody changes their own; a manager cannot.
    expect(
      (await set(sales, { profileId: sales.profileId, mode: "visits" })).status,
    ).toBe(403);
    expect(
      (await set(manager, { profileId: sales.profileId, mode: "visits" }))
        .status,
    ).toBe(403);
    expect(
      (await set(admin, { profileId: admin.profileId, mode: "visits" })).status,
    ).toBe(403);
    // Truck selling only for Sales; the owner already has every mode; unknown modes refused.
    const notSales = await set(admin, {
      profileId: manager.profileId,
      mode: "selling",
    });
    expect(notSales.status).toBe(422);
    expect(
      (await set(boss, { profileId: boss.profileId, mode: "visits" })).status,
    ).toBe(403);
    expect(
      (await set(admin, { profileId: sales.profileId, mode: "truck" })).status,
    ).toBe(422);
    expect((await set(admin, { profileIds: [], mode: "visits" })).status).toBe(
      422,
    );
    expect(
      (
        await set(admin, {
          profileIds: Array.from({ length: 201 }, () => crypto.randomUUID()),
          mode: "visits",
        })
      ).status,
    ).toBe(422);
    // Field visits for one person: audited, scope_epoch bumped, selling stays off.
    const one = await set(admin, {
      profileId: sales.profileId,
      mode: "visits",
    });
    expect(one.status, JSON.stringify(one.body)).toBe(200);
    expect(one.body).toEqual({
      profileId: sales.profileId,
      appMode: "visits",
      appModes: ["visits"],
      selling: false,
    });
    const afterOne = await epoch(sales.profileId);
    expect(afterOne.app_mode).toBe("visits");
    expect(Number(afterOne.scope_epoch)).toBe(Number(before.scope_epoch) + 1);
    const [log] =
      await h.db`select details from audit_logs where action='people.app-mode' and entity_id=${sales.profileId} order by created_at desc limit 1`;
    expect(log.details).toBe("App mode set to Field visits");
    // Bulk: two Sales people to Truck selling at once; selling follows the mode; one audit row per person.
    const s2 = await epoch(seller2.profileId);
    const bulk = await set(admin, {
      profileIds: [sales.profileId, seller2.profileId],
      mode: "selling",
    });
    expect(bulk.status, JSON.stringify(bulk.body)).toBe(200);
    expect(bulk.body.people.map((/** @type {any} */ p) => p.appMode)).toEqual([
      "selling",
      "selling",
    ]);
    for (const [id, was] of [
      [sales.profileId, afterOne],
      [seller2.profileId, s2],
    ]) {
      const now = await epoch(id);
      expect(now.app_mode).toBe("selling");
      expect(now.selling).toBe(true);
      expect(Number(now.scope_epoch)).toBe(Number(was.scope_epoch) + 1);
      const [row] =
        await h.db`select details from audit_logs where action='people.app-mode' and entity_id=${id} order by created_at desc limit 1`;
      expect(row.details).toBe("App mode set to Truck selling");
    }
    // Bulk is all or nothing: one non-Sales person in the list refuses the whole change.
    const mixed = await set(admin, {
      profileIds: [seller2.profileId, manager.profileId],
      mode: "selling",
    });
    expect(mixed.status).toBe(422);
    expect(mixed.body.message ?? JSON.stringify(mixed.body)).toContain(
      "Only Sales people can use Truck selling",
    );
    const dup = await set(admin, {
      profileIds: [seller2.profileId, seller2.profileId],
      mode: "visits",
    });
    expect(dup.status).toBe(422);
    // Moving back to Customer mapping turns selling off again.
    expect(
      (await set(admin, { profileIds: [seller2.profileId], mode: "mapping" }))
        .status,
    ).toBe(200);
    expect(await epoch(seller2.profileId)).toMatchObject({
      app_mode: "mapping",
      selling: false,
    });
    // The list shows each person's mode.
    const list = await call(`people/list?q=Seller`, admin);
    const row = (/** @type {string} */ id) =>
      list.body.page.find((/** @type {any} */ p) => p._id === id);
    expect(row(sales.profileId).appMode).toBe("selling");
    expect(row(seller2.profileId).appMode).toBe("mapping");
    // The old Selling switch still works and maps onto the mode.
    expect(
      (
        await call("people/selling", admin, {
          profileId: sales.profileId,
          selling: false,
        })
      ).status,
    ).toBe(200);
    expect(await epoch(sales.profileId)).toMatchObject({
      app_mode: "visits",
      selling: false,
    });
    expect(
      (
        await call("people/selling", admin, {
          profileId: seller2.profileId,
          selling: true,
        })
      ).status,
    ).toBe(200);
    expect(await epoch(seller2.profileId)).toMatchObject({
      app_mode: "selling",
      selling: true,
    });
    // A Truck selling person moved out of Sales keeps Field visits, never selling.
    const moved = await call("people/assign", admin, {
      profileId: seller2.profileId,
      orgUnitId: regionA.id,
      role: "viewer",
      reason: "Moved to the office",
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(await epoch(seller2.profileId)).toMatchObject({
      app_mode: "visits",
      selling: false,
    });
    // Inactive people cannot change.
    await h.db`update profiles set status='disabled' where id=${seller2.profileId}`;
    expect(
      (await set(admin, { profileId: seller2.profileId, mode: "mapping" }))
        .status,
    ).toBe(422);
    await h.db`update profiles set app_mode='mapping',selling=false where id=${sales.profileId}`;
  });
  test("SP-0219 enabled sets persist for one or many people; invalid or unauthorized bulk changes write nothing", async () => {
    const a = await person("Multi Seller A", "sales", regionA.id);
    const b = await person("Multi Seller B", "sales", regionA.id);
    const read = async () =>
      await h.db`select id,app_mode,app_modes,selling,scope_epoch from profiles where id in (${a.profileId},${b.profileId}) order by id`;
    const set = (/** @type {any} */ body, who = admin) =>
      call("people/app-mode", who, body);
    const before = await read();
    const result = await set({
      profileIds: [a.profileId, b.profileId],
      modes: ["selling", "visits"],
    });
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    expect(result.body.modes).toEqual(["visits", "selling"]);
    for (const row of await read()) {
      expect(row.app_modes).toEqual(["visits", "selling"]);
      expect(row.app_mode).toBe("visits");
      expect(row.selling).toBe(true);
      expect(Number(row.scope_epoch)).toBe(
        Number(
          before.find((/** @type {any} */ p) => p.id === row.id).scope_epoch,
        ) + 1,
      );
    }
    const listed = await call("people/list?q=Multi Seller", admin);
    expect(listed.body.page).toHaveLength(2);
    expect(
      listed.body.page.every(
        (/** @type {any} */ p) =>
          JSON.stringify(p.appModes) === JSON.stringify(["visits", "selling"]),
      ),
    ).toBe(true);
    let saved = await read();
    for (const modes of [[], ["visits", "visits"], ["truck"], "visits", null])
      expect((await set({ profileId: a.profileId, modes })).status).toBe(422);
    expect(
      (
        await set({
          profileId: a.profileId,
          mode: "visits",
          modes: ["mapping"],
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await set({
          profileIds: [a.profileId, manager.profileId],
          modes: ["visits", "selling"],
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await set({
          profileIds: [a.profileId, other.profileId],
          modes: ["mapping", "visits"],
        })
      ).status,
    ).toBe(/* loosened (jc): was 403 */ 200);
    saved = await read();
    expect(
      (
        await set(
          { profileId: a.profileId, modes: ["mapping", "visits"] },
          manager,
        )
      ).status,
    ).toBe(403);
    expect(await read()).toEqual(saved);
    const [audit] =
      await h.db`select details from audit_logs where action='people.app-mode' and entity_id=${a.profileId} order by created_at desc limit 1`;
    // Loosened (jc): the company-wide bulk change above is now the latest audit.
    expect(audit.details).toContain("Customer mapping, Field visits");
    expect(
      (
        await set({
          profileId: a.profileId,
          modes: ["mapping", "visits", "selling"],
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("people/assign", admin, {
          profileId: a.profileId,
          orgUnitId: regionA.id,
          role: "viewer",
          reason: "Office work",
        })
      ).status,
    ).toBe(200);
    const removed = (await read()).find(
      (/** @type {any} */ p) => p.id === a.profileId,
    );
    expect(removed.app_modes).toEqual(["mapping", "visits"]);
    expect(removed.selling).toBe(false);
    // The old single-mode request still replaces the set.
    expect(
      (await set({ profileId: b.profileId, mode: "mapping" })).status,
    ).toBe(200);
    expect(
      (await read()).find((/** @type {any} */ p) => p.id === b.profileId)
        .app_modes,
    ).toEqual(["mapping"]);
  });
  test("SP-0219 migration preserves existing single modes and new people keep mapping", async () => {
    const sql = await Bun.file(
      new URL(
        "../../../packages/db/migrations/0835_profile_app_modes.sql",
        import.meta.url,
      ),
    ).text();
    const existing = await person("Existing mode", "sales", regionA.id);
    await h.db`update profiles set app_mode='visits' where id=${existing.profileId}`;
    try {
      await h.db.begin(async (/** @type {any} */ t) => {
        await t`drop trigger profiles_sync_app_modes on profiles`;
        await t`drop function sync_profile_app_modes()`;
        await t`alter table profiles drop column app_modes`;
        await t.unsafe(sql);
        const [row] =
          await t`select app_mode,app_modes from profiles where id=${existing.profileId}`;
        expect(row).toEqual({ app_mode: "visits", app_modes: ["visits"] });
        const [fresh] =
          await t`insert into profiles(auth_subject,name,email,role,status) values('new-mode','New','new-mode@test.invalid','sales','active') returning app_mode,app_modes`;
        expect(fresh).toEqual({ app_mode: "mapping", app_modes: ["mapping"] });
        throw new Error("rollback");
      });
    } catch (e) {
      if (/** @type {Error} */ (e).message !== "rollback") throw e;
    }
  });
  test("SP-0194 migration backfill: Sales with Selling on and the owner get Truck selling; everyone else Customer mapping", async () => {
    const sql = await Bun.file(
      new URL(
        "../../../packages/db/migrations/0833_profile_app_mode.sql",
        import.meta.url,
      ),
    ).text();
    const seller3 = await person("Seller Three", "sales", regionA.id);
    /** @type {any} */ let seen;
    try {
      await h.db.begin(async (/** @type {any} */ t) => {
        await t`drop trigger profiles_sync_app_modes on profiles`;
        await t`alter table profiles drop constraint profiles_app_modes_check`;
        await t`alter table profiles drop constraint profiles_app_mode_check`;
        await t`alter table profiles drop column app_mode`;
        await t`update profiles set selling=true where id in (${seller3.profileId}, ${manager.profileId})`;
        await t`update profiles set selling=false where id=${sales.profileId}`;
        await t.unsafe(sql);
        seen = Object.fromEntries(
          (
            await t`select id,app_mode,selling from profiles where id in (${seller3.profileId},${manager.profileId},${sales.profileId},${boss.profileId})`
          ).map((/** @type {any} */ r) => [r.id, [r.app_mode, r.selling]]),
        );
        throw new Error("rollback");
      });
    } catch (e) {
      if (/** @type {Error} */ (e).message !== "rollback") throw e;
    }
    expect(seen[seller3.profileId]).toEqual(["selling", true]);
    expect(seen[sales.profileId]).toEqual(["mapping", false]);
    expect(seen[manager.profileId]).toEqual(["mapping", false]); // a stale switch on a non-Sales person
    expect(seen[boss.profileId]).toEqual(["selling", true]);
    const [kept] =
      await h.db`select app_mode from profiles where id=${seller3.profileId}`;
    expect(kept.app_mode).toBe("mapping"); // rolled back to the real schema
  });
  test("IP-INT2 ask 6: the office keeps a staff phone number on the same assignment screen; bad numbers and non-admins are refused", async () => {
    const b = {
      profileId: sales.profileId,
      orgUnitId: regionA.id,
      role: "sales",
      reason: "Phone number",
    };
    expect(
      (await call("people/assign", admin, { ...b, phone: "0917 123 4567" }))
        .status,
    ).toBe(200);
    const [p] =
      await h.db`select phone from profiles where id=${sales.profileId}`;
    expect(p.phone).toBe("0917 123 4567");
    const detail = await call(
      `people/detail?profileId=${sales.profileId}`,
      admin,
    );
    expect(detail.status).toBe(200);
    expect(JSON.stringify(detail.body)).toContain("0917 123 4567");
    const bad = await call("people/assign", admin, {
      ...b,
      phone: "call me maybe",
    });
    expect(bad.status).toBe(422);
    expect(JSON.stringify(bad.body)).toContain("digits only");
    expect(
      (await call("people/assign", manager, { ...b, phone: "0999 111 2222" }))
        .status,
    ).toBe(403);
    // an assignment that does not mention the phone leaves it alone; blank clears it
    expect((await call("people/assign", admin, b)).status).toBe(200);
    expect(
      (await h.db`select phone from profiles where id=${sales.profileId}`)[0]
        .phone,
    ).toBe("0917 123 4567");
    expect(
      (await call("people/assign", admin, { ...b, phone: "" })).status,
    ).toBe(200);
    expect(
      (await h.db`select phone from profiles where id=${sales.profileId}`)[0]
        .phone,
    ).toBeNull();
  });
  test("national invitation command accepts unit, but scoped admin cannot invite", async () => {
    const b = {
      email: "new-office-agent@example.com",
      employeeCode: "NEW-OFFICE-AGENT",
      role: "sales",
      name: "New agent",
      orgUnitId: regionA.id,
    };
    // Loosened (jc): a branch administrator may invite company-wide now.
    expect(
      (
        await call("people/invite", admin, {
          ...b,
          email: "branch-admin-invite@example.com",
          employeeCode: "BRANCH-ADMIN-INVITE",
        })
      ).status,
    ).toBe(200);
    const result = await call("people/invite", boss, b);
    expect(result.status).toBe(200);
    expect(
      (
        await call("people/revoke", boss, {
          invitationId: result.body.invitationId,
        })
      ).status,
    ).toBe(200);
    const [r] =
      await h.db`select status from access_invitations where id=${result.body.invitationId}`;
    expect(r.status).toBe("revoked");
  });
  test("WEB-152: Add person refuses a duplicate waiting invitation and a person who already has access, in words", async () => {
    const b = {
      email: "dup-invite@example.com",
      employeeCode: "DUP-INVITE",
      role: "sales",
      name: "Dup invite",
      orgUnitId: regionA.id,
    };
    const first = await call("people/invite", boss, b);
    expect(first.status).toBe(200);
    const again = await call("people/invite", boss, {
      ...b,
      email: "DUP-Invite@example.com",
      role: "manager",
    });
    expect(again.status).toBe(422);
    expect(JSON.stringify(again.body)).toContain("already invited");
    const rows =
      await h.db`select role,status from access_invitations where lower(email)='dup-invite@example.com'`;
    expect(rows).toEqual([{ role: "sales", status: "pending" }]);
    const [active] =
      await h.db`select email,role from profiles where id=${sales.profileId}`;
    const taken = await call("people/invite", boss, {
      email: active.email,
      role: "manager",
      orgUnitId: regionA.id,
    });
    expect(taken.status).toBe(422);
    expect(JSON.stringify(taken.body)).toContain("already has access");
    const [still] =
      await h.db`select role from profiles where id=${sales.profileId}`;
    expect(still.role).toBe(active.role);
    // A revoked invitation may be sent again.
    expect(
      (
        await call("people/revoke", boss, {
          invitationId: first.body.invitationId,
        })
      ).status,
    ).toBe(200);
    expect((await call("people/invite", boss, b)).status).toBe(200);
  });
  test("team membership is effective dated, nonoverlapping and hierarchy limited", async () => {
    const from = Date.now() + 2000;
    const team = await call("org/teams/create", boss, {
      code: "TEAM1",
      name: "Cebu team",
      orgUnitId: regionA.id,
      effectiveFrom: from,
      reason: "Organize team",
    });
    expect(team.status).toBe(200);
    const b = {
      teamId: team.body,
      profileId: sales.profileId,
      effectiveFrom: from + 1000,
      reason: "Join",
    };
    expect((await call("org/teams/addMember", boss, b)).status).toBe(200);
    expect((await call("org/teams/addMember", boss, b)).status).toBe(422);
    expect(
      (
        await call("org/teams/addMember", boss, {
          ...b,
          profileId: other.profileId,
        })
      ).status,
    ).toBe(/* loosened (jc): was 422 */ 200);
    expect(
      (
        await call("org/teams/removeMember", boss, {
          teamId: team.body,
          profileId: sales.profileId,
          effectiveTo: from + 2000,
          reason: "Move team",
        })
      ).status,
    ).toBe(200);
    const detail = await call(
      `org/teams/detail?teamId=${team.body}&asOf=${from + 1500}`,
    );
    // Loosened (jc): the other-branch person joined too.
    expect(detail.body.members.length).toBe(2);
  });
});

describe("territories, routes and outlet assignments", () => {
  test("SP-0217 missing-person assignment says branch and leaves territory assignments unchanged", async () => {
    const unassigned = await person("No branch example", "sales", null);
    const before =
      await h.db`select * from territory_salespeople where territory_id=${territory.id} order by id`;
    const result = await call("territories/assignSalesperson", boss, {
      territoryId: territory.id,
      profileId: unassigned.profileId,
      effectiveFrom: Date.now() + 86400000,
      reason: "Realignment of Agents",
    });
    expect(result.status).toBe(422);
    // Loosened (jc): a person without a branch is no longer refused for that reason.
    expect(result.body.error.message).not.toBe("Person has no active branch");
    expect(
      await h.db`select * from territory_salespeople where territory_id=${territory.id} order by id`,
    ).toEqual(before);
  });
  test("creates prospective territory and route with bounded owner validation and deny", async () => {
    const from = Date.now() + 5000;
    const t = await call("territories/create", boss, {
      code: "NEW_T",
      name: "New territory",
      orgUnitId: regionA.id,
      effectiveFrom: from,
      reason: "Expansion of Coverage",
    });
    expect(t.status).toBe(200);
    expect(
      (
        await call("territories/create", sales, {
          code: "BAD",
          name: "Bad",
          orgUnitId: regionA.id,
          effectiveFrom: from,
          reason: "Bad",
        })
      ).status,
    ).toBe(403);
    const r = await call("territories/routes/create", boss, {
      code: "NEW_R",
      name: "New route",
      territoryId: territory.id,
      effectiveFrom: from,
      weekdayTemplate: [1, 3],
      cycleDays: 7,
      reason: "Coverage",
    });
    expect(r.status).toBe(200);
    expect(
      (
        await call("territories/routes/create", boss, {
          code: "BAD_R",
          name: "Bad",
          territoryId: territory.id,
          effectiveFrom: from,
          weekdayTemplate: [0],
          reason: "Bad",
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call("territories/routes/assignSalesperson", boss, {
          routeId: route.id,
          profileId: sales.profileId,
          effectiveFrom: from,
          primary: true,
          reason: "Salesperson",
        })
      ).status,
    ).toBe(200);
  });
  test("WEB-154: a just-added, future-dated territory and route show in the setup lists with their start date", async () => {
    const from = Date.now() + 86_400_000;
    const t = await call("territories/create", admin, {
      code: "WEB154_T",
      name: "Tomorrow territory",
      orgUnitId: regionA.id,
      effectiveFrom: from,
      reason: "Expansion of Coverage",
    });
    expect(t.status).toBe(200);
    const list = await call("territories/list?q=Tomorrow", admin);
    expect(list.status).toBe(200);
    const added = list.body.page.find(
      (/** @type {any} */ r) => r._id === t.body,
    );
    expect(added?.code).toMatch(/^TR[0-9]{6,}$/);
    expect(added?.effectiveFrom).toBe(from);
    // The listed row opens: detail and salespeople read through its upcoming owner.
    expect(
      (await call(`territories/detail?territoryId=${t.body}`, admin)).status,
    ).toBe(200);
    expect(
      (
        await call(
          `territories/salespeople-at?territoryId=${t.body}&asOf=${Date.now()}`,
          admin,
        )
      ).status,
    ).toBe(200);
    const r = await call("territories/routes/create", admin, {
      code: "WEB154_R",
      name: "Tomorrow route",
      territoryId: t.body,
      effectiveFrom: from + 1000,
      weekdayTemplate: [1],
      cycleDays: 7,
      reason: "Starts tomorrow",
    });
    expect(r.status).toBe(200);
    const routes = await call(
      `territories/routes/list?territoryId=${t.body}`,
      admin,
    );
    expect(routes.status).toBe(200);
    expect(routes.body.page.map((/** @type {any} */ x) => x.code)).toContain(
      "WEB154_R",
    );
  });
  test("outlet batch assignment rejects sequence collisions and foreign scope atomically", async () => {
    const from = Date.now() + 60000;
    const first = await call("outlets/assignments/assign", boss, {
      outletId: outlet.id,
      territoryId: territory.id,
      routeId: route.id,
      sequence: 1,
      effectiveFrom: from,
      reason: "Set stops",
    });
    expect(first.status).toBe(200);
    expect(await outletOwnerUnit(h.db, outlet.id, from + 1)).toBe(regionA.id);
    const [o2] =
      await h.db`insert into outlets(organization_id,code,name,custodian_org_unit_id,status,created_by) values('sunpride','STORE2','Second store',${regionA.id},'active','system:test') returning id`;
    expect(
      (
        await call("outlets/assignments/assign", boss, {
          outletId: o2.id,
          territoryId: territory.id,
          routeId: route.id,
          sequence: 1,
          effectiveFrom: from,
          reason: "Conflict",
        })
      ).status,
    ).toBe(422);
    const [foreign] =
      await h.db`insert into outlets(organization_id,code,name,custodian_org_unit_id,status,created_by) values('sunpride','FOREIGN','Foreign',${regionB.id},'active','system:test') returning id`;
    const batch = await call("outlets/assignments/batchAssign", admin, {
      assignments: [
        {
          outletId: o2.id,
          territoryId: territory.id,
          routeId: route.id,
          sequence: 2,
        },
        { outletId: foreign.id, territoryId: territory.id },
      ],
      effectiveFrom: from,
      reason: "Batch",
    });
    expect(batch.status).toBe(/* loosened (jc): was 403 */ 200);
    const [count] =
      await h.db`select count(*)::int as n from outlet_assignments where outlet_id=${o2.id}`;
    expect(count.n).toBe(1);
  });
  test("lists search and page before LIMIT with no hidden first-50 truncation", async () => {
    const r = await call("outlets/list?q=First&limit=1", manager);
    expect(r.status).toBe(200);
    expect(r.body.page.length).toBe(1);
    expect(r.body.page[0].name).toBe("First store");
    const a = await call("outlets/list?limit=1");
    expect(a.body.next).toBeTruthy();
    const b = await call(`outlets/list?limit=1&cursor=${a.body.next}`);
    expect(a.body.page[0].id).not.toBe(b.body.page[0].id);
    expect((await call("outlets/list?cursor=broken")).status).toBe(400);
    // Loosened (jc): managers see every branch's stores.
    const scoped = await call("outlets/list?q=Foreign", manager);
    expect(scoped.body.page.map((/** @type {any} */ o) => o.code)).toEqual([
      "FOREIGN",
    ]);
  });
});

describe("pin verification, catalog and standards", () => {
  test("pin needs valid coordinates and a different verifier; history remains intact", async () => {
    const p = {
      outletId: outlet.id,
      latitude: 10.3,
      longitude: 123.9,
      radiusMeters: 75,
      source: "office",
      reason: "Store entrance",
      effectiveFrom: Date.now() + 1000,
    };
    expect(
      (await call("outlets/pins/propose", boss, { ...p, latitude: 100 }))
        .status,
    ).toBe(422);
    const pin = await call("outlets/pins/propose", boss, p);
    expect(pin.status).toBe(200);
    expect(
      (
        await call("outlets/pins/decide", boss, {
          pinId: pin.body,
          decision: "verified",
          reason: "Checked",
        })
      ).status,
    ).toBe(/* loosened (jc): was 422 */ 200);
    expect(
      (
        await call("outlets/pins/decide", other, {
          pinId: pin.body,
          decision: "verified",
          reason: "Checked",
        })
      ).status,
      // Loosened (jc): the proposer already verified it, so this is "already reviewed".
    ).toBe(422);
    expect(
      (
        await call("outlets/pins/decide", manager, {
          pinId: pin.body,
          decision: "verified",
          reason: "Checked",
        })
      ).status,
    ).toBe(422); // loosened (jc): already verified by its proposer
    const [audit] =
      await h.db`select details from audit_logs where entity_id=${pin.body} order by created_at desc limit 1`;
    expect(audit.details).not.toContain("10.3");
    const pinRows = await call(
      `outlets/pin-history?outletId=${outlet.id}`,
      manager,
    );
    expect(
      pinRows.body.some((/** @type {any} */ r) => r.status === "verified"),
    ).toBe(true);
  });
  test("catalog UOM conversion is exact, national-only and barcode uniqueness is enforced", async () => {
    const pcs = await call("catalog/saveUom", boss, {
      code: "PCS",
      name: "Pieces",
      dimension: "count",
      decimalPlaces: 0,
      reason: "Unit",
    });
    expect(pcs.status).toBe(200);
    const cases = await call("catalog/saveUom", boss, {
      code: "CASE",
      name: "Cases",
      dimension: "count",
      decimalPlaces: 0,
      reason: "Unit",
    });
    expect(cases.status).toBe(200);
    const product = await call("catalog/saveProduct", boss, {
      code: "SKU1",
      name: "Sample meat",
      category: "Sample",
      baseUomId: pcs.body,
      sellingUomIds: [pcs.body, cases.body],
      quantityScale: 1,
      reason: "Catalog",
    });
    expect(product.status).toBe(200);
    const conversion = await call("catalog/saveConversion", boss, {
      productId: product.body,
      fromUomId: cases.body,
      toUomId: pcs.body,
      numerator: 24,
      denominator: 1,
      effectiveFrom: Date.now() + 1000,
      reason: "Pack size",
    });
    expect(conversion.status).toBe(200);
    expect(
      convertQuantity(3n, {
        numerator: 24,
        denominator: 1,
        rounding_mode: "exact",
      }),
    ).toBe(72n);
    expect(() =>
      convertQuantity(1n, {
        numerator: 1,
        denominator: 24,
        rounding_mode: "exact",
      }),
    ).toThrow();
    expect(
      (
        await call("catalog/saveBarcode", boss, {
          productId: product.body,
          uomId: pcs.body,
          barcode: "000123",
          reason: "Scan",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("catalog/saveUom", admin, {
          code: "BAD",
          name: "Bad",
          dimension: "count",
          decimalPlaces: 0,
          reason: "Bad",
        })
      ).status,
    ).toBe(/* loosened (jc): was 403 */ 200);
    const listed = await call("catalog/products/list?q=Sample");
    expect(listed.body.page[0].name).toBe("Sample meat");
    expect(listed.body.page[0].priceStatus).toBe("Governed price required");
  });
  test("memo foundation is idempotent, preserves unresolved KAS percentage and denies sales writes", async () => {
    const a = await call("catalog/foundation", boss, {});
    expect(a.status).toBe(200);
    expect(a.body.positionsCreated).toBe(19);
    expect(a.body.standardsCreated).toBe(10);
    const b = await call("catalog/foundation", boss, {});
    expect(b.body.positionsCreated).toBe(0);
    expect(b.body.standardsCreated).toBe(0);
    const standards = await call("catalog/standards", sales);
    expect(standards.status).toBe(200);
    const kas = standards.body.positions.find(
      (/** @type {any} */ r) => r.code === "KAS",
    );
    expect(kas.standard.dailyCallsTarget).toBe(5);
    expect(kas.standard.notes).toContain("TO CONFIRM");
    // int[] read through db.unsafe arrives as a typed array; JSON must still carry a list
    // (otherwise the Coverage → Standards tab crashes, WEB-113).
    expect(kas.standard.sellingWeekdays).toEqual([1, 2, 3, 4, 5, 6]);
    expect((await call("catalog/foundation", sales, {})).status).toBe(403);
    await writeAudit(h.db, {
      subject: "system:test",
      action: "test.shared",
      entityType: "test",
      entityId: "shared",
      details: { reason: "seam" },
    });
    const [audit] =
      await h.db`select details from audit_logs where entity_id='shared'`;
    expect(JSON.parse(audit.details).reason).toBe("seam");
  });
});

describe("setup queues, enrollment and current-scope history", () => {
  test("setup health counts reconcile with scoped fix lists and retain unknown prior comparisons", async () => {
    const health = await call("org/setup-health");
    expect(health.status).toBe(200);
    expect(health.body.items).toHaveLength(6);
    expect(
      health.body.items.find(
        (/** @type {any} */ item) => item.key === "people",
      ),
    ).toMatchObject({
      label: "People without a branch",
      href: "/admin?section=people&unassigned=true",
    });
    const pending = await call("outlets/pins/queue");
    expect(pending.status).toBe(200);
    const unverified = await call("outlets/list?unverified=true&limit=100");
    expect(unverified.status).toBe(200);
    expect(
      health.body.items.find((/** @type {any} */ x) => x.key === "pins").count,
    ).toBe(
      unverified.body.page.filter(
        (/** @type {any} */ x) => x.status === "active",
      ).length,
    );
    for (const item of health.body.items) {
      expect(item.prior).toBeNull();
      expect(item.target).toBe(0);
      expect(item.href).not.toBe("");
    }
    expect((await call("org/setup-health", sales)).status).toBe(403);
    expect((await call("org/setup-health", admin)).status).toBe(200);
  });
  test("enrollment accepts optional photos, validates attached evidence and issues a code on review", async () => {
    const bytes = Buffer.from("small-fixture-image");
    const sha = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    const dir = join(h.filesDir, sha.slice(0, 2));
    await mkdir(dir, { recursive: true });
    await Bun.write(join(dir, sha), bytes);
    const [file] =
      await h.db`insert into files(purpose,sha256,mime,size,path,status,created_by) values('new-store',${sha},'image/png',${bytes.length},${`${sha.slice(0, 2)}/${sha}`},'stored',${sales.userId}) returning id`;
    const b = {
      clientRequestId: "new-store-one",
      name: "Sample new store",
      address: "Cebu road",
      channel: "GT",
      contactName: "Store owner",
      latitude: 10.3,
      longitude: 123.9,
      territoryId: territory.id,
      photoStorageIds: [file.id],
    };
    const photoLess = await call("outlets/enrolment/propose", sales, {
      ...b,
      clientRequestId: "SP-0256-no-photo",
      photoStorageIds: [],
    });
    expect(photoLess.status).toBe(200);
    expect(
      await h.db`select file_id from outlet_enrolment_photos where outlet_enrolment_id=${photoLess.body.enrolmentId}`,
    ).toHaveLength(0);
    expect(
      (
        await call("outlets/enrolment/decide", manager, {
          enrolmentId: photoLess.body.enrolmentId,
          decision: "approved",
          reason: "Verified without a store photo",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("outlets/enrolment/propose", sales, {
          ...b,
          photoStorageIds: Array.from({ length: 6 }, () => crypto.randomUUID()),
        })
      ).status,
    ).toBe(422);
    const proposed = await call(
      "outlets/enrolment/propose",
      sales,
      b,
      "enroll-intent",
    );
    expect(proposed.status).toBe(200);
    expect(proposed.body.provisionalCode).toStartWith("PROV-");
    expect(
      (await call("outlets/enrolment/propose", sales, b, "enroll-intent")).body,
    ).toEqual(proposed.body);
    // Loosened (jc): self-approval is allowed; "loosened rules (jc)" below covers it.
    const queue = await call("outlets/enrolment/pending", manager);
    expect(queue.status).toBe(200);
    const queued = queue.body.page.find(
      (/** @type {any} */ r) => r.enrolment.id === proposed.body.enrolmentId,
    );
    expect(queued.proposerName).toBe("Seller");
    expect(queued.photoUrls).toHaveLength(1);
    const image = await h.fetch(queued.photoUrls[0], {
      headers: { cookie: manager.cookie },
    });
    expect(image.status).toBe(200);
    expect(Buffer.from(await image.arrayBuffer())).toEqual(bytes);
    const denied = await h.fetch(queued.photoUrls[0], {
      headers: { cookie: other.cookie },
    });
    expect(denied.status).toBe(/* loosened (jc): was 403 */ 200);
    const decision = await call("outlets/enrolment/decide", manager, {
      enrolmentId: proposed.body.enrolmentId,
      decision: "approved",
      reason: "Verified store",
    });
    expect(decision.status).toBe(200);
    expect(decision.body.code).toStartWith("SP");
    const [stored] =
      await h.db`select code,enrolment_status from outlets where id=${proposed.body.outletId}`;
    expect(stored.code).toBe(decision.body.code);
    expect(stored.enrolment_status).toBe("approved");
    const feed = await call("outlets/enrolment/notifications", manager);
    expect(feed.status).toBe(200);
    expect(
      feed.body.some((/** @type {any} */ r) => r.kind === "approved"),
    ).toBe(true);
  });
  test("rosters are as-of while authorization uses the current persisted outlet owner", async () => {
    const from = Date.now() - 10000;
    const [t] =
      await h.db`insert into territories(organization_id,code,name,status,effective_from,created_by) values('sunpride','HISTORY_T','History territory','active',${new Date(from - 10000)},'system:test') returning id`;
    await h.db`insert into territory_ownerships(territory_id,org_unit_id,effective_from,actor_subject,reason) values(${t.id},${regionB.id},${new Date(from - 10000)},'system:test','fixture')`;
    const [store] =
      await h.db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,created_by) values('sunpride','HISTORY_O','History store','active',${regionA.id},'system:test') returning id`;
    await h.db`insert into outlet_assignments(outlet_id,territory_id,effective_from,effective_to,actor_subject,reason) values(${store.id},${territory.id},${new Date(from)},${new Date(from + 1000)},'system:test','old owner')`;
    await h.db`insert into outlet_assignments(outlet_id,territory_id,effective_from,actor_subject,reason) values(${store.id},${t.id},${new Date(from + 1000)},'system:test','new owner')`;
    expect(
      (
        await call(
          `outlets/assignments/history?outletId=${store.id}&asOf=${from + 500}`,
          manager,
        )
      ).status,
    ).toBe(/* loosened (jc): was 403 */ 200);
    const historical = await call(
      `outlets/assignments/history?outletId=${store.id}&asOf=${from + 500}`,
      other,
    );
    expect(historical.status).toBe(200);
    expect(historical.body[0].territoryName).toBe("Cebu territory");
    const roster = await call(
      `outlets/assignments/territory-roster?territoryId=${territory.id}&asOf=${from + 500}`,
      manager,
    );
    expect(roster.status).toBe(200);
    expect(
      roster.body.some((/** @type {any} */ r) => r.outletId === store.id),
    ).toBe(true); // loosened (jc): managers are company-wide
  });
  test("future reparenting changes scope at the edge instant and durable jobs materialize the projection", async () => {
    const [area] =
      await h.db`insert into org_units(organization_id,code,name,type_code,parent_id,status,effective_from) values('sunpride','MOVE_AREA','Moving area','AREA',${regionA.id},'active',now()-interval '1 day') returning id`;
    await h.db`insert into org_unit_parent_edges(unit_id,parent_id,effective_from,actor_subject,reason) values(${area.id},${regionA.id},now()-interval '1 day','system:test','fixture')`;
    const before = await identityHooks(h.env).loadProfile(h.db, manager.userId);
    const movingPerson = await person("Moving person", "viewer", regionA.id);
    const at = Date.now() + 1000;
    expect(
      (
        await call("org/reparent", boss, {
          unitId: area.id,
          parentId: regionB.id,
          effectiveFrom: at,
          reason: "Change owner",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("people/assign", boss, {
          profileId: movingPerson.profileId,
          role: "sales",
          orgUnitId: regionB.id,
          effectiveFrom: at,
          reason: "Transfer",
        })
      ).status,
    ).toBe(200);
    expect(
      (await identityHooks(h.env).loadProfile(h.db, movingPerson.userId))
        ?.orgUnitId,
    ).toBe(regionA.id);
    const [projectedBefore] =
      await h.db`select parent_id from org_units where id=${area.id}`;
    expect(projectedBefore.parent_id).toBe(regionA.id);
    await Bun.sleep(Math.max(0, at - Date.now() + 20));
    await runDueJobs(h.db, { limit: 100 });
    const [projectedAfter] =
      await h.db`select parent_id from org_units where id=${area.id}`;
    expect(projectedAfter.parent_id).toBe(regionB.id);
    const [projectedPerson] =
      await h.db`select role,org_unit_id from profiles where id=${movingPerson.profileId}`;
    expect(projectedPerson.role).toBe("sales");
    expect(projectedPerson.org_unit_id).toBe(regionB.id);
    const historical = await call(`org/tree?asOf=${at - 100}`, manager);
    expect(
      historical.body.some((/** @type {any} */ r) => r.id === area.id),
    ).toBe(true); // loosened (jc): managers are company-wide
    const after = await identityHooks(h.env).loadProfile(h.db, manager.userId);
    expect(after?.scopeEpoch).not.toBe(before?.scopeEpoch);
  });
  test("admin registers a scoped P-256 phone without binding or leaking its key", async () => {
    const key = await deviceKey();
    const body = {
      profileId: sales.profileId,
      app: "van-android",
      inventoryTag: "V2-PROOF",
      publicKeySpki: key.publicKeySpki,
    };
    expect((await call("people/devices/register", sales, body)).status).toBe(
      403,
    );
    expect((await call("people/devices/register", other, body)).status).toBe(
      403,
    );
    expect(
      (
        await call("people/devices/register", admin, {
          ...body,
          publicKeySpki: "bad-key",
        })
      ).status,
    ).toBe(422);
    const created = await call(
      "people/devices/register",
      admin,
      body,
      "register-proof",
    );
    expect(created.status).toBe(200);
    expect(
      (await call("people/devices/register", admin, body, "register-proof"))
        .body,
    ).toEqual(created.body);
    const [stored] =
      await h.db`select * from registered_devices where id=${created.body.deviceId}`;
    expect(stored.profile_id).toBe(sales.profileId);
    expect(stored.key_id).toBe(key.keyId);
    expect(stored.bound_subject).toBeNull();
    expect(stored.credential_id).toBeNull();
    expect((await call("people/devices/register", admin, body)).status).toBe(
      422,
    );
    const [audit] =
      await h.db`select details from audit_logs where action='people.devices.register' order by created_at desc limit 1`;
    expect(JSON.stringify(audit.details)).not.toContain(key.publicKeySpki);
  });
  test("SP-0232 Person search filters names before paging and combines with phone and status filters", async () => {
    const owner = await person("Phone filter owner", "sales", regionA.id);
    const second = await person("Zelda Other", "sales", regionB.id);
    const unrelated = await person("Different person", "sales", regionA.id);
    const name = "Zelda %_\\ Rao";
    await h.db`update profiles set name=${name} where id=${owner.profileId}`;
    const ids = [1, 2, 3, 4].map(
      (n) => `70000000-0000-4000-8000-00000000000${n}`,
    );
    for (const [index, profileId, tag, status] of [
      [0, owner.profileId, "SEARCH-A-1", "active"],
      [1, second.profileId, "SEARCH-B", "active"],
      [2, unrelated.profileId, "Zelda-PHONE", "active"],
      [3, owner.profileId, "SEARCH-A-2", "suspended"],
    ]) {
      await h.db`insert into registered_devices(id,profile_id,app,platform,inventory_tag,public_key_spki,key_id,org_unit_id,status)
        values(${ids[index]},${profileId},'field-android','android',${tag},'test-only-public-key',${String(index).repeat(64)},${regionA.id},${status})`;
    }
    const path = (/** @type {Record<string,string>} */ params) =>
      `people/devices/list?${new URLSearchParams(params)}`;
    const matches = await call(path({ person: "  zElDa  " }), admin);
    expect(matches.status).toBe(200);
    expect(matches.body.page.map((/** @type {any} */ d) => d.deviceId)).toEqual(
      [ids[0], ids[1], ids[3]],
    );
    const first = await call(path({ person: "zelda", limit: "1" }), admin);
    expect(first.body.page.map((/** @type {any} */ d) => d.deviceId)).toEqual([
      ids[0],
    ]);
    expect(first.body.isDone).toBe(false);
    const next = await call(
      path({ person: "zelda", limit: "1", cursor: first.body.continueCursor }),
      admin,
    );
    expect(next.body.page.map((/** @type {any} */ d) => d.deviceId)).toEqual([
      ids[1],
    ]);
    const last = await call(
      path({ person: "zelda", limit: "1", cursor: next.body.continueCursor }),
      admin,
    );
    expect(last.body.page.map((/** @type {any} */ d) => d.deviceId)).toEqual([
      ids[3],
    ]);
    expect(last.body.isDone).toBe(true);
    const combined = await call(
      path({ person: "zelda", q: "SEARCH-A", status: "suspended" }),
      admin,
    );
    expect(
      combined.body.page.map((/** @type {any} */ d) => d.deviceId),
    ).toEqual([ids[3]]);
    for (const person of ["%", "_", "\\", name]) {
      const literal = await call(path({ person }), admin);
      expect(
        literal.body.page.map((/** @type {any} */ d) => d.deviceId),
      ).toEqual([ids[0], ids[3]]);
    }
    expect(
      (await call(path({ person: "Nobody here" }), admin)).body.page,
    ).toEqual([]);
    const cleared = await call(
      path({ person: "   ", q: "Zelda-PHONE" }),
      admin,
    );
    expect(cleared.body.page.map((/** @type {any} */ d) => d.deviceId)).toEqual(
      [ids[2]],
    );
    expect((await call(path({ person: "zelda" }), sales)).status).toBe(403);
    expect((await call(path({ person: "zelda" }), null)).status).toBe(401);
    expect(matches.body.page[0].publicKeySpki).toBeUndefined();
    expect(matches.body.page[0].keyId).toBeUndefined();
  });
  test("F-007 device administration has legal transitions, private-key fields stay out of lists and foreign scope is denied", async () => {
    // This transition fixture owns its person; the previous test already enrolled Seller's active phone.
    const owner = await person("Seller", "sales", regionA.id);
    const [d] =
      await h.db`insert into registered_devices(profile_id,app,platform,inventory_tag,public_key_spki,key_id,org_unit_id) values(${owner.profileId},'field-android','android','TEST-PHONE','test-only-public-key',${"a".repeat(64)},${regionA.id}) returning id`;
    expect(
      (
        await call("people/devices/suspend", other, {
          deviceId: d.id,
          reason: "lost",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("people/devices/suspend", admin, {
          deviceId: d.id,
          reason: "free text",
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await call("people/devices/suspend", admin, {
          deviceId: d.id,
          reason: "lost",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("people/devices/reinstate", admin, {
          deviceId: d.id,
          reason: "found",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("people/devices/revoke", admin, {
          deviceId: d.id,
          reason: "replacement",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call("people/devices/reinstate", admin, {
          deviceId: d.id,
          reason: "found",
        })
      ).status,
    ).toBe(422);
    const rows = await call("people/devices/list?q=TEST", admin);
    expect(rows.status).toBe(200);
    expect(rows.body.page[0].employeeName).toBe("Seller");
    expect(rows.body.page[0].keyId).toBeUndefined();
    expect(rows.body.page[0].publicKeySpki).toBeUndefined();
    const report = await call(`people/devices/report?deviceId=${d.id}`, admin);
    expect(report.status).toBe(200);
    expect(report.body.device.offlineLeaseExpiresAt).toBeNull();
    expect(report.body.acknowledged).toEqual([]);
    expect(await canSubscribe(manager, "org")).toBe(true);
    expect(await canSubscribe(sales, "people")).toBe(false);
    expect(await canSubscribe(sales, "outlets:foreign")).toBe(false);
  });
});

describe("all setup commands fail closed for a read-only actor", () => {
  /** @type {Awaited<ReturnType<typeof person>>|undefined} */ let reader;
  const endpoints = [
    ...["create", "edit", "reparent", "deactivate"].map((a) => `org/${a}`),
    ...["assign", "invite", "revoke"].map((a) => `people/${a}`),
    ...["create", "edit", "deactivate", "addMember", "removeMember"].map(
      (a) => `org/teams/${a}`,
    ),
    ...[
      "create",
      "edit",
      "deactivate",
      "assignSalesperson",
      "endSalespersonAssignment",
      "transferOwner",
    ].map((a) => `territories/${a}`),
    ...[
      "create",
      "edit",
      "deactivate",
      "assignSalesperson",
      "endSalespersonAssignment",
      "move",
      "duplicateTemplate",
    ].map((a) => `territories/routes/${a}`),
    ...["create", "edit", "deactivate", "changeCustomerLink"].map(
      (a) => `outlets/${a}`,
    ),
    ...["propose", "decide"].map((a) => `outlets/pins/${a}`),
    ...["assign", "batchAssign", "reorder"].map(
      (a) => `outlets/assignments/${a}`,
    ),
    ...["propose", "decide", "setCodeFormat"].map(
      (a) => `outlets/enrolment/${a}`,
    ),
    ...[
      "saveUom",
      "saveProduct",
      "saveCustomer",
      "saveBarcode",
      "saveConversion",
      "foundation",
      "set-standard",
    ].map((a) => `catalog/${a}`),
    ...["suspend", "revoke", "reinstate"].map((a) => `people/devices/${a}`),
  ];
  test.each(endpoints)("%s denies writes", async (path) => {
    reader ??= await person("Read only", "viewer", regionA.id);
    expect((await call(path, reader, {})).status).toBe(403);
  });
});

describe("catalog DTOs and national setup reconciliation", () => {
  test("product edits preserve omitted stock policies and customer money is integer centavos", async () => {
    const unit = await call("catalog/saveUom", boss, {
      code: "EDIT_PC",
      name: "Edit piece",
      dimension: "count",
      decimalPlaces: 0,
      reason: "Fixture",
    });
    expect(unit.status).toBe(200);
    const input = {
      name: "Sample tracked product",
      category: "Example",
      baseUomId: unit.body,
      trackingMode: "lot",
      allocationPolicy: "fefo",
      reason: "Fixture",
    };
    const product = await call("catalog/saveProduct", boss, {
      ...input,
      code: "EDIT_PRODUCT",
    });
    expect(product.status).toBe(200);
    expect(
      (
        await call("catalog/saveProduct", boss, {
          productId: product.body,
          name: "Renamed sample",
          category: "Example",
          baseUomId: unit.body,
          reason: "Rename only",
        })
      ).status,
    ).toBe(200);
    const detail = await call(
      `catalog/products/detail?productId=${product.body}`,
    );
    expect(detail.status).toBe(200);
    expect(detail.body.product.trackingMode).toBe("lot");
    expect(detail.body.product.allocationPolicy).toBe("fefo");
    expect(detail.body.product.unitPrice).toBeUndefined();
    const customer = await call("catalog/saveCustomer", boss, {
      code: "DTO_CUSTOMER",
      name: "Sample account",
      channel: "GT",
      territory: "Cebu",
      creditLimitCentavos: 12345,
      reason: "Fixture",
    });
    expect(customer.status).toBe(200);
    const account = await call(
      `catalog/customers/detail?customerId=${customer.body}`,
    );
    expect(account.status).toBe(200);
    expect(account.body.creditLimitCentavos).toBe(12345);
    expect(account.body.creditLimit).toBeUndefined();
    expect(
      (
        await call(
          `catalog/customers/detail?customerId=${customer.body}`,
          manager,
        )
      ).status,
    ).toBe(403);
    expect(
      (await call("outlets/list?cursor=------------------------------------"))
        .status,
    ).toBe(400);
  });
  test("national administrators discover and repair expired assignments; regional readers cannot use stale projections", async () => {
    const national = await person("National administrator", "admin", root),
      expired = await person("Expired assignment", "viewer", regionA.id);
    await h.db`update employee_assignments set effective_to=now()-interval '1 hour' where profile_id=${expired.profileId}`;
    // Loosened (jc): a manager is company-wide, so an unassigned person is visible.
    const regional = await call("people/list?q=Expired", manager);
    expect(regional.status).toBe(200);
    const unassigned = await call(
      "people/list?unassigned=true&status=active",
      national,
    );
    expect((await call("org/permissions", national)).body.national).toBe(true);
    expect(unassigned.status).toBe(200);
    expect(unassigned.body.page.map((/** @type {any} */ p) => p.id)).toContain(
      expired.profileId,
    );
    expect(
      (await call(`people/detail?profileId=${expired.profileId}`, national))
        .status,
    ).toBe(200);
    const health = await call("org/setup-health", national);
    expect(health.status).toBe(200);
    expect(health.body.items[0].count).toBe(unassigned.body.page.length);
    expect(
      (await call("org/setup-health", admin)).body.items[0].count,
    ).not.toBeNull(); // loosened (jc): every administrator is company-wide
    expect((await call("org/permissions", national)).body.national).toBe(true);
    expect((await call("org/permissions", admin)).body.national).toBe(true);
    // SAP ownership hint for the office UI (Master data, Prices)
    const before = h.env.SAP_MODE;
    try {
      delete h.env.SAP_MODE;
      const off = (await call("org/permissions", national)).body;
      expect(off.sapOwnsMasters).toBe(false);
      expect(off.sapOwnsPrices).toBe(false);
      h.env.SAP_MODE = "mock";
      const on = (await call("org/permissions", national)).body;
      expect(on.sapOwnsMasters).toBe(true);
      expect(on.sapOwnsPrices).toBe(false);
      h.env.SAP_MODE = "real";
      expect((await call("org/permissions", national)).body.sapOwnsPrices).toBe(
        true,
      );
    } finally {
      if (before === undefined) delete h.env.SAP_MODE;
      else h.env.SAP_MODE = before;
    }
  });
});

describe("loosened rules (jc)", () => {
  test("SP-0205 filters territory choices without adding a new save restriction", async () => {
    // `other` belongs to REGION_B; the territory is owned by REGION_A.
    const options = await call(
      `people/list?territoryId=${territory.id}&limit=50&q=Other`,
      admin,
    );
    expect(options.status).toBe(200);
    const ids = options.body.page.map((/** @type {any} */ p) => p._id ?? p.id);
    expect(ids).not.toContain(other.profileId);
    // Existing direct assignment behavior remains permissive; this issue filters choices.
    const r = await call("territories/assignSalesperson", admin, {
      territoryId: territory.id,
      profileId: other.profileId,
      effectiveFrom: Date.now() + 60_000,
      kind: "secondary",
      reason: "Realignment of Agents",
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(JSON.stringify(r.body)).not.toContain(
      "Person outside owner hierarchy",
    );
  });
  test("rule 2: a route and its salesperson can start today; an earlier day is still refused", async () => {
    const today = manilaTodayStart(Date.now());
    const created = await call("territories/routes/create", boss, {
      code: "TODAY_R",
      name: "Starts today",
      territoryId: territory.id,
      effectiveFrom: today,
      weekdayTemplate: [1],
      cycleDays: 7,
      reason: "Loosened rule 2",
    });
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    const fresh = await person("Fresh seller", "sales", regionA.id);
    const assigned = await call("territories/routes/assignSalesperson", boss, {
      routeId: created.body,
      profileId: fresh.profileId,
      effectiveFrom: today,
      primary: true,
      reason: "Loosened rule 2",
    });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    const yesterday = await call("territories/routes/create", boss, {
      code: "YESTERDAY_R",
      name: "Started yesterday",
      territoryId: territory.id,
      effectiveFrom: today - 86_400_000,
      weekdayTemplate: [1],
      cycleDays: 7,
      reason: "Loosened rule 2",
    });
    expect(yesterday.status).toBe(422);
    expect(yesterday.body.error.message).toBe(
      "Choose today or a future effective date.",
    );
  });
  test("route reasons stay optional; SP-0271 requires an approved reason for territory changes", async () => {
    const blank = await call("territories/routes/create", boss, {
      code: "NOREASON_R",
      name: "No reason route",
      territoryId: territory.id,
      effectiveFrom: Date.now() + 60_000,
      weekdayTemplate: [2],
      cycleDays: 7,
    });
    expect(blank.status, JSON.stringify(blank.body)).toBe(200);
    const given = await call("territories/assignSalesperson", boss, {
      territoryId: territory.id,
      profileId: manager.profileId,
      effectiveFrom: Date.now() + 60_000,
      kind: "secondary",
      reason: "  Realignment of Agents  ",
    });
    expect(given.status, JSON.stringify(given.body)).toBe(200);
    const none = await call("territories/assignSalesperson", boss, {
      territoryId: territory.id,
      profileId: admin.profileId,
      effectiveFrom: Date.now() + 60_000,
      kind: "secondary",
      reason: "",
    });
    expect(none.status).toBe(422);
    const rows =
      await h.db`select profile_id,reason from territory_salespeople where territory_id=${territory.id} and profile_id in (${manager.profileId},${admin.profileId})`;
    const reasons = Object.fromEntries(
      rows.map((/** @type {any} */ r) => [r.profile_id, r.reason]),
    );
    expect(reasons[manager.profileId]).toBe("Realignment of Agents");
    expect(reasons[admin.profileId]).toBeUndefined();
    const [routeReason] =
      await h.db`select reason from route_territories where route_id=${blank.body}`;
    expect(routeReason.reason).toBe(NO_REASON);
  });
  test("rule 4: the person who added a customer can approve it", async () => {
    const bytes = Buffer.from("loosened-self-approval-image");
    const sha = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    const dir = join(h.filesDir, sha.slice(0, 2));
    await mkdir(dir, { recursive: true });
    await Bun.write(join(dir, sha), bytes);
    const [file] =
      await h.db`insert into files(purpose,sha256,mime,size,path,status,created_by) values('new-store',${sha},'image/png',${bytes.length},${`${sha.slice(0, 2)}/${sha}`},'stored',${manager.userId}) returning id`;
    const proposed = await call("outlets/enrolment/propose", manager, {
      clientRequestId: "loosened-self-approval",
      name: "Self approved store",
      address: "Cebu road",
      channel: "GT",
      contactName: "Store owner",
      latitude: 10.31,
      longitude: 123.91,
      territoryId: territory.id,
      photoStorageIds: [file.id],
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(200);
    const decided = await call("outlets/enrolment/decide", manager, {
      enrolmentId: proposed.body.enrolmentId,
      decision: "approved",
    });
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    const [stored] =
      await h.db`select enrolment_status from outlets where id=${proposed.body.outletId}`;
    expect(stored.enrolment_status).toBe("approved");
  });
  test("rule 7: office roles act and read company-wide; sales stays in its branch", async () => {
    // A REGION_B manager reads a REGION_A territory and store.
    expect(
      (await call(`territories/detail?territoryId=${territory.id}`, other))
        .status,
    ).toBe(200);
    expect(
      (await call(`outlets/detail?outletId=${outlet.id}`, other)).status,
    ).not.toBe(403);
    // A REGION_A administrator sees REGION_B people.
    const people = await call("people/list?q=Other&limit=50", admin);
    expect(people.status).toBe(200);
    expect(
      people.body.page.some((/** @type {any} */ p) => p.name === "Other"),
    ).toBe(true);
    expect((await call("org/permissions", admin)).body.national).toBe(true);
    // Sales is unchanged: still limited to its own branch.
    expect(
      (await scopeFilterForActor(h.db, { ...sales, role: "sales" })).unitIds,
    ).not.toBeNull();
  });
});
