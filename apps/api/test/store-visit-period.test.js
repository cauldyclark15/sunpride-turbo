import { afterAll, beforeAll, expect, test } from "bun:test";
import { startHarness, createUser } from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as masters } from "../src/domains/masters/index.js";
import { install as coverage } from "../src/domains/coverage/index.js";

/** @type {import('./harness.js').Harness} */ let h;
/** @type {Record<string, string>} */ const cookies = {};
/** @type {any} */ let store;
const taskId = crypto.randomUUID();
const channelId = crypto.randomUUID();
/** @type {any} */ let seller;
/** @param {string} who @param {string} path @param {any} [body] @param {string} [method] */
async function call(
  who,
  path,
  body,
  method = body === undefined ? "GET" : "POST",
) {
  const r = await h.fetch(`/api/v1/${path}`, {
    method,
    headers: { cookie: cookies[who], "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: r.status, body: /** @type {any} */ (await r.json()) };
}
/** @param {string} path @param {any} body */
const planCommand = (path, body) =>
  call(path === "approve" ? "super_admin" : "admin", `coverage/plans/${path}`, {
    distributionChannelId: channelId,
    ...body,
    idempotencyKey: crypto.randomUUID(),
  });
beforeAll(async () => {
  h = await startHarness({ installers: [org, masters, coverage] });
  await h.db`insert into customer_reference_values(id,list,sales_org_code,code,name,sort_order,source) values(${channelId},'distribution_channel','SAMPLE','SP340','SAMPLE period channel',0,'SP-0340 fixture')`;
  await h.db`insert into store_activity_definitions(id,name,active,distribution_channel_ids,updated_by) values(${taskId},'SAMPLE period task',true,${h.db.array([channelId], "UUID")},'fixture')`;
  const [unit] =
    await h.db`insert into org_units(organization_id,code,name,type_code,status,effective_from) values('sunpride','SUNPRIDE','SAMPLE National','NATIONAL','active','2020-01-01') returning id`;
  h.setHooks({ rootUnitId: async () => unit.id });
  for (const role of [
    "admin",
    "operations",
    "sales",
    "viewer",
    "super_admin",
  ]) {
    const user = await createUser(
      h,
      `${role}@example.test`,
      "sample-frequency-password",
    );
    const [p] =
      await h.db`insert into profiles(user_id,auth_subject,name,email,role,org_unit_id,status) values(${user},${user},${`SAMPLE ${role}`},${`${role}@example.test`},${role},${unit.id},'active') returning *`;
    await h.db`insert into employee_assignments(profile_id,role,org_unit_id,effective_from,actor_subject,reason) values(${p.id},${role},${unit.id},'2020-01-01',${user},'SAMPLE setup')`;
    if (role === "sales") seller = p;
    const r = await h.fetch("/api/auth/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: `${role}@example.test`,
        password: "sample-frequency-password",
      }),
    });
    expect(r.status).toBe(200);
    cookies[role] = r.headers.get("set-cookie")?.split(";")[0] ?? "";
  }
  const [territory] =
    await h.db`insert into territories(organization_id,code,name,status,effective_from,created_by) values('sunpride','SAMPLE-SP327','SAMPLE Territory','active','2020-01-01','sample') returning id`;
  await h.db`insert into territory_ownerships(territory_id,org_unit_id,effective_from,actor_subject,reason) values(${territory.id},${unit.id},'2020-01-01','sample','SAMPLE setup')`;
  await h.db`insert into territory_salespeople(territory_id,profile_id,kind,effective_from,actor_subject,reason) values(${territory.id},${seller.id},'primary','2020-01-01','sample','SAMPLE setup')`;
  [store] =
    await h.db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,created_by) values('sunpride','SAMPLE-SP327','SAMPLE Store','active',${unit.id},'sample') returning *`;
  await h.db`insert into outlet_assignments(outlet_id,territory_id,effective_from,actor_subject,reason) values(${store.id},${territory.id},'2020-01-01','sample','SAMPLE setup')`;
}, 120000);
afterAll(async () => {
  await h?.close();
});

test("SP-0327 authenticated Admin/Operations save all six examples, reopen them and prepare MCP with each requirement", async () => {
  for (const [
    period,
    starts,
    totals,
  ] of /** @type {[string,number[],number[]][]} */ ([
    ["weekly", [1, 8, 15, 22], [4, 8]],
    ["biweekly", [1, 15], [2, 4]],
    ["monthly", [1], [1, 2]],
  ])) {
    for (const visits of [1, 2]) {
      const saved = await call(
        visits === 1 ? "admin" : "operations",
        "customers/visit-frequency",
        {
          customerIds: [store.id],
          visitFrequency: { period, visits },
        },
      );
      expect(saved).toMatchObject({ status: 200 });
      const reopened = await call("admin", `customers/${store.id}`);
      expect(reopened.body.visitFrequencyPeriod).toBe(period);
      expect(reopened.body.visitFrequencyCount).toBe(visits);
      const list = await call("admin", "customers?q=SAMPLE-SP327");
      expect(list.body.rows[0].visitFrequency).toBe(
        reopened.body.visitFrequency,
      );
      expect(list.body.rows[0].visitFrequencyCount).toBe(visits);
      const created = await planCommand("create", {
        assigneeProfileId: seller.id,
        localMonth: "2030-02",
      });
      expect(created.status).toBe(200);
      const planId = created.body._id;
      const detail = await call(
        "admin",
        `coverage/plans/detail?planId=${planId}`,
      );
      expect(detail.status).toBe(200);
      const requirement = detail.body.plotting.outlets[0];
      expect(requirement.required).toBe(totals[visits - 1]);
      expect(requirement.cadence).toBe(period);
      expect(requirement.visitsPerPeriod).toBe(visits);
      expect(requirement.intervalDays).toBeNull();
      expect(detail.body.frequencyRequirements[0].expected).toBe(
        requirement.required,
      );
      expect(detail.body.frequencyRequirements[0].requirement).toBe(
        reopened.body.visitFrequency,
      );
      const slots = starts.flatMap((day) =>
        Array.from({ length: visits }, (_, i) => {
          const date = `2030-02-${String(day + i).padStart(2, "0")}`;
          return {
            slotKey: `${store.id}:${date}`,
            serviceDate: date,
            kind: "outlet_visit",
            outletId: store.id,
            sequence: 1,
            expectedDurationMinutes: 30,
            storeWork: { activityIds: [taskId] },
            requiredObjectives: [],
            intents: [],
          };
        }),
      );
      expect(
        (await planCommand("saveSlots", { planId, slots: slots.slice(1) }))
          .status,
      ).toBe(200);
      expect((await planCommand("submit", { planId })).status).toBe(422);
      if (period === "weekly" && visits === 2) {
        // The right monthly total in the wrong weeks must not count as complete.
        const clustered = slots.map((s, i) => ({
          ...s,
          slotKey: `cluster:${i}`,
          serviceDate: `2030-02-${String(i + 1).padStart(2, "0")}`,
        }));
        expect(
          (await planCommand("saveSlots", { planId, slots: clustered })).status,
        ).toBe(422);
        const unchanged = await call(
          "admin",
          `coverage/plans/detail?planId=${planId}`,
        );
        expect(unchanged.body.slots).toHaveLength(slots.length - 1);
      }
      const completed = await planCommand("saveDraft", {
        planId,
        outlets: detail.body.outlets,
        slots,
        submit: true,
      });
      expect(completed.status).toBe(200);
      expect(completed.body.status).toBe("submitted");
    }
  }
}, 30000);

test("SP-0327 default count, validation, audit, omission preservation and legacy replacement", async () => {
  const body = {
    customerIds: [store.id],
    visitFrequency: { period: "biweekly" },
  };
  expect(
    await call("operations", "customers/visit-frequency", body),
  ).toMatchObject({ status: 200 });
  let detail = (await call("admin", `customers/${store.id}`)).body;
  expect(detail.visitFrequencyCount).toBe(1);
  expect(
    await call("admin", "outlets/edit", {
      outletId: store.id,
      name: "SAMPLE renamed store",
      reason: "SAMPLE unrelated edit",
    }),
  ).toMatchObject({ status: 200 });
  detail = (await call("admin", `customers/${store.id}`)).body;
  expect(detail.visitFrequencyPeriod).toBe("biweekly");
  expect(detail.visitFrequencyCount).toBe(1);
  for (const role of ["sales", "viewer"])
    expect((await call(role, "customers/visit-frequency", body)).status).toBe(
      403,
    );
  for (const visits of [null, "2", 0, -1, 2.5, 32])
    expect(
      (
        await call("admin", "customers/visit-frequency", {
          ...body,
          visitFrequency: { period: "weekly", visits },
        })
      ).status,
    ).toBe(422);
  expect(
    (await call("admin", `customers/${store.id}`)).body.visitFrequencyCount,
  ).toBe(1);
  const audits =
    await h.db`select details from audit_logs where action='customer.visit_frequency' and entity_id=${store.id} order by created_at desc limit 1`;
  expect(JSON.parse(audits[0].details).after).toMatchObject({
    period: "biweekly",
    visits: 1,
  });
  // Explicitly replacing the requirement also updates its compatibility interval.
  expect(
    (
      await call("admin", "customers/visit-frequency", {
        customerIds: [store.id],
        visitFrequency: { period: "weekly", visits: 2 },
      })
    ).status,
  ).toBe(200);
  expect(
    (await call("admin", `customers/${store.id}`)).body.visitFrequencyCount,
  ).toBe(2);
  expect(
    await call("admin", "outlets/edit", {
      outletId: store.id,
      name: "SAMPLE renamed store",
      visitFrequencyDays: 14,
      reason: "SAMPLE legacy edit",
    }),
  ).toMatchObject({ status: 200 });
  detail = (await call("admin", `customers/${store.id}`)).body;
  expect(detail.visitFrequencyPeriod).toBeNull();
  expect(detail.visitFrequencyCount).toBeNull();
  expect(detail.visitFrequency).toBe("Every 2 weeks");
});

test("SP-0327 approval freezes period/count requirements with the signed plan", async () => {
  expect(
    (
      await call("admin", "customers/visit-frequency", {
        customerIds: [store.id],
        visitFrequency: "2 visits per week",
      })
    ).status,
  ).toBe(200);
  const created = await planCommand("create", {
    assigneeProfileId: seller.id,
    localMonth: "2030-04",
  });
  expect(created.status).toBe(200);
  const planId = created.body._id;
  const detail = await call("admin", `coverage/plans/detail?planId=${planId}`);
  const slots = [1, 2, 8, 9, 15, 16, 22, 23, 29, 30].map((day) => ({
    slotKey: `approved:${day}`,
    serviceDate: `2030-04-${String(day).padStart(2, "0")}`,
    kind: "outlet_visit",
    outletId: store.id,
    sequence: 1,
    expectedDurationMinutes: 30,
    storeWork: { activityIds: [taskId] },
    requiredObjectives: [],
    intents: [],
  }));
  expect(
    (
      await planCommand("saveDraft", {
        planId,
        outlets: detail.body.outlets,
        slots,
        submit: true,
      })
    ).status,
  ).toBe(200);
  expect((await planCommand("approve", { planId })).status).toBe(200);
  const [signed] =
    await h.db`select signed_content from coverage_plans where id=${planId}`;
  expect(signed.signed_content.plotting.outlets[0]).toMatchObject({
    required: 10,
    cadence: "weekly",
    visitsPerPeriod: 2,
  });
  expect(
    (
      await call("admin", "customers/visit-frequency", {
        customerIds: [store.id],
        visitFrequency: "1 visit per month",
      })
    ).status,
  ).toBe(200);
  const reopened = await call(
    "admin",
    `coverage/plans/detail?planId=${planId}`,
  );
  expect(reopened).toMatchObject({ status: 200 });
  expect(reopened.body.signatureValid).toBe(true);
  const [unchanged] =
    await h.db`select signed_content from coverage_plans where id=${planId}`;
  expect(unchanged.signed_content.plotting).toEqual(
    signed.signed_content.plotting,
  );
});
