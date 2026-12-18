import { test, expect } from "bun:test";
import { startHarness } from "./harness.js";
import { loadingFixture } from "./truck-loading-fixture.js";
import { install as org } from "../src/domains/org/index.js";
import { install as truckweek } from "../src/domains/truckweek/index.js";
import { install as van } from "../src/domains/van/index.js";

/** @param {any} h @param {any} f @param {string} who @param {string} action @param {any} body */
async function request(h, f, who, action, body) {
  const res = await h.fetch(`/api/v1/stock-requests/${action}`, {
    method: "POST",
    headers: {
      cookie: f.people[who].cookie,
      "content-type": "application/json",
      "idempotency-key": crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

test("SP-0374 existing loading approval numbers the request before loading", async () => {
  const h = await startHarness({ installers: [org, truckweek, van] });
  try {
    const f = await loadingFixture(h);
    const w = (await f.call("checker", `?id=${f.id}`)).body;
    expect(
      (
        await f.call("approver", "/approve-loading", {
          id: f.id,
          tripId: f.trip,
          baseUpdatedAt: w.updatedAt,
        })
      ).status,
    ).toBe(200);
    const read = (await f.call("checker", `?id=${f.id}`)).body;
    expect(read.requestStatus).toBe("approved");
    expect(read.stockTransferNumber).toStartWith("STR-SAMPLE-DEPOT-");
    expect(read.requestApproval.name).toBe("SAMPLE approver");
    expect(read.totals.servedBase).toBe(0);
    expect(read.loading.status).toBe("approved");
    expect(
      (
        await h.db`select count(*)::int n from audit_logs where entity_id=${f.id} and action='stock_request.approve'`
      )[0].n,
    ).toBe(1);
    // Only the fixture opening balance exists; approval itself never posts stock.
    expect(
      (await h.db`select count(*)::int n from inventory_movements`)[0].n,
    ).toBe(1);
  } finally {
    await h.close();
  }
});

test("SP-0374 early encoder preparation survives loading approval without a second request number", async () => {
  const h = await startHarness({ installers: [org, truckweek, van] });
  try {
    const f = await loadingFixture(h);
    const detail = async () => (await f.call("checker", `?id=${f.id}`)).body;
    let w = await detail();
    expect(
      (
        await request(h, f, "checker", "submit", {
          id: f.id,
          baseUpdatedAt: w.updatedAt,
        })
      ).status,
    ).toBe(200);
    w = await detail();
    expect(
      (
        await request(h, f, "checker", "approve", {
          id: f.id,
          baseUpdatedAt: w.updatedAt,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(h, f, "approver", "approve", {
          id: f.id,
          baseUpdatedAt: w.updatedAt,
        })
      ).status,
    ).toBe(200);
    w = await detail();
    expect(
      (
        await request(h, f, "checker", "encode", {
          id: f.id,
          baseUpdatedAt: w.updatedAt,
          sapOrderReference: "0000123456",
        })
      ).status,
    ).toBe(200);
    const encoded = await detail();
    expect(encoded.totals.servedBase).toBe(0);
    expect(
      (
        await f.call("approver", "/approve-loading", {
          id: f.id,
          tripId: f.trip,
          baseUpdatedAt: encoded.updatedAt,
        })
      ).status,
    ).toBe(200);
    const loading = await detail();
    expect(loading.stockTransferNumber).toBe(encoded.stockTransferNumber);
    expect(loading.requestApproval).toEqual(encoded.requestApproval);
    expect(loading.encoderFacts).toEqual(encoded.encoderFacts);
    expect(
      (
        await h.db`select facts from truck_week_loading where week_id=${f.id}`
      )[0].facts.sapOrderReference,
    ).toBe("0000123456");
    expect(
      (
        await h.db`select last_value from document_sequences where doc_type='STR'`
      )[0].last_value,
    ).toBe(1);
    expect(
      (
        await h.db`select count(*)::int n from audit_logs where entity_id=${f.id} and action='stock_request.approve'`
      )[0].n,
    ).toBe(1);
    expect(
      (
        await f.call("checker", "/load", {
          id: f.id,
          lines: f.products.map((productId) => ({ productId, loadedBase: 8 })),
        })
      ).status,
    ).toBe(200);
    expect((await detail()).totals.servedBase).toBe(16);
  } finally {
    await h.close();
  }
});

test("SP-0374 creator, submitter and salesman cannot approve via either command or consume numbers", async () => {
  const h = await startHarness({ installers: [org, truckweek, van] });
  try {
    const f = await loadingFixture(h);
    // A different office person submits the creator's request. Both remain excluded.
    for (const name of ["approver", "seller"]) {
      await h.db`update profiles set role='super_admin' where id=${f.people[name].id}`;
      await h.db`update employee_assignments set role='super_admin' where profile_id=${f.people[name].id}`;
    }
    const detail = async () => (await f.call("checker", `?id=${f.id}`)).body;
    const draft = await detail();
    expect(
      (
        await request(h, f, "approver", "submit", {
          id: f.id,
          baseUpdatedAt: draft.updatedAt,
        })
      ).status,
    ).toBe(200);
    const submitted = await detail();
    const before = (await h.db`select * from truck_weeks where id=${f.id}`)[0];
    expect(before.request_submission.profileId).toBe(f.people.approver.id);
    const logs = (
      await h.db`select count(*)::int n from audit_logs where entity_id=${f.id}`
    )[0].n;
    for (const who of ["checker", "approver", "seller"]) {
      expect(
        (
          await request(h, f, who, "approve", {
            id: f.id,
            baseUpdatedAt: submitted.updatedAt,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await f.call(who, "/approve-loading", {
            id: f.id,
            tripId: f.trip,
            baseUpdatedAt: submitted.updatedAt,
          })
        ).status,
      ).toBe(403);
    }
    expect(await detail()).toEqual(submitted);
    expect((await h.db`select * from truck_weeks where id=${f.id}`)[0]).toEqual(
      before,
    );
    expect(
      (
        await h.db`select count(*)::int n from document_sequences where doc_type in ('STR','TRF')`
      )[0].n,
    ).toBe(0);
    expect(
      (await h.db`select count(*)::int n from truck_week_loading`)[0].n,
    ).toBe(0);
    expect(
      (
        await h.db`select count(*)::int n from audit_logs where entity_id=${f.id}`
      )[0].n,
    ).toBe(logs);
  } finally {
    await h.close();
  }
});

test("SP-0374 upgrade retains existing loading numbers and audits the imported approval once", async () => {
  const h = await startHarness({ installers: [org, truckweek, van] });
  try {
    const f = await loadingFixture(h);
    const w = (await f.call("checker", `?id=${f.id}`)).body;
    expect(
      (
        await f.call("approver", "/approve-loading", {
          id: f.id,
          tripId: f.trip,
          baseUpdatedAt: w.updatedAt,
        })
      ).status,
    ).toBe(200);
    // Recreate the pre-SP-0374 row shape: loading already approved, new columns at defaults.
    await h.db`update truck_weeks set request_status='draft',stock_transfer_number=null,request_approval=null where id=${f.id}`;
    const sql = await Bun.file(
      new URL(
        "../../../packages/db/migrations/0867_stock_request_loading_compat.sql",
        import.meta.url,
      ),
    ).text();
    await h.db.begin(async (db) => {
      await db.unsafe(sql);
    });
    await h.db.begin(async (db) => {
      await db.unsafe(sql);
    });
    const after = (await f.call("checker", `?id=${f.id}`)).body;
    expect(after.requestStatus).toBe("approved");
    expect(after.stockTransferNumber).toBe(after.loading.number);
    expect(after.requestApproval.name).toBe("SAMPLE approver");
    expect(after.totals.servedBase).toBe(0);
    expect(
      (
        await h.db`select count(*)::int n from audit_logs where entity_id=${f.id} and action='stock_request.loading_imported'`
      )[0].n,
    ).toBe(1);
  } finally {
    await h.close();
  }
});
