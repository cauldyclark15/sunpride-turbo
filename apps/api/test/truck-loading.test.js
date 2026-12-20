import { encode } from "jpeg-js";
import { test, expect } from "bun:test";
import {
  startHarness,
  deviceKey,
  registerDevice,
  nativeSignIn,
  bind,
  signedPost,
} from "./harness.js";
import { loadingFixture } from "./truck-loading-fixture.js";
import { install as org } from "../src/domains/org/index.js";
import { install as truckweek } from "../src/domains/truckweek/index.js";
import { install as van } from "../src/domains/van/index.js";
import { tripDetail } from "../src/domains/van/queries.js";

test("SP-0375 partial loading, explicit zero, atomic stock/outbox, replay, closure and Field sync without a coverage plan", async () => {
  const h = await startHarness({ installers: [org, truckweek, van] });
  try {
    const f = await loadingFixture(h),
      db = h.db;
    const detail = () => f.call("checker", `?id=${f.id}`);
    const current = (await detail()).body;
    expect(
      (
        await f.call("checker", "/save", {
          ...f.request,
          baseUpdatedAt: current.updatedAt,
          lines: f.products.map((productId) => ({
            productId,
            requestedBase: 10,
            servedBase: 8,
          })),
        })
      ).status,
    ).toBe(422);
    expect(
      (await detail()).body.lines.every(
        (/** @type {any} */ l) => l.servedBase === 0,
      ),
    ).toBe(true);
    expect(
      (
        await f.call("checker", "/load", {
          id: f.id,
          lines: [{ productId: f.products[0], loadedBase: 8 }],
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await f.call("checker", "/approve-loading", {
          id: f.id,
          baseUpdatedAt: current.updatedAt,
          tripId: f.trip,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await f.call("approver", "/approve-loading", {
          id: f.id,
          baseUpdatedAt: current.updatedAt,
          tripId: f.trip,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await f.call("checker", "/save", {
          ...f.request,
          baseUpdatedAt: current.updatedAt,
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await f.call("seller", "/load", {
          id: f.id,
          lines: [{ productId: f.products[0], loadedBase: 8 }],
        })
      ).status,
    ).toBe(403);
    for (const lines of [
      [],
      [{ productId: f.products[0], loadedBase: null }],
      [{ productId: f.products[0], loadedBase: -1 }],
      [{ productId: f.products[0], loadedBase: 1.5 }],
      [
        { productId: f.products[0], loadedBase: 8 },
        { productId: f.products[0], loadedBase: 8 },
      ],
    ])
      expect(
        (await f.call("checker", "/load", { id: f.id, lines })).status,
      ).toBe(400);
    const before = await db`select count(*)::int n from inventory_movements`;
    // If the second product fails, no first product is posted, no request quantity or audit advances.
    expect(
      (
        await f.call("checker", "/load", {
          id: f.id,
          lines: [
            { productId: f.products[0], loadedBase: 8 },
            { productId: f.products[1], loadedBase: 21 },
          ],
        })
      ).status,
    ).toBe(422);
    expect(
      (await db`select count(*)::int n from inventory_movements`)[0].n,
    ).toBe(before[0].n);
    expect(
      (await detail()).body.loading.lines.every(
        (/** @type {any} */ l) => l.loadedBase === null,
      ),
    ).toBe(true);
    // A real stored photo is request-bound; a forged file id is refused.
    expect(
      (
        await f.call("checker", "/load", {
          id: f.id,
          lines: [
            {
              productId: f.products[0],
              loadedBase: 8,
              photoFileId: crypto.randomUUID(),
            },
          ],
        })
      ).status,
    ).toBe(403);
    const photo = await h.fetch(
      `/api/v1/truck-weeks/loading-photo?id=${f.id}`,
      {
        method: "POST",
        headers: {
          cookie: f.people.checker.cookie,
          "content-type": "image/jpeg",
        },
        body: new Uint8Array(
          encode(
            { width: 1, height: 1, data: Buffer.from([220, 20, 20, 255]) },
            80,
          ).data,
        ),
      },
    );
    expect(photo.status).toBe(200);
    const fileId = (await photo.json()).fileId;
    const key = crypto.randomUUID(),
      body = {
        id: f.id,
        lines: [
          { productId: f.products[0], loadedBase: 8, photoFileId: fileId },
        ],
      };
    const replies = await Promise.all([
      f.call("checker", "/load", body, key),
      f.call("checker", "/load", body, key),
    ]);
    expect(replies[0].status, JSON.stringify(replies[0])).toBe(200);
    expect(replies[1]).toEqual(replies[0]);
    expect(replies[0].body.status).toBe("loading");
    expect((await f.call("checker", "/load", body)).status).toBe(409);
    let d = (await detail()).body;
    expect(d.loading.status).toBe("loading");
    expect(
      d.loading.lines.find(
        (/** @type {any} */ l) => l.productId === f.products[0],
      ),
    ).toMatchObject({
      approvedBase: 10,
      loadedBase: 8,
      varianceBase: -2,
      vanOnHandBase: 8,
      photoFileId: fileId,
    });
    expect(
      d.loading.lines.find(
        (/** @type {any} */ l) => l.productId === f.products[1],
      ).loadedBase,
    ).toBe(null);
    expect(
      (
        await f.call("checker", "/load", {
          id: f.id,
          lines: [{ productId: f.products[1], loadedBase: 0 }],
        })
      ).body.status,
    ).toBe("closed");
    d = (await detail()).body;
    expect(d.loading.closedAt).toBeNumber();
    expect(
      d.loading.lines.find(
        (/** @type {any} */ l) => l.productId === f.products[1],
      ),
    ).toMatchObject({
      approvedBase: 10,
      loadedBase: 0,
      varianceBase: -10,
      vanOnHandBase: 0,
      movementId: null,
    });
    expect(
      (
        await db`select count(*)::int n from inventory_movements where source_type='truck_week_loading'`
      )[0].n,
    ).toBe(1);
    const balances =
      await db`select location_id,physical_base::text q from inventory_balances where product_id=${f.products[0]} order by location_id`;
    expect(
      balances.find((/** @type {any} */ b) => b.location_id === f.depot).q,
    ).toBe("12");
    expect(
      balances.find((/** @type {any} */ b) => b.location_id === f.van).q,
    ).toBe("8");
    const queued =
      await db`select e.* from integration_events e join inventory_movements m on m.id=e.movement_id where m.source_type='truck_week_loading'`;
    expect(queued).toHaveLength(1);
    expect(queued[0].status).toBe("pending");
    const web = await tripDetail(db, f.people.checker.actor, f.trip);
    expect(
      web.stock.find((/** @type {any} */ l) => l.productId === f.products[0])
        ?.loaded.base,
    ).toBe("8");
    expect(
      (
        await h.fetch(
          `/api/v1/truck-weeks/loading-photo?id=${f.id}&fileId=${fileId}`,
          { headers: { cookie: f.people.checker.cookie } },
        )
      ).status,
    ).toBe(200);
    const logs =
      await db`select action from audit_logs where entity_id=${f.id}`;
    for (const action of [
      "truckweek.save",
      "truckweek.loading.approved",
      "truckweek.loading.saved",
      "truckweek.loading.closed",
      "truckweek.loading.photo",
    ])
      expect(logs.map((/** @type {any} */ r) => r.action)).toContain(action);
    const k = await deviceKey();
    const deviceId = await registerDevice(h, {
      profileId: f.people.seller.id,
      orgUnitId: f.unit,
      key: k,
    });
    const login = await nativeSignIn(
      h,
      f.people.seller.email,
      f.password,
      "field-android",
      { keyId: k.keyId, publicKeySpki: k.publicKeySpki },
    );
    expect(login.res.status).toBe(200);
    const access = login.body.accessToken;
    expect((await bind(h, access, deviceId, k)).body.bindingStatus).toBe(
      "bound",
    );
    const me = await (
      await h.fetch("/api/me", {
        headers: {
          authorization: "Bearer " + access,
          "x-app": "field-android",
          "x-device-key-id": k.keyId,
        },
      })
    ).json();
    const pulled = await signedPost(
      h,
      { access, deviceId, key: k },
      "/api/sync/pull",
      {
        version: 2,
        app: "field-android",
        deviceId,
        since: null,
        pageCursor: null,
        scopes: [
          {
            scopeId: me.scope.id,
            projection: "van.bundle",
            params: { serviceDate: f.day },
          },
        ],
        limit: 128,
      },
    );
    expect(pulled.res.status, JSON.stringify(pulled.body)).toBe(200);
    const stock = pulled.body.bundles[0].data.truckStock;
    expect(
      stock.find((/** @type {any} */ l) => l.productId === f.products[0])
        .availableBase,
    ).toBe("8");
    const startAt = Date.now();
    const started = await signedPost(
      h,
      { access, deviceId, key: k },
      "/api/sync/push",
      {
        version: 2,
        app: "field-android",
        deviceId,
        scopeId: me.scope.id,
        operations: [
          {
            clientOpId: crypto.randomUUID(),
            opType: "trip.start",
            clientTime: startAt,
            dependsOn: [],
            payload: {
              tripId: f.trip,
              deviceTime: startAt,
              vehicleConfirmed: true,
              routeConfirmed: true,
            },
          },
        ],
      },
    );
    expect(started.body.results[0].status, JSON.stringify(started.body)).toBe(
      "applied",
    );
    expect(
      (await db`select status from van_trips where id=${f.trip}`)[0].status,
    ).toBe("active");
    if (process.env.SP_LOADING_PROOF)
      await Bun.write(
        process.env.SP_LOADING_PROOF,
        JSON.stringify(
          {
            week: d,
            webStock: web.stock,
            phoneStock: stock,
            queued: queued.map((/** @type {any} */ r) => ({
              id: r.id,
              status: r.status,
            })),
            audit: logs,
          },
          null,
          2,
        ),
      );
  } finally {
    await h.close();
  }
}, 60000);

test("SP-0375 an all-zero load closes without movements, and an empty request cannot be approved", async () => {
  const h = await startHarness({ installers: [org, truckweek, van] });
  try {
    const f = await loadingFixture(h);
    const d = (await f.call("checker", `?id=${f.id}`)).body;
    const approval = { id: f.id, tripId: f.trip, baseUpdatedAt: d.updatedAt };
    // No phantom approval or accidental empty-document closure.
    await h.db`delete from truck_week_lines where week_id=${f.id}`;
    expect(
      (await f.call("approver", "/approve-loading", approval)).status,
    ).toBe(400);
    expect(
      (await h.db`select count(*)::int n from truck_week_loading`)[0].n,
    ).toBe(0);
    for (const productId of f.products)
      await h.db`insert into truck_week_lines(week_id,product_id,requested_base,served_base) values(${f.id},${productId},10,0)`;
    expect(
      (await f.call("approver", "/approve-loading", approval)).status,
    ).toBe(200);
    const loaded = await f.call("checker", "/load", {
      id: f.id,
      lines: f.products.map((productId) => ({ productId, loadedBase: 0 })),
    });
    expect(loaded.body).toMatchObject({ status: "closed", movementId: null });
    expect(
      (
        await h.db`select count(*)::int n from inventory_movements where source_type='truck_week_loading'`
      )[0].n,
    ).toBe(0);
    const after = (await f.call("checker", `?id=${f.id}`)).body;
    expect(
      after.loading.lines.every(
        (/** @type {any} */ l) => l.loadedBase === 0 && l.vanOnHandBase === 0,
      ),
    ).toBe(true);
    expect(
      (
        await h.db`select count(*)::int n from audit_logs where entity_id=${f.id} and action='truckweek.loading.closed'`
      )[0].n,
    ).toBe(1);
  } finally {
    await h.close();
  }
}, 60000);

test("SP-0377 Sunday requests stay in their own seven-day week without a coverage plan", async () => {
  const h = await startHarness({ installers: [org, truckweek, van] });
  try {
    const f = await loadingFixture(h, "2026-12-20");
    expect(f.start).toBe("2026-12-14");
    expect(await h.db`select id from coverage_plans`).toHaveLength(0);
    const before = (await f.call("checker", `?id=${f.id}`)).body;
    expect(
      before.requestFacts.trips.map((/** @type {any} */ t) => t.id),
    ).toEqual([f.trip]);
    const audits =
      await h.db`select id from audit_logs where entity_id=${f.id}`;
    // Separate out-of-week SAMPLE trip; it is not a replacement for the accepted Sunday.
    const outside = crypto.randomUUID();
    await h.db`insert into van_trips(id,organization_id,org_unit_id,trip_number,vehicle_id,truck_location_id,source_location_id,service_date,salesperson_profile_id,salesperson_subject,status,created_by)
      select ${outside},organization_id,org_unit_id,'SAMPLE next-week trip',vehicle_id,truck_location_id,source_location_id,'2026-12-21',salesperson_profile_id,salesperson_subject,'planned','SAMPLE' from van_trips where id=${f.trip}`;
    const refused = await f.call("checker", "/save", {
      ...f.request,
      tripIds: [outside],
      baseUpdatedAt: before.updatedAt,
    });
    expect(refused.status).toBe(400);
    expect((await f.call("checker", `?id=${f.id}`)).body).toEqual(before);
    expect(
      await h.db`select id from audit_logs where entity_id=${f.id}`,
    ).toEqual(audits);
  } finally {
    await h.close();
  }
}, 60000);
