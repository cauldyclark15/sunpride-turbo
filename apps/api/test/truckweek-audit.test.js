import { test, expect } from "bun:test";
import { tx } from "@sunpride/db/client";
import { postMovement } from "../src/domains/inventory/posting.js";
import {
  startHarness,
  deviceKey,
  registerDevice,
  nativeSignIn,
  bind,
  signedPost,
} from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import {
  install,
  mondayOf,
  manilaDay,
  captureCount,
} from "../src/domains/truckweek/index.js";
import {
  signature,
  captureCheck,
  auditBasis,
  basisHash,
} from "../src/domains/truckweek/audit.js";
import { capabilitiesFor } from "../src/core/capabilities.js";
import { weeklySettlements } from "../src/domains/decide/index.js";
import { sha256Hex } from "../src/core/util.js";

const sign = {
  strokes: [
    [
      [100, 200],
      [2000, 5000],
      [5000, 1500],
      [9000, 7000],
    ],
  ],
};
test("signatures refuse blank ink, markup, invalid points and unbounded input", () => {
  for (const s of [
    null,
    {},
    { strokes: [] },
    {
      strokes: [
        [
          [1, 1],
          [1, 1],
        ],
      ],
    },
    {
      strokes: [
        [
          [0, 0],
          [10001, 0],
        ],
      ],
    },
    {
      strokes: [
        [
          [0, 0],
          ["<svg>", 1],
        ],
      ],
    },
  ])
    expect(() => signature(s)).toThrow();
  expect(signature(sign)).toEqual(sign);
});

test("SP-0376 signed checker outbox, variance, remittance, immutable lock and SAP acknowledgement", async () => {
  const h = await startHarness({ installers: [org, install] });
  try {
    const db = h.db,
      unit = crypto.randomUUID(),
      foreign = crypto.randomUUID(),
      root = crypto.randomUUID();
    await db`insert into org_units(id,organization_id,code,name,type_code,status,effective_from) values(${root},'sunpride','SUNPRIDE','SAMPLE company','national','active','2020-01-01')`;
    for (const [id, code] of [
      [unit, "SAMPLE"],
      [foreign, "OTHER"],
    ])
      await db`insert into org_units(id,organization_id,code,name,type_code,parent_id,status,effective_from) values(${id},'sunpride',${code},${code},'branch',${root},'active','2020-01-01')`;
    /** @type {Record<string,any>} */ const people = {};
    const passwordHash = await Bun.password.hash("sample-audit-password", {
      algorithm: "argon2id",
    });
    for (const [name, role, area] of [
      ["seller", "sales", unit],
      ["checker", "checker", unit],
      ["manager", "admin", unit],
      ["approver", "manager", unit],
      ["foreign", "checker", foreign],
      ["encoder", "sales_encoder", unit],
    ]) {
      const [u] =
        await db`insert into users(email,password_hash) values(${name + "@example.test"},${passwordHash}) returning id`;
      const uid = u.id;
      const [p] =
        await db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id) values(${uid},${uid},${"SAMPLE " + name},${name + "@example.test"},${role},'active',${area}) returning id`;
      await db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${p.id},${area},${role},'2020-01-01','SAMPLE','SAMPLE')`;
      const token = "sps_sample_" + name;
      await db`insert into sessions(user_id,token_hash,app,expires_at) values(${uid},${sha256Hex(token)},'web',now()+interval '1 day')`;
      people[name] = {
        profileId: p.id,
        userId: uid,
        subject: uid,
        name: "SAMPLE " + name,
        role,
        orgUnitId: area,
        capabilities: new Set(capabilitiesFor(role)),
        cookie: "sp_session=" + token,
      };
    }
    // Reapply the exact role-only SQL with BOTH persisted roles present. This models
    // either lane landing first, not just an empty-schema installation.
    for (const [name, boundary] of [
      ["0860_weekly_signed_audit.sql", "alter table truck_weeks"],
      ["0866_stock_request_encoder.sql", "alter table document_sequences"],
      ["0868_weekly_checker_encoder_roles.sql", null],
    ]) {
      const sql = await Bun.file(
        new URL(`../../../packages/db/migrations/${name}`, import.meta.url),
      ).text();
      await tx(db, async (t) =>
        t.unsafe(boundary ? sql.split(boundary)[0] : sql),
      );
      const constraints =
        await db`select conname,pg_get_constraintdef(oid) as definition from pg_constraint where conname in ('profiles_role_check','access_invitations_role_check','employee_assignments_role_check')`;
      expect(constraints).toHaveLength(3);
      for (const constraint of constraints) {
        expect(constraint.definition).toContain("checker");
        expect(constraint.definition).toContain("sales_encoder");
      }
    }
    /** @param {string} name @param {string} path @param {any} [body] @param {string} [key] */
    async function request(name, path, body, key = crypto.randomUUID()) {
      const res = await h.fetch("/api/v1/truck-weeks/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          cookie: people[name].cookie,
          "content-type": "application/json",
          "idempotency-key": key,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      return {
        status: res.status,
        body: res.headers.get("content-type")?.includes("text/html")
          ? text
          : JSON.parse(text),
      };
    }
    const [uom] =
      await db`insert into units_of_measure(organization_id,code,name,dimension,decimal_places,active) values('sunpride','PC','Piece','count',0,true) returning id`;
    const [product] =
      await db`insert into products(code,name,category,uom,unit_price,active,organization_id,base_uom_id,quantity_scale,tracking_mode) values('SAMPLE-AUDIT','SAMPLE weekly stock','Sample','PC',0,true,'sunpride',${uom.id},1,'none') returning id`;
    const depot = crypto.randomUUID(),
      truck = crypto.randomUUID(),
      vehicle = crypto.randomUUID(),
      trip = crypto.randomUUID();
    for (const [id, type] of [
      [depot, "warehouse"],
      [truck, "truck"],
    ])
      await db`insert into inventory_locations(id,organization_id,org_unit_id,site_code,code,name,type,active,allows_picking,allows_receiving,allows_sale,allows_production) values(${id},'sunpride',${unit},'SAMPLE',${id},'SAMPLE location',${type},true,true,true,true,false)`;
    await db`insert into vehicles(id,organization_id,org_unit_id,vehicle_code,plate_number,truck_location_id,home_location_id,status,created_by) values(${vehicle},'sunpride',${unit},'SAMPLE-AUDIT-VAN','SAMPLE',${truck},${depot},'active','sample')`;
    const start = mondayOf(manilaDay(Date.now()));
    await db`insert into van_trips(id,organization_id,org_unit_id,trip_number,vehicle_id,truck_location_id,source_location_id,service_date,salesperson_profile_id,salesperson_subject,status,created_by) values(${trip},'sunpride',${unit},'SAMPLE-AUDIT-T',${vehicle},${truck},${depot},${start},${people.seller.profileId},${people.seller.subject},'planned','sample')`;
    const saved = await request("manager", "save", {
      weekStart: start,
      salespersonProfileId: people.seller.profileId,
      vehicleId: vehicle,
      tripIds: [trip],
      lines: [{ productId: product.id, requestedBase: 100, servedBase: 0 }],
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const weekId = saved.body.id;
    // Minimal invented opening stock, posted by the canonical writer. No coverage plan.
    await tx(db, (t) =>
      postMovement(t, {
        kind: "opening_balance",
        sourceType: "sample",
        sourceId: "SP-0376 opening",
        idempotencyKey: "SP-0376 opening",
        occurredAt: Date.now(),
        organizationId: "sunpride",
        actor: people.manager,
        lines: [
          {
            productId: product.id,
            fromLocationId: null,
            toLocationId: depot,
            quantityBase: 100,
            uom: "PC",
          },
        ],
      }),
    );
    const current = (await request("manager", `?id=${weekId}`)).body;
    expect(
      (
        await request("approver", "approve-loading", {
          id: weekId,
          tripId: trip,
          baseUpdatedAt: current.updatedAt,
        })
      ).status,
    ).toBe(200);
    const loaded = await request("manager", "load", {
      id: weekId,
      lines: [{ productId: product.id, loadedBase: 100 }],
    });
    expect(loaded.status, JSON.stringify(loaded.body)).toBe(200);
    expect(loaded.body.status).toBe("closed");
    // Actual loading requires a signature even on the first weekly count.
    await expect(
      tx(db, (t) =>
        captureCount({
          db: t,
          actor: people.seller,
          now: Date.now(),
          op: { clientTime: Date.now(), clientOpId: crypto.randomUUID() },
          payload: {
            weekId,
            lines: [{ productId: product.id, countedBase: 100 }],
          },
          change: () => {},
          publish: () => {},
        }),
      ),
    ).rejects.toThrow();
    // Sale, warehouse receipt and confirmed remittance remain explicit source fixtures.
    // They are not a live route, SAP, photo upload or full-week business-flow proof.
    await db`update van_trips set status='closed' where id=${trip}`;
    const sale = crypto.randomUUID();
    await db`insert into van_sales(id,trip_id,receipt_number,total_centavos,receipt,captured_request) values(${sale},${trip},'SAMPLE-AUDIT-R',7000,${{}},${{}})`;
    await db`insert into van_sale_lines(sale_id,ordinal,product_id,quantity_base,total_centavos,facts) values(${sale},1,${product.id},70,7000,${{}})`;
    for (const [kind, q] of [
      ["sale", -70],
      ["unload", -30],
    ]) {
      // Real movement posting keeps physical stock consistent with the labelled source fixture.
      await tx(db, (t) =>
        postMovement(t, {
          kind: kind === "sale" ? "pos_sale" : "van_unload",
          sourceType: "sample",
          sourceId: `SP-0376 ${kind}`,
          idempotencyKey: `SP-0376 ${kind}`,
          occurredAt: Date.now(),
          organizationId: "sunpride",
          actor: people.manager,
          lines: [
            {
              productId: product.id,
              fromLocationId: truck,
              toLocationId: kind === "sale" ? null : depot,
              quantityBase: -q,
              uom: "PC",
            },
          ],
        }),
      );
      await db`insert into van_stock_events(trip_id,source_id,kind,product_id,stock_status,delta_base,facts) values(${trip},${crypto.randomUUID()},${kind},${product.id},'available',${q},${{}})`;
    }
    await db`insert into van_payments(id,trip_id,sale_id,kind,method,amount_centavos,facts) values(${crypto.randomUUID()},${trip},${sale},'sale','cash',7000,${{}})`;
    await tx(db, async (t) =>
      captureCount({
        db: t,
        actor: people.seller,
        now: Date.now(),
        op: { clientTime: Date.now(), clientOpId: crypto.randomUUID() },
        payload: {
          weekId,
          signature: sign,
          lines: [{ productId: product.id, countedBase: 31 }],
        },
        change: () => {},
        publish: () => {},
      }),
    );
    // A legacy unsigned upload must not erase a signed count and reopen the old close path.
    await expect(
      tx(db, (t) =>
        captureCount({
          db: t,
          actor: people.seller,
          now: Date.now(),
          op: { clientTime: Date.now(), clientOpId: crypto.randomUUID() },
          payload: {
            weekId,
            lines: [{ productId: product.id, countedBase: 31 }],
          },
          change: () => {},
          publish: () => {},
        }),
      ),
    ).rejects.toThrow();
    const signedWeek = (await request("manager", `?id=${weekId}`)).body;
    expect(signedWeek.salesmanSigned).toBe(true);
    expect(
      (
        await request("manager", "review", {
          id: weekId,
          baseUpdatedAt: signedWeek.updatedAt,
        })
      ).status,
    ).toBe(400);
    const a = (await request("manager", `audit?id=${weekId}`)).body;
    expect(a.basis.lines[0]).toMatchObject({
      loadedBase: 100,
      soldBase: 70,
      returnedBase: 30,
      salesmanBase: 31,
    });
    const checkerPayload = {
      weekId,
      basisHash: a.basisHash,
      signature: sign,
      lines: [
        {
          productId: product.id,
          unsoldBase: 25,
          damagedBase: 3,
          expiredBase: 2,
          customerReturnsBase: 4,
          empties: 6,
          remainingBase: 0,
          reason: "SAMPLE salesman counted one extra",
        },
      ],
    };
    await expect(
      tx(db, async (t) =>
        captureCheck(
          { db: t, actor: people.foreign, now: Date.now() },
          checkerPayload,
        ),
      ),
    ).rejects.toThrow();
    await expect(
      tx(db, async (t) =>
        captureCheck(
          { db: t, actor: people.checker, now: Date.now() },
          {
            ...checkerPayload,
            lines: [{ ...checkerPayload.lines[0], reason: "" }],
          },
        ),
      ),
    ).rejects.toThrow();
    // A physical discrepancy is evidence to retain, not a reason to force the count to the books.
    const shortage = await tx(db, async (t) =>
      captureCheck(
        { db: t, actor: people.checker, now: Date.now() },
        {
          ...checkerPayload,
          lines: [
            {
              ...checkerPayload.lines[0],
              unsoldBase: 24,
              reason: "SAMPLE one missing on unload",
            },
          ],
        },
      ),
    );
    const [shortRow] =
      await db`select facts from truck_week_checks where id=${shortage.checkId}`;
    expect(shortRow.facts.lines[0]).toMatchObject({
      returnedBase: 29,
      postedReturnedBase: 30,
      varianceBase: 1,
      checkerBase: 29,
      reason: "SAMPLE one missing on unload",
    });
    // Actual registered Checker device uses the signed pull and push routes.
    const key = await deviceKey();
    const deviceId = await registerDevice(h, {
      profileId: people.checker.profileId,
      orgUnitId: unit,
      key,
    });
    const login = await nativeSignIn(
      h,
      "checker@example.test",
      "sample-audit-password",
      "field-android",
      { keyId: key.keyId, publicKeySpki: key.publicKeySpki },
    );
    const access = login.body.accessToken;
    expect((await bind(h, access, deviceId, key)).body.bindingStatus).toBe(
      "bound",
    );
    const me = await (
      await h.fetch("/api/me", {
        headers: {
          authorization: "Bearer " + access,
          "x-app": "field-android",
          "x-device-key-id": key.keyId,
        },
      })
    ).json();
    const who = { access, deviceId, key };
    const pull = await signedPost(h, who, "/api/sync/pull", {
      version: 2,
      app: "field-android",
      deviceId,
      since: null,
      pageCursor: null,
      scopes: [
        {
          scopeId: me.scope.id,
          projection: "field.truckweek",
          params: { serviceDate: manilaDay(Date.now()) },
        },
      ],
      limit: 128,
    });
    expect(pull.res.status).toBe(200);
    expect(pull.body.bundles[0].data.canCheck).toBe(true);
    expect(pull.body.bundles[0].data.checks[0].weekId).toBe(weekId);
    const op = {
      clientOpId: crypto.randomUUID(),
      opType: "truckweek.check",
      clientTime: Date.now(),
      dependsOn: [],
      payload: checkerPayload,
    };
    const push = () =>
      signedPost(h, who, "/api/sync/push", {
        version: 2,
        app: "field-android",
        deviceId,
        scopeId: me.scope.id,
        operations: [op],
      });
    expect((await push()).body.results[0].status).toBe("applied");
    expect((await push()).body.results[0].status).toBe("duplicate");
    const checked = (await request("manager", `audit?id=${weekId}`)).body;
    expect(checked.facts.lines[0]).toMatchObject({
      salesmanBase: 31,
      checkerBase: 30,
      varianceBase: 0,
      remainingBase: 0,
      customerReturnsBase: 4,
      empties: 6,
    });
    expect(
      (
        await weeklySettlements({ db, actor: people.manager }, people.manager)
      )[0],
    ).toMatchObject({ ref: weekId, openOnly: true, kind: "weekly_settlement" });
    const lock = {
      weekId,
      checkId: checked.check.id,
      signature: sign,
      remittanceIds: [],
    };
    expect((await request("checker", "lock", lock)).status).toBe(403);
    expect((await request("manager", "lock", lock)).status).toBe(400);
    // A checker promoted to approver still cannot approve their own physical count.
    await db`update profiles set role='manager' where id=${people.checker.profileId}`;
    await db`update employee_assignments set role='manager' where profile_id=${people.checker.profileId}`;
    expect((await request("checker", "lock", lock)).status).toBe(403);
    await db`update profiles set role='checker' where id=${people.checker.profileId}`;
    await db`update employee_assignments set role='checker' where profile_id=${people.checker.profileId}`;
    // Even an administrator who performed the check cannot sign off their own count.
    const self = await tx(db, async (t) =>
      captureCheck(
        { db: t, actor: people.manager, now: Date.now() },
        checkerPayload,
      ),
    );
    expect(
      (await request("manager", "lock", { ...lock, checkId: self.checkId }))
        .status,
    ).toBe(403);
    const latest = await tx(db, async (t) =>
      captureCheck(
        { db: t, actor: people.checker, now: Date.now() },
        checkerPayload,
      ),
    );
    // Use the latest check so this specifically exercises the source fingerprint,
    // not the independent "latest checker count" guard.
    const currentLock = { ...lock, checkId: latest.checkId };
    await db`update van_sale_lines set quantity_base=69 where sale_id=${sale}`;
    const stale = await request("manager", "lock", currentLock);
    expect(stale.status).toBe(409);
    expect(stale.body.error.message).toBe(
      "Stock changed. Ask for a fresh checker count.",
    );
    await db`update van_sale_lines set quantity_base=70 where sale_id=${sale}`;
    const remittance = crypto.randomUUID(),
      file = crypto.randomUUID();
    await db`insert into files(id,owner_id,purpose,sha256,mime,size,path,status,stored_at,created_by) values(${file},${remittance},'remittance-receipt',${sha256Hex("SAMPLE receipt fixture")},'image/jpeg',1,'sample','stored',now(),${people.seller.userId})`;
    await db`insert into field_cash_remittances(id,salesman_profile_id,org_unit_id,payload_hash,amount_minor,channel,reference_number,remitted_at,photo_file_id,status,reviewed_at,reviewed_by_profile_id) values(${remittance},${people.seller.profileId},${unit},'sample',7000,'palawan','SAMPLE-PALAWAN-REF',now()+interval '1 day',${file},'confirmed',now(),${people.manager.profileId})`;
    const final = {
        ...lock,
        checkId: latest.checkId,
        remittanceIds: [remittance],
      },
      idempotency = crypto.randomUUID();
    if (process.env.SP_AUDIT_PROOF_DIR)
      console.log("SP-0376 proof: remittance linked, locking");
    const locked = await request("manager", "lock", final, idempotency);
    expect(locked.status, JSON.stringify(locked.body)).toBe(200);
    expect((await request("manager", "lock", final, idempotency)).body).toEqual(
      locked.body,
    );
    const report = (await request("manager", `audit?id=${weekId}`)).body;
    expect(report.locked).toBe(true);
    expect(report.status).toBe("Approved - SAP pending");
    expect(
      await weeklySettlements({ db, actor: people.manager }, people.manager),
    ).toHaveLength(0);
    expect(report.facts.lines[0].varianceBase).toBe(0);
    expect(report.facts.remittances[0]).toMatchObject({
      channel: "palawan",
      reference_number: "SAMPLE-PALAWAN-REF",
    });
    if (process.env.SP_AUDIT_PROOF_DIR)
      console.log("SP-0376 proof: signed report read, checking immutability");
    await expect(
      tx(db, async (t) => {
        await t`update truck_week_locks set facts=${{}} where week_id=${weekId}`;
      }),
    ).rejects.toThrow();
    await expect(
      tx(db, async (t) => {
        await t`update truck_week_lines set served_base=999 where week_id=${weekId}`;
      }),
    ).rejects.toThrow();
    await expect(
      tx(db, async (t) => {
        await t`update truck_weeks set status='open' where id=${weekId}`;
      }),
    ).rejects.toThrow();
    const nextWeek = crypto.randomUUID();
    await db`insert into truck_weeks(id,salesperson_profile_id,org_unit_id,week_start,created_by) values(${nextWeek},${people.seller.profileId},${unit},${start}::date+7,${people.manager.profileId})`;
    await expect(
      tx(db, async (t) => {
        await t`update truck_week_lines set week_id=${nextWeek} where week_id=${weekId}`;
      }),
    ).rejects.toThrow();
    await expect(
      tx(db, async (t) => {
        await t`delete from truck_week_trips where week_id=${weekId}`;
      }),
    ).rejects.toThrow();
    await expect(
      tx(db, async (t) => {
        await t`insert into truck_week_checks(week_id,checker_id,signature,basis_hash,facts) values(${weekId},${people.checker.profileId},${sign},'changed',${{}})`;
      }),
    ).rejects.toThrow();
    expect(
      (
        await request("manager", "amend", {
          weekId,
          note: "SAMPLE correction: receipt reference checked",
        })
      ).status,
    ).toBe(200);
    const amended = (await request("manager", `audit?id=${weekId}`)).body;
    expect(amended.facts).toEqual(report.facts);
    expect(amended.contentHash).toBe(report.contentHash);
    expect(amended.amendments).toHaveLength(1);
    const print = await request("manager", `audit?id=${weekId}&format=print`);
    expect(print.status).toBe(200);
    expect(print.body).toContain("Drawn signature");
    expect(print.body).toContain("Warehouse manager");
    if (process.env.SP_AUDIT_PROOF_DIR) {
      await Bun.write(
        process.env.SP_AUDIT_PROOF_DIR + "/variance.html",
        print.body,
      );
      await Bun.write(
        process.env.SP_AUDIT_PROOF_DIR + "/audit.json",
        JSON.stringify(amended, null, 2),
      );
    }
    // Transport acknowledgement is independent of immutable signatures; never mark posted on local approval.
    const settlement = crypto.randomUUID();
    await db`insert into van_settlements(id,trip_id,version,content_hash,facts,submitted_by,captured_at) values(${settlement},${trip},1,'sample',${{}},${people.seller.profileId},now())`;
    await db`insert into van_sap_requests(source_id,kind,facts,status) values(${settlement},'van_settlement',${{}},'acknowledged')`;
    expect((await request("manager", `audit?id=${weekId}`)).body.status).toBe(
      "Approved - SAP pending",
    );
    await db`update van_sap_requests set acknowledgement=${{ documentNumber: "SAMPLE-SAP", source: "sample" }} where source_id=${settlement}`;
    const ack = (await request("manager", `audit?id=${weekId}`)).body;
    expect(ack.status).toBe("SAP acknowledged");
    expect(ack.facts).toEqual(report.facts);
    const audits =
      await db`select action from audit_logs where entity_id=${weekId} order by created_at`;
    for (const action of [
      "truckweek.saved",
      "truckweek.counted",
      "truckweek.checked",
      "truckweek.locked",
      "truckweek.amended",
    ])
      expect(audits.map((/** @type {any} */ r) => r.action)).toContain(action);
    expect(
      (
        await db`select count(*)::int as n from truck_week_checks where week_id=${weekId}`
      )[0].n,
    ).toBe(4);
    expect(
      (
        await db`select coalesce(sum(physical_base),0)::text as quantity from inventory_balances where location_id=${truck}`
      )[0].quantity,
    ).toBe("0");
    expect(
      (
        await db`select count(*)::int as n from inventory_movements where source_type='truck_week_loading' and source_document_id=${weekId}`
      )[0].n,
    ).toBe(1);
    // Replay must reauthorize a checker's current role, not just trust its old receipt.
    await db`update profiles set role='viewer' where id=${people.checker.profileId}`;
    await db`update employee_assignments set role='viewer' where profile_id=${people.checker.profileId}`;
    const withdrawn = await push();
    expect(withdrawn.body.results[0]).toMatchObject({
      status: "rejected",
      code: "out_of_scope",
    });
  } finally {
    if (process.env.SP_AUDIT_PROOF_DIR)
      console.log("SP-0376 proof: cleanup starting");
    await h.close();
    if (process.env.SP_AUDIT_PROOF_DIR)
      console.log("SP-0376 proof: cleanup finished");
  }
});
