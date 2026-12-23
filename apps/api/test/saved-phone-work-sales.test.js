import { test, expect, afterEach } from "bun:test";
import { tx } from "@sunpride/db/client";
import { startHarness, signedPost } from "./harness.js";
import { stockRequestFixture } from "./stock-request-fixture.js";
import { domainInstallers } from "../src/domains/index.js";
import { postMovement } from "../src/domains/inventory/posting.js";
import { actorFor } from "../src/core/context.js";
import { cashExpectation, explainStock } from "../src/domains/van/facts.js";
import { today } from "../src/domains/van/model.js";
/** @type {Awaited<ReturnType<typeof startHarness>>|null} */ let closing=null;
afterEach(async()=>{const h=closing;closing=null;await h?.close();});

for (const control of ["suspend", "revoke", "person"])
  test(`SP-0419 ${control}: real sale/stock/cash authority runs only on approval, once`, async () => {
    const h = await startHarness({
      installers: domainInstallers,
      env: { SP419_RECOVERY_PROOF_ONLY: "1" },
    });
    closing=h;
      const f = await stockRequestFixture(h),
        db = h.db;
      await db`update profiles set selling=true where id=${f.people.seller.id}`;
      const [vehicle] = await db`select * from vehicles where id=${f.vehicle}`;
      const [uom] =
        await db`insert into units_of_measure(organization_id,code,name,dimension,decimal_places,active) values('sunpride','PC','Piece','count',0,true) on conflict(organization_id,code) do update set name=excluded.name returning id`;
      await db`update products set base_uom_id=${uom.id},quantity_scale=1,tracking_mode='none' where id=${f.productId}`;
      const [store] =
        await db`insert into outlets(organization_id,code,name,status,custodian_org_unit_id,created_by) values('sunpride','SAMPLE-419','SAMPLE retained-work store','active',${f.unit},'SAMPLE') returning id`;
      await db`insert into customer_profiles(outlet_id,sales_org_code,distribution_channel_code,pricing_procedure_code,updated_by) values(${store.id},'SAMPLE','SAMPLE','2',${f.people.owner.user})`;
      await db`insert into price_conditions(organization_id,vat_basis,sales_org_code,distribution_channel_code,combination,product_id,uom,unit_price_minor,source,effective_from,created_by,updated_by) values('sunpride','inclusive','SAMPLE','SAMPLE','general',${f.productId},'PC',100,'sample','2020-01-01',${f.people.owner.user},${f.people.owner.user})`;
      await db`insert into fiscal_tender_rules(org_unit_id,method,label,enabled,effective_from,sample,entered_by) values(${f.unit},'cash','Cash',true,'2020-01-01',true,${f.people.owner.id})`;
      await tx(db, async (t) =>
        postMovement(t, {
          kind: "opening_balance",
          sourceType: "sample",
          sourceId: "SP-0419",
          idempotencyKey: "SP-0419 opening",
          organizationId: "sunpride",
          actor:
            /** @type {NonNullable<Awaited<ReturnType<typeof actorFor>>>} */ (
              await actorFor(t, f.people.owner.user)
            ),
          occurredAt: Date.now(),
          lines: [
            {
              productId: f.productId,
              fromLocationId: null,
              toLocationId: vehicle.truck_location_id,
              quantityBase: 10,
              uom: "PC",
            },
          ],
        }),
      );
      const [trip] =
        await db`insert into van_trips(organization_id,org_unit_id,trip_number,vehicle_id,truck_location_id,source_location_id,service_date,salesperson_profile_id,salesperson_subject,status,started_device_id,created_by) values('sunpride',${f.unit},${"SAMPLE419-" + control},${f.vehicle},${vehicle.truck_location_id},${vehicle.home_location_id},${today()},${f.people.seller.id},${f.people.seller.user},'active',${f.who.deviceId},'SAMPLE') returning *`;
      await explainStock(db, trip, trip.id, "load", [
        { productId: f.productId, delta: 10n },
      ]);
      function op(qty = 1, serial = 1) {
        const at = Date.now();
        const total = String(qty * 100);
        return {
          clientOpId: crypto.randomUUID(),
          opType: "sale.record",
          clientTime: at,
          dependsOn: [],
          payload: {
            tripId: trip.id,
            saleId: crypto.randomUUID(),
            receiptNumber: `${trip.trip_number}-ABCDEF12-${String(serial).padStart(4, "0")}`,
            customer: { outletId: store.id },
            currency: "PHP",
            totalMinor: total,
            deviceTime: at,
            lines: [
              {
                productId: f.productId,
                quantityBase: String(qty),
                paidBase: String(qty),
                freeBase: "0",
                unitPriceMinor: "100",
                grossMinor: total,
                discountMinor: "0",
                totalMinor: total,
              },
            ],
            payment: {
              method: "cash",
              kind: "cash",
              amountMinor: total,
              tenderedMinor: total,
              changeMinor: "0",
              status: "paid",
            },
          },
        };
      }
      const before = op(),
        original = JSON.stringify(before);
      /** @param {string} path @param {any} body */
      async function office(path, body) {
        const r = await h.fetch("/api/v1/" + path, {
          method: "POST",
          headers: {
            cookie: f.people.owner.cookie,
            "content-type": "application/json",
            "idempotency-key": crypto.randomUUID(),
          },
          body: JSON.stringify(body),
        });
        return { status: r.status, body: await r.json() };
      }
      if (control === "person") {
        const [i] =
          await db`insert into access_invitations(email,role,org_unit_id,status,invited_by,profile_id,invited_at) values('seller@stock.example.test','sales',${f.unit},'accepted',${f.people.owner.user},${f.people.seller.id},now()) returning id`;
        expect(
          (await office("people/revoke", { invitationId: i.id })).status,
        ).toBe(200);
      } else
        expect(
          (
            await office("people/devices/" + control, {
              deviceId: f.who.deviceId,
              reason: "other",
            })
          ).status,
        ).toBe(200);
      const after = op(1, 2),
        badStock = op(20, 3),
        badCash = op(1, 4);
      badCash.payload.payment.amountMinor = "99";
      const originals = [before, after, badStock, badCash];
      /** @param {any[]} operations */
      async function send(operations) {
        const envelope = {
          version: 2,
          app: "field-android",
          deviceId: f.who.deviceId,
          savedWork: true,
        };
        const ch = await h.fetch("/api/devices/challenge", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(envelope),
        });
        const nonce = (await ch.json()).nonce;
        return signedPost(
          h,
          f.who,
          "/api/sync/push",
          { ...envelope, operations },
          { nonce, headers: { authorization: "" } },
        );
      }
      async function facts() {
        const [count] =
          await db`select (select count(*)::int from van_sales) as sales,(select count(*)::int from van_payments) as payments,(select count(*)::int from inventory_movements where source_type='van_sale') as movements,(select physical_base::text from inventory_balances where location_id=${vehicle.truck_location_id} and product_id=${f.productId}) as stock`;
        return { ...count, cash: String(await cashExpectation(db, trip.id)) };
      }
      const zero = {
        sales: 0,
        payments: 0,
        movements: 0,
        stock: "10",
        cash: "0",
      };
      const received = await send(originals);
      expect(received.res.status, JSON.stringify(received.body)).toBe(200);
      expect(
        received.body.results.every(
          (/** @type {any} */ r) => r.status === "review",
        ),
      ).toBe(true);
      expect(await facts()).toEqual(zero);
      const [a, b, c, d] = received.body.results;
      for (const bad of [c, d]) {
        const r = await office(`phone-work-reviews/${bad.reviewId}/decide`, {
          action: "approve",
        });
        expect(r.status, JSON.stringify(r.body)).toBe(409);
        expect(await facts()).toEqual(zero);
      }
      const approved = await Promise.all([
        office(`phone-work-reviews/${a.reviewId}/decide`, {
          action: "approve",
        }),
        office(`phone-work-reviews/${a.reviewId}/decide`, {
          action: "approve",
        }),
      ]);
      for (const r of approved)
        expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(await facts()).toEqual({
        sales: 1,
        payments: 1,
        movements: 1,
        stock: "9",
        cash: "100",
      });
      expect(
        (
          await office(`phone-work-reviews/${b.reviewId}/decide`, {
            action: "reject",
            reason: "SAMPLE: saved after switch-off",
          })
        ).status,
      ).toBe(200);
      expect(
        (await send([before, after])).body.results.map(
          (/** @type {any} */ r) => r.decision,
        ),
      ).toEqual(["approved", "rejected"]);
      expect(await facts()).toEqual({
        sales: 1,
        payments: 1,
        movements: 1,
        stock: "9",
        cash: "100",
      });
      expect(JSON.stringify(before)).toBe(original);
  });
