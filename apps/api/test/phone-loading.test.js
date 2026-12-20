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

test("SP-0385 a real checker downloads, partially loads, retries and closes with zero using signed phone sync", async () => {
  const h = await startHarness({ installers: [org, truckweek, van] });
  try {
    const f = await loadingFixture(h),
      db = h.db;
    const detail = (await f.call("checker", `?id=${f.id}`)).body;
    expect(
      (
        await f.call("approver", "/approve-loading", {
          id: f.id,
          baseUpdatedAt: detail.updatedAt,
          tripId: f.trip,
        })
      ).status,
    ).toBe(200);
    // The old fixture called an admin "checker"; exercise the actual restricted role.
    await db`update profiles set role='checker' where id=${f.people.checker.id}`;
    await db`update employee_assignments set role='checker' where profile_id=${f.people.checker.id}`;
    const key = await deviceKey();
    const deviceId = await registerDevice(h, {
      profileId: f.people.checker.id,
      orgUnitId: f.unit,
      key,
    });
    const login = await nativeSignIn(
      h,
      f.people.checker.email,
      f.password,
      "field-android",
      { keyId: key.keyId, publicKeySpki: key.publicKeySpki },
    );
    expect(login.res.status).toBe(200);
    const access = login.body.accessToken,
      who = { access, deviceId, key };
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
    const pull = () =>
      signedPost(h, who, "/api/sync/pull", {
        version: 2,
        app: "field-android",
        deviceId,
        since: null,
        pageCursor: null,
        scopes: [
          {
            scopeId: me.scope.id,
            projection: "field.truckweek",
            params: { serviceDate: f.day },
          },
        ],
        limit: 128,
      });
    const first = await pull();
    expect(first.res.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.bundles[0].data.loadings[0]).toMatchObject({
      id: f.id,
      seller: "SAMPLE seller",
    });
    const make = (/** @type {any[]} */ lines) => ({
      clientOpId: crypto.randomUUID(),
      opType: "truckweek.load",
      clientTime: Date.now(),
      dependsOn: [],
      payload: { weekId: f.id, lines },
    });
    const push = (/** @type {any} */ op) =>
      signedPost(h, who, "/api/sync/push", {
        version: 2,
        app: "field-android",
        deviceId,
        scopeId: me.scope.id,
        operations: [op],
      });
    const partial = make([{ productId: f.products[0], loadedBase: 8 }]);
    expect((await push(partial)).body.results[0].status).toBe("applied");
    expect((await push(partial)).body.results[0].status).toBe("duplicate");
    const next = (await pull()).body.bundles[0].data.loadings[0];
    expect(
      next.lines.find((/** @type {any} */ l) => l.productId === f.products[0])
        .loadedBase,
    ).toBe(8);
    expect(
      next.lines.find((/** @type {any} */ l) => l.productId === f.products[1])
        .loadedBase,
    ).toBe(null);
    // No new stock can be written over an already entered line.
    expect(
      (await push(make([{ productId: f.products[0], loadedBase: 9 }]))).body
        .results[0].status,
    ).toBe("rejected");
    expect(
      (await push(make([{ productId: f.products[1], loadedBase: 0 }]))).body
        .results[0].status,
    ).toBe("applied");
    expect((await pull()).body.bundles[0].data.loadings).toHaveLength(0);
    expect(
      (await db`select status from truck_week_loading where week_id=${f.id}`)[0]
        .status,
    ).toBe("closed");
    expect(
      (
        await db`select count(*)::int n from inventory_movements where source_type='truck_week_loading'`
      )[0].n,
    ).toBe(1);
    expect(
      (
        await db`select physical_base::text q from inventory_balances where product_id=${f.products[0]} and location_id=${f.van}`
      )[0].q,
    ).toBe("8");
    // The new phone path does not grant a checker general office stock management.
    expect((await f.call("checker", "/save", f.request)).status).toBe(403);
    await db`update registered_devices set status='suspended' where id=${deviceId}`;
    const denied = await push(partial);
    expect(denied.res.status).toBe(403);
  } finally {
    await h.close();
  }
});
