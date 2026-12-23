import { test, expect } from "bun:test";
import { startHarness } from "./harness.js";
import { install as org } from "../src/domains/org/index.js";
import { install as truckweek } from "../src/domains/truckweek/index.js";
import {
  remainingStock,
  suggestedAdditional,
} from "../src/domains/truckweek/requests.js";
import { sha256Hex } from "../src/core/util.js";

test("SP-0374 leftover partitions and suggestions never count bad stock as sellable", () => {
  const quantities = { unsold: 20, damaged: 5, expired: 3, customerReturns: 2 };
  expect(remainingStock(quantities, 30)).toEqual(quantities);
  expect(() => remainingStock(quantities, 29)).toThrow("match the count");
  expect(() => remainingStock({ ...quantities, damaged: -1 }, 24)).toThrow();
  expect(remainingStock(null, 30)).toBeNull();
  expect(suggestedAdditional(100, { quantities })).toBe(80);
  expect(suggestedAdditional(10, { quantities })).toBe(0);
  expect(suggestedAdditional(100, { quantities: null })).toBe(100);
});

test("SP-0374 early encoder flow, carry-over, A4 and gap-free concurrent approvals", async () => {
  const h = await startHarness({ installers: [org, truckweek] });
  try {
    const db = h.db,
      unit = crypto.randomUUID();
    await db`insert into org_units(id,organization_id,code,name,type_code,status,effective_from) values(${unit},'sunpride','SUNPRIDE','SAMPLE company','national','active','2020-01-01')`;
    /** @type {Record<string, {id:string,token:string}>} */
    const people = {};
    for (const [name, role] of [
      ["office", "admin"],
      ["manager", "manager"],
      ["encoder", "sales_encoder"],
      ["seller", "sales"],
    ]) {
      const [u] =
        await db`insert into users(email,password_hash) values(${name + "@sp374.test"},'not-a-login') returning id`;
      const [p] =
        await db`insert into profiles(user_id,auth_subject,name,email,role,status,org_unit_id) values(${u.id},${u.id},${"SAMPLE " + name},${name + "@sp374.test"},${role},'active',${unit}) returning id`;
      await db`insert into employee_assignments(profile_id,org_unit_id,role,effective_from,actor_subject,reason) values(${p.id},${unit},${role},'2020-01-01','SAMPLE','SAMPLE')`;
      const token = "sps_" + crypto.randomUUID();
      await db`insert into sessions(user_id,token_hash,app,expires_at) values(${u.id},${sha256Hex(token)},'web',now()+interval '1 hour')`;
      people[name] = { id: p.id, token };
    }
    const [product] =
      await db`insert into products(organization_id,code,name,category,uom,unit_price,active) values('sunpride','SAMPLE-A','SAMPLE corned beef','Canned','PC',0,true) returning id`;
    /** @type {string[]} */ const vehicles = [];
    for (const n of [1, 2]) {
      const [depot] =
        await db`insert into inventory_locations(organization_id,org_unit_id,site_code,code,name,type,active,allows_picking,allows_receiving,allows_sale,allows_production) values('sunpride',${unit},'CEB',${"D" + n},${"SAMPLE depot " + n},'warehouse',true,true,true,false,false) returning id`;
      const [truck] =
        await db`insert into inventory_locations(organization_id,org_unit_id,site_code,code,name,type,active,allows_picking,allows_receiving,allows_sale,allows_production) values('sunpride',${unit},'CEB',${"V" + n},${"SAMPLE van " + n},'truck',true,true,true,true,false) returning id`;
      const [v] =
        await db`insert into vehicles(organization_id,org_unit_id,vehicle_code,plate_number,truck_location_id,home_location_id,status,created_by) values('sunpride',${unit},${"SAMPLE-V" + n},'SAMPLE',${truck.id},${depot.id},'active','SAMPLE') returning id`;
      vehicles.push(v.id);
    }
    /** @param {string} who @param {string} path @param {any} [body] @param {string} [key] */
    async function call(who, path, body, key = crypto.randomUUID()) {
      const res = await h.fetch("/api/v1/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          cookie: "sp_session=" + people[who].token,
          "content-type": "application/json",
          "idempotency-key": key,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      return {
        status: res.status,
        body: res.headers.get("content-type")?.includes("json")
          ? JSON.parse(text)
          : text,
      };
    }
    /** @param {number} i @param {string} [vehicle] */
    async function create(i, vehicle = vehicles[0]) {
      const start = new Date(Date.UTC(2026, 11, 21) + i * 7 * 86400000)
        .toISOString()
        .slice(0, 10);
      const saved = await call("office", "truck-weeks/save", {
        salespersonProfileId: people.seller.id,
        weekStart: start,
        vehicleId: vehicle,
        tripIds: [],
        lines: [{ productId: product.id, requestedBase: 100, servedBase: 0 }],
      });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      return (await call("office", "truck-weeks?id=" + saved.body.id)).body;
    }
    // An earlier actual count is a fixture; the signed count writer is covered in truckweek.test.js.
    const prior = await create(-1);
    await db`update truck_weeks set status='counted',counted_at=now() where id=${prior.id}`;
    await db`update truck_week_lines set counted_base=30,remaining_stock=${{ unsold: 20, damaged: 5, expired: 3, customerReturns: 2 }} where week_id=${prior.id}`;
    /** @type {any[]} */ const requests = [];
    for (let i = 0; i < 11; i++) {
      const w = await create(i, i === 10 ? vehicles[1] : vehicles[0]);
      if (i === 0) {
        expect(w.leftoverFacts.lines[0]).toMatchObject({
          totalBase: 30,
          suggestedBase: 80,
          quantities: {
            unsold: 20,
            damaged: 5,
            expired: 3,
            customerReturns: 2,
          },
        });
        expect(w.lines[0].expectedLeftBase).toBe(30);
        expect((await call("encoder", "truck-weeks?id=" + w.id)).status).toBe(
          403,
        );
      }
      const submitted = await call("office", "stock-requests/submit", {
        id: w.id,
        baseUpdatedAt: w.updatedAt,
      });
      expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
      requests.push((await call("office", "truck-weeks?id=" + w.id)).body);
    }
    expect((await call("encoder", "stock-requests")).body.rows).toHaveLength(0);
    const denied = await call("encoder", "stock-requests/approve", {
      id: requests[0].id,
      baseUpdatedAt: requests[0].updatedAt,
    });
    expect(denied.status).toBe(403);
    const approvals = await Promise.all(
      requests.slice(0, 8).map((w, i) =>
        call("manager", "stock-requests/approve", {
          id: w.id,
          baseUpdatedAt: w.updatedAt,
          lines: [{ productId: product.id, approvedBase: i === 0 ? 64 : 100 }],
        }),
      ),
    );
    approvals.forEach((r) =>
      expect(r.status, JSON.stringify(r.body)).toBe(200),
    );
    const serials = approvals
      .map((r) => Number(r.body.number.split("-").at(-1)))
      .sort((a, b) => a - b);
    expect(serials).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(new Set(approvals.map((r) => r.body.number)).size).toBe(8);
    expect(approvals.every((r) => r.body.number.startsWith("STR-D1-"))).toBe(
      true,
    );
    // Fail AFTER allocation: the document, number and audit must all roll back.
    const ninth = requests[8];
    await db.unsafe(
      `create function sample_fail_stock_approval() returns trigger language plpgsql as $$ begin if new.action='stock_request.approve' and new.entity_id='${ninth.id}' then raise exception 'SAMPLE rollback'; end if; return new; end $$; create trigger sample_fail_stock_approval before insert on audit_logs for each row execute function sample_fail_stock_approval()`,
    );
    expect(
      (
        await call("manager", "stock-requests/approve", {
          id: ninth.id,
          baseUpdatedAt: ninth.updatedAt,
        })
      ).status,
    ).toBe(500);
    expect(
      (await call("office", "truck-weeks?id=" + ninth.id)).body.requestStatus,
    ).toBe("submitted");
    const [sequence] =
      await db`select last_value from document_sequences where doc_type='STR' and location_code='D1'`;
    expect(sequence.last_value).toBe(8);
    await db.unsafe(
      "drop trigger sample_fail_stock_approval on audit_logs; drop function sample_fail_stock_approval()",
    );
    const key = crypto.randomUUID(),
      body = { id: ninth.id, baseUpdatedAt: ninth.updatedAt };
    const replay = await Promise.all([
      call("manager", "stock-requests/approve", body, key),
      call("manager", "stock-requests/approve", body, key),
    ]);
    expect(replay[0].status).toBe(200);
    expect(replay[1].body).toEqual(replay[0].body);
    expect(replay[0].body.number.endsWith("-0009")).toBe(true);
    const approved = (await call("encoder", "stock-requests")).body;
    expect(approved.rows).toHaveLength(9);
    expect(
      approved.rows.every((/** @type {any} */ w) => w.totals.servedBase === 0),
    ).toBe(true);
    const first = approved.rows.find(
      (/** @type {any} */ w) => w.id === requests[0].id,
    );
    const encoded = await call("encoder", "stock-requests/encode", {
      id: first.id,
      baseUpdatedAt: first.updatedAt,
      sapOrderReference: "0000123456",
    });
    expect(encoded.status, JSON.stringify(encoded.body)).toBe(200);
    const read = (await call("encoder", "truck-weeks?id=" + first.id)).body;
    expect(read.requestFacts.sapOrderReference).toBe("0000123456");
    expect(read.encoderFacts).toMatchObject({
      name: "SAMPLE encoder",
      sapOrderReference: "0000123456",
    });
    const printed = await call(
      "encoder",
      `truck-weeks?id=${first.id}&format=print&report=request`,
    );
    expect(printed.status).toBe(200);
    expect(read.lines[0]).toMatchObject({
      requestedBase: 100,
      approvedBase: 64,
    });
    expect(printed.body).toContain(
      '<th>Asked</th><th class="approved">Approved</th>',
    );
    expect(printed.body).toContain(
      '<td>PC</td><td>100</td><td class="approved"><strong>64</strong></td><td>30</td>',
    );
    expect(printed.body).not.toContain("<strong>100</strong>");
    for (const text of [
      read.stockTransferNumber,
      "A4 portrait",
      "Additional stock",
      "Leftover / carried over",
      "SAMPLE manager",
      "SAMPLE encoder",
      "0000123456",
      "Customer returns",
      "signature",
    ])
      expect(printed.body).toContain(text);
    await db`update products set name='CHANGED' where id=${product.id}`;
    expect(
      (
        await call(
          "encoder",
          `truck-weeks?id=${first.id}&format=print&report=request`,
        )
      ).body,
    ).toBe(printed.body);
    const edited = await call("encoder", "stock-requests/encode", {
      id: first.id,
      baseUpdatedAt: read.updatedAt,
      sapOrderReference: "0000123457",
    });
    expect(edited.status).toBe(200);
    const editedRead = (await call("encoder", "truck-weeks?id=" + first.id))
      .body;
    expect(editedRead.requestFacts.sapOrderReference).toBe("0000123457");
    expect(editedRead.encoderFacts.sapOrderReference).toBe("0000123457");
    const editAudits =
      await db`select details from audit_logs where entity_id=${first.id} and action='stock_request.encode' order by created_at desc limit 1`;
    const editAudit = JSON.parse(editAudits[0].details);
    expect(editAudit.before.sapOrderReference).toBe("0000123456");
    expect(editAudit.after.encoder_facts.sapOrderReference).toBe("0000123457");
    expect(
      (
        await call("encoder", "stock-requests/settings", {
          seriesScope: "company",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await call("office", "stock-requests/settings", {
          seriesScope: "company",
        })
      ).status,
    ).toBe(200);
    expect((await call("office", "stock-requests")).body.seriesScope).toBe(
      "company",
    );
    const company = await Promise.all(
      requests.slice(9).map((w) =>
        call("manager", "stock-requests/approve", {
          id: w.id,
          baseUpdatedAt: w.updatedAt,
        }),
      ),
    );
    expect(company.map((r) => r.status)).toEqual([200, 200]);
    expect(company.every((r) => r.body.number.startsWith("STR-COMPANY-"))).toBe(
      true,
    );
    expect(
      company.map((r) => Number(r.body.number.split("-").at(-1))).sort(),
    ).toEqual([1, 2]);
    // Repeated weeks retain the previous total need, rather than subtracting the same carry twice.
    await db`update truck_weeks set counted_at=now(),status='counted' where id=${first.id}`;
    await db`update truck_week_lines set counted_base=20,remaining_stock=${{ unsold: 20, damaged: 0, expired: 0, customerReturns: 0 }} where week_id=${first.id}`;
    const suggestion = await call(
      "office",
      `stock-requests/leftover?salespersonProfileId=${people.seller.id}&vehicleId=${vehicles[0]}&weekStart=2027-12-20`,
    );
    expect(suggestion.status).toBe(200);
    expect(suggestion.body.lines[0]).toMatchObject({
      targetBase: 120,
      suggestedBase: 100,
    });
    const page1 = (await call("encoder", "stock-requests?limit=2")).body;
    const page2 = (
      await call(
        "encoder",
        "stock-requests?limit=2&before=" + encodeURIComponent(page1.nextCursor),
      )
    ).body;
    expect(page1.rows).toHaveLength(2);
    expect(page2.rows).toHaveLength(2);
    expect(
      new Set(
        [...page1.rows, ...page2.rows].map((/** @type {any} */ w) => w.id),
      ).size,
    ).toBe(4);
    expect(page2.totals).toEqual(page1.totals);
    expect(page1.totals.preparing).toBe(10);
    expect(
      (await call("encoder", "stock-requests?before=not-a-cursor")).status,
    ).toBe(400);
    const audits =
      await db`select action,details from audit_logs where entity_id=${first.id}`;
    for (const action of [
      "stock_request.save",
      "stock_request.submit",
      "stock_request.approve",
      "stock_request.encode",
    ])
      expect(audits.some((/** @type {any} */ a) => a.action === action)).toBe(
        true,
      );
    expect(
      (await db`select count(*)::int as n from inventory_movements`)[0].n,
    ).toBe(0);
  } finally {
    await h.close();
  }
});
