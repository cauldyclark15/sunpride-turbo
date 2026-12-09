import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness, createUser } from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as partners } from "../src/domains/partners/index.js";
import { install as distributors } from "../src/domains/distributors/index.js";
import { identityHooks } from "../src/domains/org/identity.js";
import { setAuthMailSender } from "../src/core/auth-email.js";
import { join } from "node:path";

// Real HTTP, identity writers and PostgreSQL on disposable lane-only data.
// Mail transport is captured; this is not production or client acceptance.
/** @type {import('./harness.js').Harness} */ let h;
let cookie = "",
  root = "";
const password = "SP320-test-only-password";
/** @param {string} path @param {any} body @param {string} [auth] */
async function post(path, body, auth = cookie) {
  const res = await h.fetch(path, {
    method: "POST",
    headers: {
      cookie: auth,
      "content-type": "application/json",
      "x-forwarded-for": crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    body: /** @type {any} */ (await res.json()),
    cookie: (res.headers.get("set-cookie") ?? "").split(";")[0],
  };
}
/** @param {any} [extra] */
const invite = (extra = {}) =>
  post("/api/v1/people/invite", {
    name: "SP320 sample person",
    email: `${crypto.randomUUID()}@example.test`,
    role: "sales",
    orgUnitId: root,
    ...extra,
  });
/** @param {string} role */
async function legacy(role) {
  const email = `${crypto.randomUUID()}@example.test`;
  const user = await createUser(h, email, password);
  const [p] =
    await h.db`insert into profiles(user_id,auth_subject,email,name,role,status,org_unit_id,effective_from)
    values(${user},${user},${email},'SP320 legacy',${role},'active',${root},now()-interval '1 day') returning *`;
  await h.db`insert into employee_assignments(profile_id,role,org_unit_id,effective_from,actor_subject,reason)
    values(${p.id},${role},${root},now()-interval '1 day','fixture','fixture')`;
  return p;
}
/** @param {string} id */
async function snapshot(id) {
  return {
    profiles: await h.db`select * from profiles where id=${id}`,
    assignments:
      await h.db`select * from employee_assignments where profile_id=${id} order by id`,
    audit:
      await h.db`select * from audit_logs where entity_id=${id} order by id`,
  };
}
beforeAll(async () => {
  h = await startHarness({
    installers: [org, partners, distributors],
    env: { AUTH_EMAIL_PROVIDER: "dev_sink" },
  });
  setAuthMailSender(async () => ({ providerId: "SP320-captured" }));
  await createUser(h, "boss@example.com", password);
  const res = await h.fetch("/api/auth/sign-in", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "boss@example.com", password }),
  });
  expect(res.status).toBe(200);
  cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  const me = await (await h.fetch("/api/me", { headers: { cookie } })).json();
  root = me.profile.orgUnitId;
  await h.db`update org_units set effective_from=now()-interval '2 days' where id=${root}`;
}, 30000);
afterAll(async () => {
  setAuthMailSender(null);
  await h?.close();
});

test.each(["sales", "manager"])(
  "SP-0320 %s invitation refuses omitted, null, empty and whitespace IDs without saving or sending",
  async (role) => {
    for (const value of [undefined, null, "", " \t\n "]) {
      const email = `${crypto.randomUUID()}@example.test`;
      const r = await invite({
        email,
        role,
        ...(value === undefined ? {} : { employeeCode: value }),
      });
      expect(r.status, JSON.stringify(r.body)).toBe(422);
      expect(r.body.error.message).toBe("Employee ID is required");
      expect(
        await h.db`select id from access_invitations where email=${email}`,
      ).toHaveLength(0);
      expect(
        await h.db`select id from profiles where email=${email}`,
      ).toHaveLength(0);
      expect(
        await h.db`select id from auth_email_deliveries where recipient=${email}`,
      ).toHaveLength(0);
    }
  },
);

test("SP-0320 invitation reserves a trimmed ID and signup copies it, preserving leading zeroes", async () => {
  const email = `${crypto.randomUUID()}@example.test`;
  const r = await invite({ email, employeeCode: " 0007-sp320 " });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  const [pending] =
    await h.db`select employee_code,status from access_invitations where id=${r.body.invitationId}`;
  expect(pending).toEqual({ employee_code: "0007-SP320", status: "pending" });
  const duplicate = await invite({ employeeCode: "0007-SP320" });
  expect(duplicate.status).toBe(422);
  expect(duplicate.body.error.message).toContain("already used");
  const signup = await post("/api/auth/sign-up", { email, password }, "");
  expect(signup.status, JSON.stringify(signup.body)).toBe(201);
  const me = await h.fetch("/api/me", { headers: { cookie: signup.cookie } });
  expect(me.status).toBe(200);
  const [p] = await h.db`select * from profiles where email=${email}`;
  expect(p.employee_code).toBe("0007-SP320");
  expect(
    (
      await h.db`select status,profile_id from access_invitations where email=${email}`
    )[0],
  ).toMatchObject({ status: "accepted", profile_id: p.id });
  expect((await invite({ employeeCode: "0007-sp320" })).status).toBe(422);
  const edit = await post("/api/v1/people/assign", {
    profileId: p.id,
    phone: "0917 123 4567",
  });
  expect(edit.status, JSON.stringify(edit.body)).toBe(200);
  expect(
    (await h.db`select employee_code from profiles where id=${p.id}`)[0]
      .employee_code,
  ).toBe("0007-SP320");
});

test.each(["sales", "manager"])(
  "SP-0320 existing %s remains readable, but its next edit needs an ID and cannot replace it later",
  async (role) => {
    const p = await legacy(role);
    expect((await identityHooks(h.env).loadProfile(h.db, p.user_id))?.id).toBe(
      p.id,
    );
    const before = await snapshot(p.id);
    for (const value of [undefined, null, "", " \t "]) {
      const r = await post("/api/v1/people/assign", {
        profileId: p.id,
        phone: "0917 123 4567",
        ...(value === undefined ? {} : { employeeCode: value }),
      });
      expect(r.status).toBe(422);
      expect(r.body.error.message).toBe("Employee ID is required");
      expect(await snapshot(p.id)).toEqual(before);
    }
    const id = crypto.randomUUID().toUpperCase();
    const saved = await post("/api/v1/people/assign", {
      profileId: p.id,
      employeeCode: id,
      phone: "0917 123 4567",
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const after = await snapshot(p.id);
    expect(after.profiles[0]).toMatchObject({
      employee_code: id,
      phone: "0917 123 4567",
    });
    expect(after.assignments).toHaveLength(before.assignments.length + 1);
    expect(
      (
        await post("/api/v1/people/assign", {
          profileId: p.id,
          employeeCode: "ANOTHER-ID",
        })
      ).status,
    ).toBe(422);
    expect(await snapshot(p.id)).toEqual(after);
  },
);

test("SP-0320 promotion to a field role requires an ID; changing a legacy field role does not evade the edit rule", async () => {
  const viewer = await legacy("viewer"),
    rep = await legacy("sales");
  expect(
    (
      await post("/api/v1/people/assign", {
        profileId: viewer.id,
        role: "sales",
        reason: "Promotion",
      })
    ).status,
  ).toBe(422);
  expect(
    (
      await post("/api/v1/people/assign", {
        profileId: rep.id,
        role: "viewer",
        reason: "Office work",
      })
    ).status,
  ).toBe(422);
  expect((await invite({ role: "viewer" })).status).toBe(200);
});

test("SP-0320 concurrent different-email invitations claim an ID only once", async () => {
  const employeeCode = "SP320-RACE";
  const r = await Promise.all([
    invite({ employeeCode }),
    invite({ employeeCode }),
  ]);
  expect(r.map((x) => x.status).sort()).toEqual([200, 422]);
  expect(
    await h.db`select id from access_invitations where employee_code=${employeeCode}`,
  ).toHaveLength(1);
});

test("SP-0320 duplicate assignment and disabled-person IDs are refused atomically", async () => {
  const first = await legacy("sales"),
    second = await legacy("manager");
  await h.db`update profiles set employee_code='SP320-TAKEN',status='disabled' where id=${first.id}`;
  const before = await snapshot(second.id);
  const r = await post("/api/v1/people/assign", {
    profileId: second.id,
    employeeCode: "sp320-taken",
  });
  expect(r.status).toBe(422);
  expect(r.body.error.message).toContain("already used");
  expect(await snapshot(second.id)).toEqual(before);
  expect((await invite({ employeeCode: "SP320-TAKEN" })).status).toBe(422);
});

test("SP-0320 password setup carries the reserved ID; a legacy ID-less invitation cannot create a person", async () => {
  const invited = await invite({
    role: "manager",
    employeeCode: "SP320-RESET",
  });
  const reset = await post("/api/v1/people/reset-password", {
    invitationId: invited.body.invitationId,
  });
  expect(reset.status, JSON.stringify(reset.body)).toBe(200);
  expect(
    (
      await h.db`select employee_code from profiles where email=(select email from access_invitations where id=${invited.body.invitationId})`
    )[0].employee_code,
  ).toBe("SP320-RESET");
  const email = `${crypto.randomUUID()}@example.test`;
  const [old] =
    await h.db`insert into access_invitations(email,role,status,invited_by,invited_at) values(${email},'sales','pending','fixture',now()) returning id`;
  const refused = await post("/api/v1/people/reset-password", {
    invitationId: old.id,
  });
  expect(refused.status).toBe(422);
  expect(await h.db`select id from profiles where email=${email}`).toHaveLength(
    0,
  );
  const uid = await createUser(h, email, password);
  await expect(identityHooks(h.env).loadProfile(h.db, uid)).rejects.toThrow(
    "Employee ID is required",
  );
  expect(await h.db`select id from profiles where email=${email}`).toHaveLength(
    0,
  );
});

test.each(["agency", "distributor"])(
  "SP-0320 %s field invitations cannot bypass the same identity rule",
  async (kind) => {
    const [partner] =
      await h.db`insert into distributors(code,name,org_unit_id,status,source,partner_kind) values(${crypto.randomUUID()},'SP320 sample partner',${root},'accredited','sample',${kind}) returning id`;
    const path =
      kind === "agency"
        ? "/api/v1/partners/invite"
        : "/api/v1/distributors/invite";
    const body = {
      partnerId: partner.id,
      distributorId: partner.id,
      name: "SP320 field staff",
      email: `${crypto.randomUUID()}@example.test`,
      access: "field",
      grants: ["read", "dsr"],
    };
    const refused = await post(path, {
      ...body,
      requestKey: crypto.randomUUID(),
    });
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(
      await h.db`select id from profiles where email=${body.email}`,
    ).toHaveLength(0);
    const employeeCode = crypto.randomUUID();
    const saved = await post(path, {
      ...body,
      employeeCode,
      requestKey: crypto.randomUUID(),
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(
      (
        await h.db`select employee_code from profiles where id=${saved.body.profileId}`
      )[0].employee_code,
    ).toBe(employeeCode.toUpperCase());
    expect((await invite({ employeeCode })).status).toBe(422);
  },
);

test("SP-0320 roster upload refuses a blank Employee ID before changing any people", async () => {
  const path = join(h.filesDir, "missing-employee-id.csv");
  await Bun.write(
    path,
    "id_no,first,middle,last,email,position,branch,immediate_head,app_role\n,Sample,,Person,sp320-roster@example.test,Senior Route Salesman,Cebu,,sales\n",
  );
  const proc = Bun.spawn(
    [
      process.execPath,
      "scripts/load-client-users.js",
      "--csv",
      path,
      "--dry-run",
    ],
    {
      cwd: join(import.meta.dir, ".."),
      env: { ...process.env, DATABASE_URL: h.dbUrl },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const text = await new Response(proc.stdout).text();
  expect(await proc.exited).toBe(1);
  expect(JSON.parse(text).problems).toContain("bad id_no ");
  expect(
    await h.db`select id from profiles where email='sp320-roster@example.test'`,
  ).toHaveLength(0);
});

test("SP-0320 valid roster upload carries the Employee ID through invitation and assignment; repeat changes nothing", async () => {
  // Minimal existing setup required by the roster command; the roster itself has one person.
  await h.db`insert into org_unit_types(organization_id,code,label,level,active) values('sunpride','area','Area',2,true) on conflict do nothing`;
  await h.db`insert into positions(organization_id,code,label,category,active) values('sunpride','SCDM','Sales Manager','leadership',true) on conflict do nothing`;
  const path = join(h.filesDir, "valid-employee-id.csv");
  await Bun.write(
    path,
    "id_no,first,middle,last,email,position,branch,immediate_head,app_role\n0008,Sample,,Person,sp320-valid-roster@example.test,Senior Route Salesman,Cebu,,sales\n",
  );
  const run = async () => {
    const proc = Bun.spawn(
      [
        process.execPath,
        "scripts/load-client-users.js",
        "--csv",
        path,
        "--actor",
        "boss@example.com",
        "--yes",
      ],
      {
        cwd: join(import.meta.dir, ".."),
        env: { ...process.env, DATABASE_URL: h.dbUrl },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [text, stderr, exit] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    expect(exit, text + stderr).toBe(0);
    return JSON.parse(text);
  };
  const first = await run();
  expect(first.committed).toBe(true);
  expect(first.loaded.people).toBe(1);
  expect(first.mailTablesUnchanged).toBe(true);
  const [p] =
    await h.db`select id,employee_code from profiles where email='sp320-valid-roster@example.test'`;
  expect(p.employee_code).toBe("0008");
  const [inv] =
    await h.db`select employee_code,status from access_invitations where email='sp320-valid-roster@example.test'`;
  expect(inv).toEqual({ employee_code: "0008", status: "pending" });
  expect((await run()).changed).toBe(0);
  expect((await invite({ employeeCode: "0008" })).status).toBe(422);
});
