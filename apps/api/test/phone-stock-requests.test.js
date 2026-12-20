import { test, expect } from "bun:test";
import { startHarness, signedPost } from "./harness.js";
import { stockRequestFixture } from "./stock-request-fixture.js";
import { install as org } from "../src/domains/org/index.js";
import {
  install as truckweek,
  mondayOf,
  manilaDay,
} from "../src/domains/truckweek/index.js";
import { install as decide } from "../src/domains/decide/index.js";

test("SP-0373 signed request, rejection, revision, adjusted approval, same existing loading record", async () => {
  const h = await startHarness({ installers: [org, truckweek, decide] });
  try {
    const f = await stockRequestFixture(h),
      day = manilaDay(Date.now()),
      id = crypto.randomUUID();
    const payload = {
      requestId: id,
      expectedRevision: 0,
      vehicleId: f.vehicle,
      weekStart: mondayOf(day),
      submit: true,
      lines: [{ productId: f.productId, requestedBase: 12 }],
      pullout: [{ productId: f.productId, quantityBase: 3 }],
      notes: "SAMPLE remaining stock",
    };
    /** @param {string} name @param {string} path @param {any} [body] */
    async function office(
      name,
      path,
      body = undefined,
      key = crypto.randomUUID(),
    ) {
      const res = await h.fetch("/api/v1/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          cookie: f.people[name].cookie,
          "content-type": "application/json",
          "idempotency-key": key,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: res.status, body: await res.json() };
    }
    /** @param {any} p */
    async function push(p, op = crypto.randomUUID(), at = Date.now()) {
      const r = await signedPost(h, f.who, "/api/sync/push", {
        version: 2,
        app: "field-android",
        deviceId: f.who.deviceId,
        scopeId: f.scopeId,
        operations: [
          {
            clientOpId: op,
            opType: "truckweek.request",
            clientTime: at,
            dependsOn: [],
            payload: p,
          },
        ],
      });
      expect(r.res.status, JSON.stringify(r.body)).toBe(200);
      return r.body.results[0];
    }
    async function pull() {
      const r = await signedPost(h, f.who, "/api/sync/pull", {
        version: 2,
        app: "field-android",
        deviceId: f.who.deviceId,
        since: null,
        pageCursor: null,
        scopes: [
          {
            scopeId: f.scopeId,
            projection: "field.truckweek",
            params: { serviceDate: day },
          },
        ],
        limit: 100,
      });
      expect(r.res.status, JSON.stringify(r.body)).toBe(200);
      return r.body.bundles[0].data;
    }
    expect((await pull()).requests).toEqual([]);
    const op = crypto.randomUUID(),
      at = Date.now();
    expect((await push(payload, op, at)).status).toBe("applied");
    expect((await push(payload, op, at)).status).toBe("duplicate");
    let r = (await office("cdm", `stock-requests?id=${id}`)).body;
    expect(r).toMatchObject({ status: "submitted", revision: 1 });
    expect(r.number).toMatch(/^SRQ-SUNPRIDE-/);
    expect(r.pullout).toMatchObject([
      { productId: f.productId, quantityBase: 3 },
    ]);
    expect(r.notes).toBe("SAMPLE remaining stock");
    expect(
      (await h.db`select leftover_facts from truck_weeks where id=${id}`)[0]
        .leftover_facts.lines,
    ).toEqual([]);
    const draftPrint = await h.fetch(
      `/api/v1/truck-weeks?id=${id}&format=print&report=request`,
      { headers: { cookie: f.people.cdm.cookie } },
    );
    expect(draftPrint.status).toBe(200);
    const paper = await draftPrint.text();
    for (const text of [
      r.number,
      "Remaining stock to pull out",
      "SAMPLE remaining stock",
      "Approved",
      "Counted",
    ])
      expect(paper).toContain(text);
    for (const name of ["other", "foreign"]) {
      expect((await office(name, `stock-requests?id=${id}`)).status).toBe(403);
      expect((await office(name, "stock-requests")).body.rows).toEqual([]);
    }
    const decision = { id, expectedRevision: 1, verdict: "approve" };
    for (const name of ["seller", "foreign"])
      expect(
        (await office(name, "stock-requests/decide", decision)).status,
      ).toBe(403);
    // Even a CDM who has a review grant cannot decide their own request.
    await h.db`update truck_weeks set salesperson_profile_id=${f.people.cdm.id} where id=${id}`;
    expect(
      (await office("cdm", `stock-requests?id=${id}`)).body.canDecide,
    ).toBe(false);
    expect(
      (await office("cdm", "stock-requests/decide", decision)).status,
    ).toBe(403);
    await h.db`update truck_weeks set salesperson_profile_id=${f.people.seller.id} where id=${id}`;
    expect(
      (
        await office("cdm", "stock-requests/decide", {
          ...decision,
          verdict: "reject",
          reason: "",
        })
      ).status,
    ).toBe(422);
    const inbox = (await office("cdm", "decide/inbox")).body,
      item = inbox.items.find(
        (/** @type {any} */ i) => i.kind === "stock_request",
      );
    expect(item.ref).toBe(id);
    expect(inbox.counts.stock_request).toBe(1);
    const rejected = await office("cdm", "decide/act", {
      id: item.id,
      expectedRevision: 1,
      verdict: "reject",
      reason: "SAMPLE reduce the quantity",
      idempotencyKey: crypto.randomUUID(),
    });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    let phone = await pull();
    expect(phone.requests[0]).toMatchObject({
      id,
      status: "rejected",
      rejectionReason: "SAMPLE reduce the quantity",
      revision: 2,
    });
    expect((await push({ ...payload, expectedRevision: 1 })).status).toBe(
      "rejected",
    );
    expect(
      (
        await push({
          ...payload,
          expectedRevision: 2,
          submit: false,
          lines: [{ productId: f.productId, requestedBase: 10 }],
        })
      ).status,
    ).toBe("applied");
    expect((await pull()).requests[0].status).toBe("revised");
    for (const pullout of [
      [{ productId: f.productId, quantityBase: -1 }],
      [
        { productId: f.productId, quantityBase: 1 },
        { productId: f.productId, quantityBase: 2 },
      ],
    ])
      expect(
        (await push({ ...payload, expectedRevision: 3, pullout })).status,
      ).toBe("rejected");
    expect((await pull()).requests[0].revision).toBe(3);
    expect(
      (
        await push({
          ...payload,
          expectedRevision: 3,
          lines: [{ productId: f.productId, requestedBase: 10 }],
        })
      ).status,
    ).toBe("applied");
    const approval = {
        id,
        expectedRevision: 4,
        verdict: "approve",
        lines: [{ productId: f.productId, approvedBase: 8 }],
      },
      key = crypto.randomUUID();
    const approved = await office(
      "cdm",
      "stock-requests/decide",
      approval,
      key,
    );
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(
      (await office("cdm", "stock-requests/decide", approval, key)).status,
    ).toBe(200);
    expect(
      (
        await office(
          "cdm",
          "stock-requests/decide",
          { ...approval, lines: [{ productId: f.productId, approvedBase: 7 }] },
          key,
        )
      ).status,
    ).toBe(409);
    phone = await pull();
    expect(phone.requests[0]).toMatchObject({
      status: "approved",
      revision: 5,
      lines: [
        {
          requestedBase: 10,
          approvedBase: 8,
          servedBase: 0,
          countedBase: null,
        },
      ],
    });
    expect((await push({ ...payload, expectedRevision: 5 })).status).toBe(
      "rejected",
    );
    // Independent midweek requests use the same weekly/encoder/loading authority, not a second table.
    // A request saved years ago is delivered unchanged when this phone reconnects.
    const delayedId = crypto.randomUUID(),
      capturedAt = Date.parse("2000-01-03T00:00:00Z");
    expect(
      (
        await push(
          {
            ...payload,
            requestId: delayedId,
            weekStart: "2000-01-03",
            lines: [],
            pullout: [{ productId: f.productId, quantityBase: 2 }],
            deviceTime: capturedAt,
          },
          crypto.randomUUID(),
          capturedAt,
        )
      ).status,
    ).toBe("applied");
    const retained = (await pull()).requests;
    expect(retained).toHaveLength(2);
    expect(
      retained.find((/** @type {any} */ r) => r.id === delayedId),
    ).toMatchObject({
      status: "submitted",
      weekStart: "2000-01-03",
    });
    expect((await h.db`select count(*)::int n from coverage_plans`)[0].n).toBe(
      0,
    );
    expect(
      (await h.db`select count(*)::int n from inventory_balances`)[0].n,
    ).toBe(0);
    expect(
      (
        await h.db`select request_status,stock_transfer_number from truck_weeks where id=${id}`
      )[0],
    ).toMatchObject({
      request_status: "approved",
      stock_transfer_number: approved.body.number,
    });
    const audits =
      await h.db`select action from audit_logs where entity_id=${id}`;
    expect(audits.map((/** @type {any} */ x) => x.action).sort()).toEqual(
      [
        "draft",
        "submitted",
        "reject",
        "revised",
        "revised",
        "submitted",
        "approve",
      ]
        .map((x) => "stock_request." + x)
        .sort(),
    );
    // The office adds a trip to this same approved phone request; adjusted approval is used by loading.
    const trip = crypto.randomUUID();
    const [vehicle] = await h.db`select * from vehicles where id=${f.vehicle}`;
    await h.db`insert into van_trips(id,organization_id,org_unit_id,trip_number,vehicle_id,truck_location_id,source_location_id,service_date,salesperson_profile_id,salesperson_subject,status,created_by) values(${trip},'sunpride',${f.unit},'SAMPLE phone request trip',${f.vehicle},${vehicle.truck_location_id},${vehicle.home_location_id},${day},${f.people.seller.id},${f.people.seller.user},'planned','SAMPLE')`;
    let week = (await office("owner", `truck-weeks?id=${id}`)).body;
    const linked = await office("owner", "truck-weeks/save", {
      id,
      salespersonProfileId: f.people.seller.id,
      weekStart: payload.weekStart,
      vehicleId: f.vehicle,
      tripIds: [trip],
      baseUpdatedAt: week.updatedAt,
      lines: [{ productId: f.productId, requestedBase: 10, servedBase: 0 }],
    });
    expect(linked.status, JSON.stringify(linked.body)).toBe(200);
    expect(linked.body.id).toBe(id);
    week = (await office("owner", `truck-weeks?id=${id}`)).body;
    expect(week.requestFacts.pullout).toMatchObject([{ quantityBase: 3 }]);
    expect(week.requestFacts.notes).toBe("SAMPLE remaining stock");
    expect(
      (
        await office("owner", "stock-requests/encode", {
          id,
          baseUpdatedAt: week.updatedAt,
          sapOrderReference: "",
        })
      ).status,
    ).toBe(200);
    week = (await office("owner", `truck-weeks?id=${id}`)).body;
    const loading = await office("owner", "truck-weeks/approve-loading", {
      id,
      tripId: trip,
      baseUpdatedAt: week.updatedAt,
    });
    expect(loading.status, JSON.stringify(loading.body)).toBe(200);
    expect(
      Number(
        (
          await h.db`select approved_base from truck_week_loaded_lines where week_id=${id}`
        )[0].approved_base,
      ),
    ).toBe(8);
    // A transferred salesman is not readable by the old territory, including list and replay.
    await h.db`update profiles set org_unit_id=${f.foreign} where id=${f.people.seller.id}`;
    expect((await office("cdm", `stock-requests?id=${id}`)).status).toBe(403);
    expect((await office("cdm", "stock-requests")).body.rows).toEqual([]);
    expect(
      (await office("cdm", "stock-requests/decide", approval, key)).status,
    ).toBe(403);
  } finally {
    await h.close();
  }
}, 30000);
