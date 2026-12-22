import { recordStockIn } from "./stock-in.js";
import { captureRouteStore } from "./route-stores.js";
import { modeAt } from "../storepos/model.js";
import { bindCreditDecision } from "../integration/credit.js";
import { configureSap } from "../integration/transport.js";
import {
  enqueueVanInvoice,
  enqueueVanVoidCreditMemo,
  enqueueVanCreditMemo,
  enqueueVanSettlement,
} from "../integration/posting.js";
import { invoiceForSale, enqueueSapPosting } from "../fiscal/transactions.js";
import { issueDocument } from "../fiscal/series.js";
import { enforceAuthority } from "../fiscal/authority.js";
import {
  enforceDiscount,
  saleDiscountFacts,
  enforceFinancialOverride,
  saleOverrideFacts,
  priceOverrideAmount,
} from "../fiscal/discounts.js";
import { collectionTaxReference } from "../fiscal/taxes.js";
import { validateSaleSchemes } from "./schemes.js";
import { capturePickup } from "./pickups.js";
import { configuredTender } from "../fiscal/tenders.js";
import {
  paymentParts,
  singlePaymentOf,
  splitSalePayment,
  tendersOfParts,
} from "./split-tender.js";
import { requireAvailability } from "../availability/callflow.js";
import { postMovement } from "../inventory/posting.js";
import { resolvePrice, routeCredit } from "./route-commercial.js";
import {
  confirmRouteStock,
  confirmRouteAudit,
  recordRouteCashHandin,
} from "./route-stock.js";
import { collectRouteInvoice } from "./route-collections.js";
import {
  quoteVanSchemes,
  enforceVanSchemeAuthority,
  applyVanLegal,
} from "./commercial.js";
import { accrueOrder, reverseOrder } from "../tpm/finance.js";
import { reverseReturnedVanBenefits } from "../tpm/returns.js";
import { requestOverride as consumeApproval } from "./seams.js";
import { currentDeviceActor, tripFor, outletFor } from "./access.js";
import { damagePhoto } from "./media.js";
import {
  audit,
  productFor,
  frozenProduct,
  explainStock,
  expectedStock,
  cashExpectation,
  assertNotCounted,
  assertTruckStock,
  payment,
} from "./facts.js";
import { stockCountCode } from "./approvals.js";
import {
  integer,
  safeNumber,
  uuid,
  text,
  rows,
  choice,
  refuse,
  today,
  dayString,
  extend,
  LOAD_REASONS,
  DAMAGE_REASONS,
  DAMAGE_POLICY,
  PAYMENT_METHODS,
  VOID_REASONS,
  STOCK_VARIANCE_REASONS,
  CASH_VARIANCE_REASONS,
  openingFloat,
} from "./model.js";
import { canonicalJson } from "../../core/util.js";
import { ApiError } from "../../core/errors.js";
import { OP_CODES, OpRejected } from "../../core/sync.js";
import { vanAdapter } from "../callflow/index.js";
import {
  ROUTE_OPS,
  recordRouteEvidence,
  requireTemperature,
} from "./route-evidence.js";
import {
  submitSettlement,
  manifestGap,
  tripOperationIds,
} from "./settlement.js";
import { vanRefund } from "./refunds.js";
import { saleLots } from "./lots.js";
import { validateReturnEvidence } from "./return-evidence.js";
import { receiveReload } from "./reloads.js";
import { validateBatchCount } from "./batch-count.js";
import { acceptLoad } from "./loadout.js";
import { crewGuard, recordCrewAction, switchCrew } from "./roster.js";

export const VAN_OPS = [
  "route.cash.handin",
  "route.stock.confirm",
  "route.audit.confirm",
  "route.store.capture",
  ...ROUTE_OPS,
  "reload.receive",
  "trip.start",
  "load.confirm",
  "load.accept",
  "crew.switch",
  "truck.damage",
  "sale.record",
  "sale.void",
  "return.record",
  "refund.record",
  "payment.record",
  "cash.reconcile",
  "stock.reconcile",
  "trip.close",
];
/** @param {any} db @param {any} trip @param {any} actor @param {string} kind @param {string} id @param {any[]} lines @param {string} key */
export async function movement(db, trip, actor, kind, id, lines, key) {
  const nonzero = lines
    .filter((l) => BigInt(l.quantityBase) > 0n)
    .map((l) => ({ ...l, quantityBase: safeNumber(l.quantityBase) }));
  if (!nonzero.length) return null;
  const result = await postMovement(db, {
    kind,
    sourceType:
      /** @type {Record<string,string>} */ ({
        van_load: "van_trip_load",
        pos_sale: "van_sale",
        pos_void: "van_sale_void",
        pos_return: "van_return",
        status_change: "van_damage_record",
        reversal: "van_damage_record",
        inventory_adjustment: "van_stock_count",
        van_unload: "van_trip",
      })[kind] ?? "van_trip",
    sourceId: id,
    idempotencyKey: `van:${key}`,
    occurredAt: Date.now(),
    actor: { profileId: actor.profileId, userId: actor.userId },
    organizationId: trip.organization_id,
    // The trip's depot and truck were scope-checked when the office planned it; a territory
    // seller is not in scope for an area depot, but may move stock between exactly these two.
    authorizedLocations: [
      trip.source_location_id,
      trip.truck_location_id,
    ].filter(Boolean),
    lines: nonzero,
  });
  return result.movementId;
}
/** In-place truck status change; posting allocates the source lots and keeps them. @param {any} trip @param {any} l @param {bigint} quantity @param {string} from @param {string} to */
export const statusLine = (trip, l, quantity, from, to) => ({
  productId: l.productId,
  fromLocationId: trip.truck_location_id,
  toLocationId: trip.truck_location_id,
  quantityBase: quantity,
  uom: l.uomCode ?? l.facts?.uomCode ?? "PC",
  fromStockStatus: from,
  toStockStatus: to,
  lotId: l.lotId ?? null,
});
/** A lot of this product held on the truck (same status preferred), or null. @param {any} db @param {any} trip @param {string} productId @param {string} status */
export async function truckLot(db, trip, productId, status) {
  const [row] =
    await db`select lot_id from inventory_lot_balances where product_id=${productId} and location_id=${trip.truck_location_id}
      and physical_base>0 order by (stock_status=${status}) desc, physical_base desc, lot_id limit 1`;
  if (row) return row.lot_id;
  const [loaded] =
    await db`select a.lot_id from inventory_allocations a where a.product_id=${productId} and a.to_location_id=${trip.truck_location_id}
      order by a.effective_at desc limit 1`;
  return loaded?.lot_id ?? null;
}
/**
 * Inward lines that put sold goods back on the truck under the SAME lots the sale took
 * (latest allocation first), less what earlier returns of this sale already put back.
 * Untracked products have no allocations and keep one line without a lot.
 * @param {any} db @param {any} trip @param {string} saleId @param {any} l @param {bigint} quantity @param {string} status
 */
export async function soldLotLines(db, trip, saleId, l, quantity, status) {
  /** @type {any[]} */ const sold =
    await db`select a.lot_id, sum(a.quantity_base)::text as qty, max(a.allocation_sequence) as seq
      from inventory_allocations a join inventory_movements m on m.id=a.movement_id
      where m.source_type='van_sale' and m.source_document_id=${saleId}::text and a.product_id=${l.productId}
        and a.from_location_id=${trip.truck_location_id} group by a.lot_id order by seq desc`;
  if (!sold.length) return [stockLine(trip, l, quantity, true, status)];
  /** @type {any[]} */ const back =
    await db`select a.lot_id, sum(a.quantity_base)::text as qty from inventory_allocations a join inventory_movements m on m.id=a.movement_id
      where m.source_type='van_return' and m.source_document_id in (select id::text from van_returns where sale_id=${saleId})
        and a.product_id=${l.productId} and a.to_location_id=${trip.truck_location_id} group by a.lot_id`;
  const returned = new Map(back.map((r) => [r.lot_id, BigInt(r.qty)]));
  let left = quantity;
  const lines = [];
  for (const row of sold) {
    const open = BigInt(row.qty) - (returned.get(row.lot_id) ?? 0n);
    if (open <= 0n || left <= 0n) continue;
    const take = open < left ? open : left;
    lines.push(
      stockLine(trip, { ...l, lotId: row.lot_id }, take, true, status),
    );
    left -= take;
  }
  if (left > 0n)
    refuse("Returned quantity exceeds the sold lots", "invalid_request");
  return lines;
}
/**
 * Goods that go back on the truck (void, linked return) go back at the cost the sale took them out at, so the truck's
 * average cost does not move (a line with no cost would be valued at zero and dilute it, as a refund once did).
 * A product the sale has no costed line for keeps the line as it was.
 * @param {any} db @param {any} trip @param {string} saleId @param {any[]} lines
 */
export async function atSaleCost(db, trip, saleId, lines) {
  const rows =
    await db`select l.product_id,l.unit_cost_minor::text as cost from inventory_movement_lines l join inventory_movements m on m.id=l.movement_id where m.source_type='van_sale' and m.source_document_id=${saleId}::text and l.from_location_id=${trip.truck_location_id} order by l.line_number`;
  /** @type {Map<string,string>} */ const cost = new Map();
  for (const r of rows)
    if (!cost.has(r.product_id)) cost.set(r.product_id, r.cost);
  return lines.map((l) =>
    l.unitCostMinor != null || !cost.has(l.productId)
      ? l
      : { ...l, unitCostMinor: Number(cost.get(l.productId)) },
  );
}
/** @param {any} trip @param {any} l @param {bigint} quantity @param {boolean} inward @param {string} [status] */
const stockLine = (trip, l, quantity, inward, status = "available") => ({
  productId: l.productId,
  fromLocationId: inward ? null : trip.truck_location_id,
  toLocationId: inward ? trip.truck_location_id : null,
  quantityBase: quantity,
  uom: l.uomCode ?? l.facts?.uomCode ?? "PC",
  stockStatus: status,
  lotId: l.lotId ?? null,
});
/** @param {any} db @param {any} trip @param {any} actor */
export async function finishLoad(db, trip, actor) {
  const [load] =
    await db`select * from van_trip_loads where trip_id=${trip.id} and status in ('planned','discrepancy') and deleted_at is null for update`;
  if (!load) refuse("Load is not waiting for posting");
  /** @type {any[]} */ const lines =
    await db`select * from van_trip_load_lines where load_id=${load.id} and deleted_at is null order by line_number`;
  const movementId = await movement(
    db,
    trip,
    actor,
    "van_load",
    load.id,
    lines.map((l) => ({
      productId: l.product_id,
      fromLocationId: trip.source_location_id,
      toLocationId: trip.truck_location_id,
      quantityBase: BigInt(l.actual_base ?? l.expected_base),
      uom: l.uom_code,
      lotId: l.lot_id,
      stockStatus: "available",
    })),
    `load:${load.id}`,
  );
  if (!movementId)
    refuse("A load needs a positive quantity", "invalid_request");
  await db`update van_trip_loads set status='posted',movement_id=${movementId},updated_at=now() where id=${load.id}`;
  await db`update van_trips set status='loaded',updated_at=now() where id=${trip.id}`;
  await explainStock(
    db,
    trip,
    load.id,
    "load",
    lines.map((l) => ({
      productId: l.product_id,
      delta: BigInt(l.actual_base ?? l.expected_base),
    })),
  );
  return { entityId: load.id, movementId };
}
/** @param {any} ctx @param {any} env */
export async function applyOperation(ctx, env) {
  try {
    return await dispatchOperation(ctx, env);
  } catch (error) {
    if (error instanceof ApiError && [400, 409, 422].includes(error.status)) {
      // VAN-083: a temporary refusal (e.g. waiting for the office's cash receipt) is not stored; the device retries.
      if (error.retryable && OP_CODES.includes(error.code))
        throw new OpRejected(error.code, true);
      return ctx.reject(
        OP_CODES.includes(error.code)
          ? error.code
          : error.status === 409
            ? "stock_conflict"
            : "invalid_request",
      );
    }
    throw error;
  }
}
/** @param {any} ctx @param {any} env */
async function dispatchOperation(ctx, env) {
  const { db, payload: p, op } = ctx;
  configureSap(db, env);
  const { actor, device } = await currentDeviceActor(
    db,
    ctx.actor,
    ctx.device.id,
  );
  if ((await modeAt(db, device.id))?.mode === "store")
    refuse("Switch this handheld to Van mode before van operations");
  await db`select set_config('sunpride.actor',${actor.userId},true)`;
  const routeSales = device.app === "field-android";
  actor.routeSales = routeSales;
  const trip = await tripFor(db, actor, uuid(p.tripId), "van.operate", true);
  if (
    trip.salesperson_profile_id !== actor.profileId ||
    trip.salesperson_subject !== actor.subject ||
    (trip.started_device_id && trip.started_device_id !== device.id)
  )
    refuse("This trip belongs to another seller or device", "out_of_scope");
  // Wave 1 route sales and reloads do not depend on coverage planning.
  // NF-R4-V1: a trip can be on the road with no start handheld (started by the office, seeded as already
  // on route, or after a handover cleared it). The seller's own registered van handheld, already checked
  // above, takes the trip on its first operation, so invoices, prints and the close manifest have a device.
  if (
    !trip.started_device_id &&
    ["active", "closing", "reconciling", "review_required"].includes(
      trip.status,
    )
  ) {
    await db`update van_trips set started_device_id=${device.id},updated_at=now() where id=${trip.id} and started_device_id is null`;
    trip.started_device_id = device.id;
  }
  // A carried trip and its delayed uploads have no age or calendar-day cutoff.
  // Retain the original capture time; a malformed/future timestamp is not offline work.
  if (
    !Number.isSafeInteger(p.deviceTime) ||
    p.deviceTime !== op.clientTime ||
    p.deviceTime < 0 ||
    p.deviceTime > ctx.now + 60000
  )
    refuse("Phone time is wrong. Check the clock, then retry.", "wrong_date");
  if (
    trip.status === "cancelled" ||
    (trip.status === "closed" &&
      !["route.audit.confirm", "route.cash.handin"].includes(op.opType))
  )
    refuse("Trip is closed");
  if ((p.settlementVersion ?? 0) !== trip.operations_version)
    refuse(
      "Download the trip's current operations configuration",
      "invalid_request",
    );
  if (
    ![
      "route.cash.handin",
      "route.stock.confirm",
      "route.audit.confirm",
      "load.confirm",
      "load.accept",
      "crew.switch",
      "trip.start",
      "temperature.record",
    ].includes(op.opType) &&
    !["active", "closing", "reconciling", "review_required"].includes(
      trip.status,
    )
  )
    refuse("Start the trip before recording operations");
  if (["cash.reconcile", "stock.reconcile"].includes(op.opType)) {
    // VAN-079: only the stock count depends on a damage decision (a rejection puts the goods back to sellable); cash
    // does not. While a supervisor has not decided, the stock count waits (temporary: nothing is stored, the phone
    // keeps it and sends it again) instead of being refused for good.
    if (
      op.opType === "stock.reconcile" &&
      (
        await db`select 1 from van_damage_records where trip_id=${trip.id} and status='pending_approval'`
      ).length
    )
      throw new ApiError(
        "evidence_pending_review",
        422,
        "A damage report is waiting for a supervisor decision; the stock count is checked after it is decided",
        true,
      );
    const prior =
      op.opType === "cash.reconcile"
        ? await db`select 1 from van_cash_counts where trip_id=${trip.id}`
        : await db`select 1 from van_stock_counts where trip_id=${trip.id}`;
    if (prior.length)
      refuse("This trip already has a count", "idempotency_conflict");
  }
  await crewGuard(db, device, op.opType, op.clientTime); // IP-VANDAY: a helper cannot void or close the trip
  /** @type {any} */ let result;
  if (ROUTE_OPS.includes(op.opType)) {
    if (op.opType !== "temperature.record" || trip.status !== "loading") {
      if (trip.status === "closing")
        refuse("The local settlement is already submitted");
    }
    result = await recordRouteEvidence(db, trip, actor, device, p, op);
  } else
    switch (op.opType) {
      case "route.cash.handin":
        result = await recordRouteCashHandin(
          db,
          trip,
          actor,
          device,
          p,
          op.clientOpId,
        );
        break;
      case "route.stock.confirm":
        result = await confirmRouteStock(
          db,
          trip,
          actor,
          device,
          p,
          op.clientOpId,
        );
        break;
      case "route.audit.confirm":
        result = await confirmRouteAudit(
          db,
          trip,
          actor,
          device,
          p,
          op.clientOpId,
        );
        break;
      case "trip.start": {
        const [sheet] =
          await db`select trip_id from route_day_stock_sheets where trip_id=${trip.id}`;
        if (
          routeSales &&
          sheet &&
          !(
            await db`select 1 from route_day_confirmations where trip_id=${trip.id} and kind='stock_in'`
          ).length
        )
          refuse("Check loaded stock. Then tap Confirm.");
        const [load] =
          await db`select status from van_trip_loads where trip_id=${trip.id} and deleted_at is null`;
        const [weeklyLoad] =
          await db`select 1 from truck_week_loading where trip_id=${trip.id} and status='closed'`;
        if (
          trip.status !== "loaded" ||
          (load?.status !== "posted" && !weeklyLoad && !routeSales)
        )
          refuse("Post the load before departure", "load_not_posted");
        if (p.vehicleConfirmed !== true || p.routeConfirmed !== true)
          refuse("Confirm the truck and route", "invalid_request");
        if (
          ((!routeSales && p.settlementVersion === 1) ||
            p.odometerKm !== undefined) &&
          (!Number.isFinite(p.odometerKm) || p.odometerKm < 0)
        )
          refuse("Invalid odometer", "invalid_request");
        if (p.settlementVersion === 1 && !routeSales)
          await requireTemperature(db, trip, p.deviceTime, "load_out");
        if (
          routeSales &&
          p.settlementVersion === 1 &&
          p.odometerKm == null &&
          !text(p.note)
        )
          refuse("Choose why checks were skipped", "invalid_request");
        await recordStockIn(db,trip,actor,p.stockIn);
        const openingFloatCentavos = openingFloat(p, "openingFloatCentavos");
        await db`update van_trips set status='active',opening_float_centavos=${String(openingFloatCentavos)},started_at=now(),started_device_id=${device.id},driver_name=coalesce(${text(p.driverName, 80)},driver_name),helper_name=coalesce(${text(p.helperName, 80)},helper_name),start_odometer_km=${p.odometerKm ?? null},start_note=${text(p.note)},updated_at=now() where id=${trip.id}`;
        result = { entityId: trip.id };
        break;
      }
      case "load.confirm": {
        const [load] =
          await db`select * from van_trip_loads where id=${uuid(p.loadId)} and trip_id=${trip.id} and deleted_at is null for update`;
        if (!load || load.status !== "planned" || trip.status !== "loading")
          refuse("Load cannot be confirmed now");
        /** @type {any[]} */ const lines =
          await db`select * from van_trip_load_lines where load_id=${load.id} and deleted_at is null order by line_number`;
        const supplied = rows(p.lines);
        if (supplied.length !== lines.length)
          refuse("Count every load line", "invalid_request");
        // IP-INT3FIX: a beta.25/26/27 phone has no Accept load. On a load that has a dispatch document its Confirm load is
        // the same thing: the seller's count of each line. Map its line numbers to product and batch and take the
        // normal accept (tolerance, recount, posting) instead of leaving the seller stuck.
        if (load.stock_transfer_id) {
          const mapped = [];
          const used = new Set();
          for (const input of supplied) {
            const line = lines.find((l) => l.line_number === input.lineNumber);
            if (!line || used.has(input.lineNumber))
              refuse("Load line is missing or repeated", "invalid_request");
            used.add(input.lineNumber);
            mapped.push({
              productId: line.product_id,
              lotId: line.lot_id ?? null,
              actualBase: input.actualBase,
              reason: input.reason ?? null,
            });
          }
          result = await acceptLoad(
            db,
            trip,
            actor,
            device,
            { loadId: load.id, lines: mapped, note: p.note },
            op,
          );
          break;
        }
        const seen = new Set();
        let differs = false;
        for (const input of supplied) {
          const line = lines.find((l) => l.line_number === input.lineNumber);
          if (!line || seen.has(input.lineNumber))
            refuse("Load line is missing or repeated", "invalid_request");
          seen.add(input.lineNumber);
          const actual = integer(input.actualBase),
            changed = actual !== BigInt(line.expected_base);
          const reason = changed ? choice(input.reason, LOAD_REASONS) : null;
          differs ||= changed;
          await db`update van_trip_load_lines set actual_base=${String(actual)},discrepancy_reason=${reason},updated_at=now() where id=${line.id}`;
        }
        await db`update van_trip_loads set confirmed_by=${actor.subject},confirmed_at=now(),confirmed_device_id=${device.id},confirm_request_id=${op.clientOpId},updated_at=now() where id=${load.id}`;
        if (differs) {
          await db`update van_trip_loads set status='discrepancy' where id=${load.id}`;
          result = { entityId: load.id };
        } else result = await finishLoad(db, trip, actor);
        break;
      }
      // IP-VANDAY: the seller's count of a dispatched load (short/over per line), and a change of person on the phone.
      case "load.accept":
        if (trip.status !== "loading")
          refuse("There is no dispatched load to accept", "invalid_request");
        result = await acceptLoad(db, trip, actor, device, p, op);
        break;
      case "crew.switch":
        result = await switchCrew(db, {
          deviceId: device.id,
          trip,
          toProfileId: uuid(p.toProfileId),
          method: "pin_offline",
          pinId: p.pinId,
          proof: p.proof,
          at: op.clientTime,
          clientOpId: op.clientOpId,
          recordedBy: actor.subject,
        });
        result.entityId = result.sessionId;
        break;
      case "truck.damage": {
        if (trip.status !== "active")
          refuse("Start the trip before recording damage");
        await assertNotCounted(db, trip.id);
        const product = await productFor(db, uuid(p.productId));
        const qty = integer(p.quantityBase, true);
        const reason = choice(p.reason, DAMAGE_REASONS);
        const approval =
          qty >=
          BigInt(DAMAGE_POLICY.approvalFromUnits) * product.quantityScale;
        const photoId = await damagePhoto(
          db,
          actor,
          device,
          trip,
          p.photoSha256,
          approval || DAMAGE_POLICY.photoRequiredReasons.includes(reason),
        );
        const id = crypto.randomUUID(),
          facts = frozenProduct(product);
        const movementId = await movement(
          db,
          trip,
          actor,
          "status_change",
          id,
          // One in-place status change keeps the same lots: available → damaged on the truck.
          // (Two lines via "outside" left the inward line without a lot for lot-tracked stock.)
          [statusLine(trip, facts, qty, "available", "damaged")],
          op.clientOpId,
        );
        await db`insert into van_damage_records(id,organization_id,trip_id,org_unit_id,truck_location_id,product_id,product_code,uom_code,quantity_scale,quantity_base,reason,note,photo_id,needs_approval,status,recorded_by,recorded_profile_id,device_id,client_request_id,recorded_at,movement_id)
        values(${id},${trip.organization_id},${trip.id},${trip.org_unit_id},${trip.truck_location_id},${product.id},${product.code},${product.base_code},${String(product.quantityScale)},${String(qty)},${reason},${text(p.note)},${photoId},${approval},${approval ? "pending_approval" : "recorded"},${actor.subject},${actor.profileId},${device.id},${op.clientOpId},now(),${movementId})`;
        if (photoId)
          await db`update van_damage_photos set damage_record_id=${id} where id=${photoId}`;
        await explainStock(db, trip, id, "damage", [
          { productId: product.id, delta: -qty, facts },
          { productId: product.id, status: "damaged", delta: qty, facts },
        ]);
        result = { entityId: id, movementId };
        break;
      }
      case "route.store.capture":
        result = await captureRouteStore(ctx, trip, actor, device);
        break;
      case "sale.record":
        result = await sale(db, trip, actor, p, op.clientOpId, env, routeSales);
        break;
      case "sale.void":
        result = await voidSale(db, trip, actor, env, p, op.clientOpId);
        break;
      case "refund.record":
        result = await vanRefund(db, trip, actor, env, p, op.clientOpId);
        break;
      case "return.record":
        result = await customerReturn(db, trip, actor, env, p, op.clientOpId);
        break;
      case "payment.record": {
        if (routeSales) {
          result = await collectRouteInvoice(db, trip, actor, device, p);
          break;
        }
        await assertNotCounted(db, trip.id);
        if (trip.status !== "active") refuse("Trip is not on the road");
        const saleId = uuid(p.saleId);
        const [s] =
          await db`select * from van_sales where id=${saleId} and trip_id=${trip.id} for update`;
        if (!s || s.receipt.payment.kind !== "credit")
          refuse("Choose a credit sale from this trip", "invalid_request");
        const [voided] =
          await db`select 1 from van_sale_voids where sale_id=${saleId} limit 1`;
        if (voided) refuse("A void invoice cannot receive a collection");
        const amount = integer(p.amountMinor, true),
          method = choice(
            p.method,
            PAYMENT_METHODS.filter((m) => m.kind !== "credit").map(
              (m) => m.code,
            ),
          );
        const [r] =
          await db`select coalesce(sum(v.amount_centavos),0)::text as paid from van_payments v left join fiscal_tender_confirmations c on c.payment_id=v.id where v.sale_id=${saleId} and v.kind='collection' and c.decision is distinct from 'rejected'`;
        if (BigInt(r.paid) + amount > BigInt(s.total_centavos))
          refuse(
            "Collection exceeds the remaining credit sale",
            "invalid_request",
          );
        const tender = await configuredTender(
          db,
          trip.org_unit_id,
          { ...p, method },
          Number(p.deviceTime),
        );
        const id = await payment(
          db,
          trip,
          { ...p, method },
          "collection",
          saleId,
        );
        if (!p.fiscal)
          refuse("Download an Official Receipt range before collecting");
        const [registration] =
          await db`select r.*,a.registration_snapshot from fiscal_allocations a join fiscal_series s on s.id=a.series_id join fiscal_registrations r on r.id=s.registration_id where a.id=${uuid(p.fiscal.allocationId)}`;
        if (!registration || registration.org_unit_id !== trip.org_unit_id)
          refuse("Collection range belongs to another branch");
        const document = await issueDocument(db, {
          actor,
          deviceId: device.id,
          vehicleId: trip.vehicle_id,
          allocationId: p.fiscal.allocationId,
          serial: p.fiscal.serial,
          documentType: "official_receipt",
          sourceType: "van_collection",
          sourceId: id,
          at: p.deviceTime,
          snapshot: {
            saleId,
            invoiceNumber: s.receipt_number,
            payment: {
              method,
              label: tender.label,
              referenceLabel: tender.referenceLabel ?? null,
              reference: text(p.reference, 100),
              amountMinor: String(amount),
              status: method === "cash" ? "recorded" : "awaiting_confirmation",
            },
            totalMinor: String(amount),
            ...collectionTaxReference(s.receipt?.tax),
          },
        });
        await enqueueSapPosting(db, document);
        result = { entityId: id };
        break;
      }
      case "reload.receive":
        result = await receiveReload(db, trip, actor, p, op.clientOpId);
        break;
      case "cash.reconcile":
        result = await countCash(db, trip, env, p, op.clientOpId, routeSales);
        break;
      case "stock.reconcile":
        result = await countStock(
          db,
          trip,
          actor,
          env,
          p,
          op.clientOpId,
          routeSales,
        );
        break;
      case "trip.close":
        result = await closeTrip(db, trip, actor, p, op.clientOpId, routeSales);
        break;
      default:
        refuse("Unsupported operation", "unsupported_operation");
    }
  await recordCrewAction(db, trip, device, op);
  await vanAdapter(ctx, trip, result.entityId);
  await audit(db, trip, actor, op.opType, result.entityId, {
    clientOpId: op.clientOpId,
  });
  // A coalesced durable job runs the analytics seam only after this tx commits.
  await ctx.enqueue({
    kind: "van.refresh",
    key: `van:${trip.org_unit_id}:${dayString(trip.service_date)}`,
    payload: { date: dayString(trip.service_date), unitId: trip.org_unit_id },
  });
  await ctx.change("van.bundle", actor.profileId, `profile:${actor.profileId}`);
  ctx.publish("van");
  return result;
}
/** @param {any} db @param {any} trip @param {any} actor @param {any} p @param {string} opId @param {any} env */
async function sale(db, trip, actor, p, opId, env, routeSales = false) {
  if (p.authorityVersion !== undefined && p.authorityVersion !== 2)
    refuse("Unsupported discount authority version");
  await assertNotCounted(db, trip.id);
  if (trip.status !== "active") refuse("Start the trip before selling");
  const saleId = uuid(p.saleId);
  const [prior] = await db`select * from van_sales where id=${saleId}`;
  if (prior) {
    if (
      prior.trip_id !== trip.id ||
      canonicalJson(prior.captured_request) !== canonicalJson(p)
    )
      refuse(
        "Sale identifier was reused with different facts",
        "idempotency_conflict",
      );
    return { entityId: saleId };
  }
  const receiptNumber = text(p.receiptNumber, 100, true);
  if (
    !p.fiscal &&
    (!receiptNumber?.startsWith(trip.trip_number + "-") ||
      !/^.+-[0-9A-F]{8}-\d{4,9}$/.test(receiptNumber))
  )
    refuse("Receipt does not belong to this trip", "invalid_request");
  if (p.currency !== "PHP")
    refuse("Only PHP sales are supported", "invalid_request");
  if (!p.customer?.outletId)
    refuse(
      "Choose an authorized store; walk-in pricing needs setup",
      "invalid_request",
    );
  const customer = await outletFor(db, actor, p.customer.outletId);
  if (p.settlementVersion === 1 && !routeSales)
    await requireTemperature(db, trip, p.deviceTime, "delivery", customer.id);
  await requireAvailability(
    db,
    actor.profileId,
    customer.id,
    saleId,
    Number(p.deviceTime),
  );
  const commercial = await quoteVanSchemes(db, trip, actor, env, p, customer);
  const at = Number(p.deviceTime),
    quoted = [];
  let total = 0n,
    discounts = 0n;
  const seen = new Set();
  for (const [i, l] of rows(p.lines).entries()) {
    const product = await productFor(db, uuid(l.productId), at);
    if (seen.has(product.id))
      refuse("Each product appears once per sale", "invalid_request");
    seen.add(product.id);
    const qty = integer(l.quantityBase, true);
    const paid = l.paidBase === undefined ? qty : integer(l.paidBase),
      free = l.freeBase === undefined ? 0n : integer(l.freeBase);
    if (paid + free !== qty)
      refuse(
        "Paid and free quantities must equal the stock quantity",
        "invalid_request",
      );
    const price = await resolvePrice(db, {
      organizationId: trip.organization_id,
      routeSales,
      productId: product.id,
      uom: product.base_code,
      channelKey: customer.channel,
      customerCode: customer.customerCode,
      outletId: customer.id,
      at,
    });
    if (price.unitPriceCentavos === null)
      refuse("This product has no governed selling price", "invalid_request");
    const governedUnit = BigInt(safeNumber(price.unitPriceCentavos)),
      unitPrice = integer(l.unitPriceMinor);
    if (unitPrice !== governedUnit && !p.priceOverride)
      refuse(
        "The selling price changed; request a matching price exception",
        "stock_conflict",
      );
    const gross = extend(unitPrice, paid, product.quantityScale),
      discount = integer(l.discountMinor ?? "0");
    if (discount > gross)
      refuse("Discount exceeds the gross", "invalid_request");
    if (
      commercial &&
      discount !== BigInt(commercial.captured.get(product.id).discount)
    )
      refuse("Discount does not match the governed scheme", "invalid_request");
    const lineTotal = gross - discount;
    // IP-BIR: with a discount claim the phone sends the payable (after VAT removal and discount);
    // applyVanLegal below recomputes it per line and refuses a mismatch in plain words.
    if (
      (p.discountClaim == null && integer(l.totalMinor) !== lineTotal) ||
      (l.grossMinor !== undefined && integer(l.grossMinor) !== gross)
    )
      refuse("Sale totals do not reconcile", "invalid_request");
    total += lineTotal;
    discounts += discount;
    quoted.push({
      ...frozenProduct(product),
      lineNumber: i + 1,
      quantityBase: String(qty),
      paidBase: String(paid),
      freeBase: String(free),
      unitPriceMinor: String(unitPrice),
      originalUnitPriceMinor: String(governedUnit),
      totalMinor: String(lineTotal),
      grossMinor: String(gross),
      discountMinor: String(discount),
      ...(commercial
        ? {
            paidBase: String(paid),
            freeBase: String(free),
            grossMinor: String(gross),
          }
        : {}),
      priceListId: price.priceListId,
      priceSource: price.source,
      // SP-0317 additive: which office price condition applied, kept in the fiscal record.
      ...(price.conditionId
        ? {
            priceConditionId: price.conditionId,
            priceCombination: price.combination ?? null,
            priceVatBasis: price.vatBasis ?? null,
            priceSourceLabel: price.sourceLabel ?? null,
          }
        : {}),
      taxCode: price.taxCode ?? null,
      taxBasisPoints: price.taxBasisPoints ?? null,
      taxTreatment: price.taxTreatment ?? null,
      sourceTaxInclusive: price.sourceTaxInclusive ?? null,
      sourceNetUnitMinor:
        price.sourceUnitPriceCentavos == null
          ? null
          : String(price.sourceUnitPriceCentavos),
      sourceSellingUnitMinor: String(price.unitPriceCentavos),
      taxInclusive: price.taxInclusive ?? null,
      sapConditionKey: price.sapKey ?? null,
      sapConditionVersion: price.sapVersion ?? null,
      ...(p.settlementVersion === 1
        ? { allocations: await saleLots(db, trip, product, l, at) }
        : {}),
    });
  }
  const vanLegal = await applyVanLegal(
    db,
    trip,
    customer,
    p,
    quoted,
    total,
    at,
  );
  total = vanLegal.total;
  safeNumber(total);
  if (quoted.some((l) => l.unitPriceMinor !== l.originalUnitPriceMinor)) {
    const o = p.priceOverride ?? {};
    await enforceFinancialOverride(
      db,
      actor,
      {
        orgUnitId: trip.org_unit_id,
        kind: "price",
        channel: routeSales ? "*" : customer.channel,
        amountCentavos: String(priceOverrideAmount(quoted)),
        overrideId: o.overrideId,
        operationId: opId,
        reason: o.reason,
        offlineCode: o.offlineCode,
        facts: saleOverrideFacts(
          "price",
          saleId,
          customer.id,
          quoted,
          String(total),
        ),
      },
      env,
    );
  }
  const schemes = commercial
    ? commercial.quote.promotionsApplied
    : await validateSaleSchemes(db, actor, trip, customer, quoted, p.lines, at);
  if (integer(p.totalMinor) !== total)
    refuse("Sale total does not reconcile", "invalid_request");
  if (commercial && commercial.benefitCentavos > 0n)
    await enforceVanSchemeAuthority(
      db,
      actor,
      {
        orgUnitId: trip.org_unit_id,
        kind: "discount",
        channel: routeSales ? "*" : customer.channel,
        amountCentavos: String(commercial.benefitCentavos),
        overrideId: p.overrideId,
        operationId: opId,
        facts: {
          saleId,
          customerId: customer.id,
          lines: p.lines,
          totalMinor: p.totalMinor,
        },
        offlineCode: p.offlineCode,
      },
      env,
    );
  if (!commercial && discounts > 0n && p.authorityVersion === 2)
    await enforceDiscount(
      db,
      actor,
      {
        orgUnitId: trip.org_unit_id,
        channel: routeSales ? "*" : customer.channel,
        amountCentavos: String(discounts),
        overrideId: p.overrideId ?? saleId,
        operationId: opId,
        facts: saleDiscountFacts(saleId, customer.id, quoted, String(total)),
        reason: p.discountReason,
        offlineCode: p.offlineCode,
      },
      env,
    );
  else if (!commercial && discounts > 0n)
    await enforceAuthority(
      db,
      actor,
      {
        orgUnitId: trip.org_unit_id,
        kind: "discount",
        channel: routeSales ? "*" : customer.channel,
        amountCentavos: String(discounts),
        overrideId: p.overrideId,
        operationId: opId,
        facts: {
          saleId,
          customerId: customer.id,
          lines: p.lines,
          totalMinor: p.totalMinor,
        },
        offlineCode: p.offlineCode,
      },
      env,
    );
  // IP-INT3: cash plus one other tender (`payment.parts` from the phone, `payments[]` from the office shape).
  const split = await splitSalePayment(db, trip, p, total, at);
  const pay = split ? split.pay : singlePaymentOf(p);
  const method = split
    ? split.method
    : await (async () => {
        if (!pay || integer(pay.amountMinor) !== total)
          refuse("Payment must match the sale total", "invalid_request");
        const m = await configuredTender(db, trip.org_unit_id, pay, at);
        if (!m || pay.kind !== m.kind)
          refuse("Payment method is invalid", "invalid_request");
        return m;
      })();
  if (!split) {
    if (method.referenceRequired) text(pay.reference, 100, true);
    if (method.kind === "cash") {
      const tender = integer(pay.tenderedMinor);
      if (tender < total || integer(pay.changeMinor) !== tender - total)
        refuse("Cash and change do not reconcile", "invalid_request");
    }
  }
  let creditDecisionId = null;
  if (method.kind === "credit") {
    if (!customer.customerCode)
      refuse("Credit account needs setup", "invalid_request");
    await db`select id from customers where code=${customer.customerCode} for update`;
    const [terms] =
      await db`select * from outlet_credit_terms where outlet_id=${customer.id} and effective_from<=${new Date(at)} and (effective_to is null or effective_to>${new Date(at)}) and deleted_at is null`;
    if (!terms || terms.currency !== "PHP")
      refuse("Credit terms need setup", "invalid_request");
    // A local exception relaxes only the app ceiling; SAP still owns the actual reservation.
    const creditAuthority = p.creditOverride
      ? {
          orgUnitId: trip.org_unit_id,
          kind: "credit",
          channel: routeSales ? "*" : customer.channel,
          amountCentavos: String(total),
          overrideId: p.creditOverride.overrideId,
          operationId: opId,
          reason: p.creditOverride.reason,
          offlineCode: p.creditOverride.offlineCode,
          facts: saleOverrideFacts(
            "credit",
            saleId,
            customer.id,
            quoted,
            String(total),
          ),
        }
      : null;
    if (total > BigInt(terms.credit_limit_minor) && !creditAuthority)
      refuse(
        "This invoice exceeds the local credit ceiling; request an exact credit exception",
      );
    if (creditAuthority)
      await enforceFinancialOverride(db, actor, creditAuthority, env);
    if (routeSales) {
      const available = await routeCredit(db, customer.id, at);
      if (!available || total > BigInt(available.availableMinor))
        refuse("Credit is too low. Choose cash or GCash.");
    }
    // Other apps retain their provider integration; Field uses office terms only.
    creditDecisionId = routeSales
      ? null
      : await bindCreditDecision(db, {
          customerCode: customer.customerCode,
          amountCentavos: safeNumber(total),
          sourceType: "van_sale",
          sourceId: saleId,
          ...(p.sapCreditExceptionId
            ? {
                exceptionId: uuid(p.sapCreditExceptionId),
                ownerProfileId: actor.profileId,
                orgUnitId: trip.org_unit_id,
                tripId: trip.id,
              }
            : {}),
          env,
        });
    if (creditAuthority)
      await enforceFinancialOverride(db, actor, creditAuthority, env);
    if (quoted.some((l) => l.unitPriceMinor !== l.originalUnitPriceMinor)) {
      const o = p.priceOverride;
      await enforceFinancialOverride(
        db,
        actor,
        {
          orgUnitId: trip.org_unit_id,
          kind: "price",
          channel: routeSales ? "*" : customer.channel,
          amountCentavos: String(priceOverrideAmount(quoted)),
          overrideId: o.overrideId,
          operationId: opId,
          reason: o.reason,
          offlineCode: o.offlineCode,
          facts: saleOverrideFacts(
            "price",
            saleId,
            customer.id,
            quoted,
            String(total),
          ),
        },
        env,
      );
    }
    const due = new Date(at + terms.terms_days * 86400000);
    const dueDate = today(due.getTime());
    if (pay.dueDate !== dueDate)
      refuse(
        "Credit due date does not match the governed terms",
        "invalid_request",
      );
  }
  const [truck] =
    await db`select vehicle_code,plate_number,name from vehicles where id=${trip.vehicle_id}`;
  const receipt = {
    saleId,
    receiptNumber,
    customer: {
      name: customer.name,
      code: customer.code,
      address: customer.address,
      classification: customer.classification ?? null,
    },
    seller: { name: actor.name },
    truck: {
      code: truck.vehicle_code,
      plateNumber: truck.plate_number,
      name: truck.name,
    },
    tripNumber: trip.trip_number,
    currency: "PHP",
    totalMinor: String(total),
    discountMinor: String(discounts),
    lines: quoted,
    schemes,
    payment: { ...pay, label: method.label },
    ...(split ? { tenders: tendersOfParts(split.parts) } : {}),
    soldAt: at,
    ...vanLegal.receiptExtras,
    ...(commercial
      ? {
          schemeEngineVersion: 1,
          promotionsApplied: commercial.quote.promotionsApplied,
        }
      : {}),
  };
  const fiscal =
    routeSales && !p.fiscal
      ? null
      : await invoiceForSale(
          db,
          actor,
          trip,
          p,
          receipt,
          trip.started_device_id,
        );
  if (fiscal && fiscal.document_number !== receiptNumber)
    refuse(
      "Invoice number does not match the allocated serial",
      "invalid_request",
    );
  if (fiscal)
    Object.assign(receipt, {
      fiscalDocumentId: fiscal.id,
      tax: fiscal.snapshot.tax,
    });
  await db`insert into van_sales(id,trip_id,receipt_number,outlet_id,customer_code,total_centavos,discount_centavos,receipt,captured_request) values(${saleId},${trip.id},${receiptNumber},${customer.id},${customer.customerCode},${String(total)},${String(discounts)},${receipt},${p})`;
  await vanLegal.persist(actor, saleId, fiscal?.id ?? null);
  if (creditDecisionId)
    await db`update van_sales set sap_credit_decision_id=${creditDecisionId} where id=${saleId}`;
  if (commercial)
    await accrueOrder(
      { db, actor, env, now: at },
      {
        id: saleId,
        source_type: "van_sale",
        status: "approved",
        pricing_snapshot: commercial.quote,
        customer_code: customer.customerCode,
        outlet_id: customer.id,
        offline_created_at: new Date(at),
      },
    );
  await enqueueVanInvoice(db, trip, saleId);
  for (const l of quoted)
    await db`insert into van_sale_lines(sale_id,ordinal,product_id,quantity_base,total_centavos,facts) values(${saleId},${l.lineNumber},${l.productId},${l.quantityBase},${l.totalMinor},${l})`;
  // One van_payments row per part: only the cash row counts toward the cash the seller must hand in.
  for (const part of paymentParts(pay))
    await payment(db, trip, part, "sale", saleId);
  const movementId = await movement(
    db,
    trip,
    actor,
    "pos_sale",
    saleId,
    quoted.flatMap((l) =>
      l.allocations?.length
        ? l.allocations.map((/** @type {any} */ a) =>
            stockLine(
              trip,
              { ...l, lotId: a.lotId },
              BigInt(a.quantityBase),
              false,
            ),
          )
        : [stockLine(trip, l, BigInt(l.quantityBase), false)],
    ),
    opId,
  );
  await explainStock(
    db,
    trip,
    saleId,
    "sale",
    quoted.map((l) => ({
      productId: l.productId,
      delta: -BigInt(l.quantityBase),
      facts: l,
    })),
  );
  return { entityId: saleId, movementId };
}
/** @param {any} db @param {any} trip @param {any} actor @param {any} env @param {any} p @param {string} opId */
async function voidSale(db, trip, actor, env, p, opId) {
  await assertNotCounted(db, trip.id);
  const id = uuid(p.saleId);
  const [s] =
    await db`select * from van_sales where id=${id} and trip_id=${trip.id} for update`;
  if (
    !s ||
    s.receipt_number !== p.receiptNumber ||
    BigInt(s.total_centavos) !== integer(p.totalMinor)
  )
    refuse("Receipt facts do not match", "invalid_request");
  const [used] =
    await db`select (exists(select 1 from van_sale_voids where sale_id=${id}) or exists(select 1 from van_returns where sale_id=${id}) or exists(select 1 from sale_refunds where sale_id=${id}) or exists(select 1 from van_payments where sale_id=${id} and kind='collection')) as yes`;
  if (used.yes)
    refuse(
      "This sale has already been voided, returned, refunded or collected",
    );
  const facts = {
    receiptNumber: s.receipt_number,
    totalMinor: String(s.total_centavos),
    reasonCode: choice(p.reasonCode, VOID_REASONS),
  };
  const approvalId = actor.routeSales
    ? null
    : await consumeApproval(db, env, trip, "void", facts, p.approval, opId);
  if (s.receipt.schemeEngineVersion === 1)
    await reverseOrder({ db, actor, env, now: Date.now() }, id, "van_sale");
  const [v] =
    await db`insert into van_sale_voids(sale_id,trip_id,reason,approval_id,note) values(${id},${trip.id},${facts.reasonCode},${approvalId},${text(p.note, 300)}) returning id`;
  /** @type {any[]} */ const lines = s.receipt.lines;
  const movementId = await movement(
    db,
    trip,
    actor,
    "pos_void",
    v.id,
    await atSaleCost(
      db,
      trip,
      id,
      (
        await Promise.all(
          lines.map((l) =>
            soldLotLines(db, trip, id, l, BigInt(l.quantityBase), "available"),
          ),
        )
      ).flat(),
    ),
    opId,
  );
  await explainStock(
    db,
    trip,
    v.id,
    "void",
    lines.map((l) => ({
      productId: l.productId,
      delta: BigInt(l.quantityBase),
      facts: l,
    })),
  );
  if (!actor.routeSales) await enqueueVanVoidCreditMemo(db, trip, v.id);
  for (const part of paymentParts(s.receipt.payment))
    await payment(db, trip, part, "void_refund", id);
  const [fiscal] =
    await db`select id from fiscal_documents where source_type='van_sale' and source_id=${id}`;
  if (fiscal)
    await db`insert into fiscal_document_events(document_id,kind,request_key,reason,actor_profile_id,facts) values(${fiscal.id},'void',${opId},${facts.reasonCode},${actor.profileId},${{ approvalId, note: text(p.note, 300) }})`;
  return { entityId: v.id, movementId };
}
/** @param {any} db @param {any} trip @param {any} actor @param {any} env @param {any} p @param {string} opId */
async function customerReturn(db, trip, actor, env, p, opId) {
  await assertNotCounted(db, trip.id);
  if (trip.status !== "active") refuse("Trip is not on the road");
  const id = uuid(p.returnId);
  const [prior] = await db`select * from van_returns where id=${id}`;
  if (prior) {
    if (
      prior.trip_id !== trip.id ||
      canonicalJson(prior.captured_request) !== canonicalJson(p)
    )
      refuse("Return identifier was reused", "idempotency_conflict");
    return { entityId: id };
  }
  if (actor.routeSales && p.customerAcknowledgement)
    await validateReturnEvidence(db, trip, p, { routeSales: true });
  if (
    !p.originalSale ||
    p.approval?.required === true ||
    p.lines?.some((/** @type {any} */ l) => l.approvalRequired === true)
  )
    return capturePickup(db, trip, actor, p);
  const saleId = uuid(p.originalSale?.saleId);
  const [s] =
    await db`select * from van_sales where id=${saleId} and trip_id=${trip.id} for update`;
  if (
    !s ||
    s.receipt_number !== p.originalSale.receiptNumber ||
    p.customer?.outletId !== s.outlet_id
  )
    refuse("Link the original receipt and customer", "invalid_request");
  if ((await db`select 1 from van_sale_voids where sale_id=${saleId}`).length)
    refuse("A voided sale cannot be returned");
  const input = rows(p.lines),
    seen = new Set();
  if (p.settlementVersion === 1 && !actor.routeSales)
    await validateReturnEvidence(db, trip, p);
  for (const l of input) {
    uuid(l.productId);
    if (seen.has(l.productId))
      refuse("Each returned product appears once", "invalid_request");
    seen.add(l.productId);
    const original = s.receipt.lines.find(
      (/** @type {any} */ l2) => l2.productId === l.productId,
    );
    if (!original)
      refuse("Product was not on the original receipt", "invalid_request");
    const qty = integer(l.quantityBase, true);
    const [r] =
      await db`select coalesce(sum(l.quantity_base),0)::text as qty from van_return_lines l join van_returns r on r.id=l.return_id where r.sale_id=${saleId} and l.product_id=${l.productId}`;
    // IP-REFUND: stock already taken back by an item refund of this receipt counts as returned too.
    const [taken] =
      await db`select coalesce(sum(quantity_base),0)::text as qty from sale_refund_lines where sale_id=${saleId} and product_id=${l.productId}`;
    if (BigInt(r.qty) + BigInt(taken.qty) + qty > BigInt(original.quantityBase))
      refuse("Returned quantity exceeds the original sale", "invalid_request");
    const legacyReasons = [
      "damaged",
      "expired",
      "spoiled",
      "near_expiry",
      "quality_complaint",
      "wrong_item",
      "overstock",
    ];
    // F-113 one effective list; custom codes conservatively route goods to warehouse bad-stock receipt.
    const reason =
      p.settlementVersion === 1
        ? String(l.reason)
        : choice(l.reason, legacyReasons);
    const disposition = choice(l.disposition, [
      "resellable",
      "bad_stock",
      "disposed_at_outlet",
    ]);
    if (
      p.settlementVersion === 1 &&
      !legacyReasons.includes(reason) &&
      disposition !== "bad_stock"
    )
      refuse(
        "New return reasons require warehouse bad-stock receipt",
        "invalid_request",
      );
    if (
      ["expired", "spoiled", "near_expiry", "quality_complaint"].includes(
        reason,
      )
    )
      text(l.lotNumber, 80, true);
    if (
      ["damaged", "expired", "spoiled"].includes(reason) &&
      disposition === "resellable"
    )
      refuse(
        "This reason cannot return goods to sellable stock",
        "invalid_request",
      );
    const approvalRequired =
      disposition === "disposed_at_outlet" ||
      reason === "quality_complaint" ||
      (reason === "near_expiry" && disposition === "resellable");
    if (approvalRequired)
      refuse(
        "This return needs an office disposition workflow",
        "evidence_pending_review",
      );
    const effect = disposition === "resellable" ? "available" : "damaged";
    if (l.stockEffect !== effect)
      refuse("Return disposition and stock effect disagree", "invalid_request");
    if (l.approvalRequired === true || p.approval?.required === true)
      refuse(
        "This return needs an office disposition workflow",
        "evidence_pending_review",
      );
    // Never use refreshed master facts for a linked receipt.
    l.frozen = original;
    if (p.settlementVersion === 1 && original.allocations?.length) {
      const allocations = rows(l.allocations, 50),
        seenLots = new Set();
      let batchTotal = 0n;
      for (const a of allocations) {
        const lotId = uuid(a.lotId),
          q = integer(a.quantityBase, true);
        const sold = original.allocations.find(
          (/** @type {any} */ s) => s.lotId === lotId,
        );
        if (
          !sold ||
          seenLots.has(lotId) ||
          sold.batch !== a.batch ||
          a.batch !== l.lotNumber ||
          sold.expiresAt !== a.expiresAt ||
          sold.qualityStatus !== a.qualityStatus
        )
          refuse(
            "Return batch must match the frozen sold batch",
            "invalid_request",
          );
        seenLots.add(lotId);
        if (
          l.stockEffect === "available" &&
          sold.expiresAt !== null &&
          sold.expiresAt <= p.deviceTime
        )
          refuse("Expired returns must stay in bad stock", "invalid_request");
        const [priorBatch] =
          await db`select coalesce(sum((a->>'quantityBase')::bigint),0)::text as quantity from van_return_lines l join van_returns r on r.id=l.return_id cross join lateral jsonb_array_elements(coalesce(l.facts->'allocations','[]')) a where r.sale_id=${saleId} and l.product_id=${l.productId} and a->>'lotId'=${lotId}`;
        if (BigInt(priorBatch.quantity) + q > BigInt(sold.quantityBase))
          refuse(
            "Return exceeds this batch's sold quantity",
            "invalid_request",
          );
        batchTotal += q;
      }
      if (batchTotal !== qty)
        refuse("Return batch quantities do not reconcile", "invalid_request");
    }
  }
  const captured = { ...p, lines: input.map(({ frozen, ...l }) => l) };
  await db`insert into van_returns(id,trip_id,sale_id,return_number,captured_request) values(${id},${trip.id},${saleId},${text(p.returnNumber, 100, true)},${captured})`;
  for (const [i, l] of input.entries())
    await db`insert into van_return_lines(return_id,ordinal,product_id,quantity_base,stock_status,facts) values(${id},${i + 1},${l.productId},${l.quantityBase},${l.stockEffect},${{ ...l, product: l.frozen }})`;
  await reverseReturnedVanBenefits({ db, actor, env, now: Date.now() }, s, id);
  const posting = input.filter((l) => l.stockEffect !== "none");
  const movementId = await movement(
    db,
    trip,
    actor,
    "pos_return",
    id,
    // Lot-tracked goods come back under the lots the original sale took, at the cost the sale took them out at.
    await atSaleCost(
      db,
      trip,
      saleId,
      (
        await Promise.all(
          posting.map((l) =>
            p.settlementVersion === 1 && l.allocations?.length
              ? l.allocations.map((/** @type {any} */ a) =>
                  stockLine(
                    trip,
                    { ...l.frozen, lotId: a.lotId },
                    BigInt(a.quantityBase),
                    true,
                    l.stockEffect,
                  ),
                )
              : soldLotLines(
                  db,
                  trip,
                  saleId,
                  l.frozen,
                  BigInt(l.quantityBase),
                  l.stockEffect,
                ),
          ),
        )
      ).flat(),
    ),
    opId,
  );
  await explainStock(
    db,
    trip,
    id,
    "return",
    posting.map((l) => ({
      productId: l.productId,
      status: l.stockEffect,
      delta: BigInt(l.quantityBase),
      facts: l.frozen,
    })),
  );
  // Refunds are explicit additions to the frozen return protocol; never infer money from a stock return.
  if (p.refund) {
    const amount = integer(p.refund.amountMinor),
      max = input.reduce(
        (a, l) =>
          a +
          extend(
            BigInt(l.frozen.totalMinor),
            BigInt(l.quantityBase),
            BigInt(l.frozen.quantityBase),
          ),
        0n,
      );
    const [r] =
      await db`select coalesce(sum(amount_centavos),0)::text as refunded from van_payments where sale_id=${saleId} and kind='refund'`;
    if (
      amount > max ||
      BigInt(r.refunded) + amount > BigInt(s.total_centavos) ||
      s.receipt.payment.kind === "credit"
    )
      refuse("Refund exceeds the paid returned goods", "invalid_request");
    choice(
      p.refund.method,
      paymentParts(s.receipt.payment).map((/** @type {any} */ x) => x.method),
    );
    await payment(db, trip, p.refund, "refund", saleId, id);
  }
  await enqueueVanCreditMemo(db, trip, id);
  return { entityId: id, movementId };
}
/** @param {any} db @param {any} trip @param {any} env @param {any} p @param {string} opId */
async function countCash(db, trip, env, p, opId, routeSales = false) {
  const id = uuid(p.reconciliationId),
    expected = await cashExpectation(db, trip.id);
  if (expected !== integer(p.expectedMinor))
    refuse("Expected cash changed", "stock_conflict");
  const allowed = [
    100000n,
    50000n,
    20000n,
    10000n,
    5000n,
    2000n,
    1000n,
    500n,
    100n,
    25n,
    10n,
    5n,
    1n,
  ];
  const seen = new Set();
  let declared = 0n;
  if (!Array.isArray(p.counts) || p.counts.length > allowed.length)
    refuse("Count supported PHP denominations", "invalid_request");
  for (const c of p.counts) {
    const d = integer(c.denominationMinor, true);
    if (!allowed.includes(d) || seen.has(c.denominationMinor))
      refuse("Denomination is invalid or repeated", "invalid_request");
    seen.add(c.denominationMinor);
    declared += d * integer(c.count);
  }
  safeNumber(declared);
  if (declared !== integer(p.declaredMinor) || p.currency !== "PHP")
    refuse("Cash count does not reconcile", "invalid_request");
  const variance = declared - expected;
  let approvalId = null;
  if (variance !== 0n && !routeSales)
    choice(p.reasonCode, CASH_VARIANCE_REASONS);
  if (
    !routeSales &&
    p.settlementVersion !== 1 &&
    (variance > 5000n || variance < -5000n)
  )
    approvalId = await consumeApproval(
      db,
      env,
      trip,
      "cash",
      {
        expectedMinor: String(expected),
        declaredMinor: String(declared),
        reasonCode: p.reasonCode,
      },
      p.approval,
      opId,
    );
  await db`insert into van_cash_counts(id,trip_id,expected_centavos,declared_centavos,variance_centavos,approval_id,facts) values(${id},${trip.id},${String(expected)},${String(declared)},${String(variance)},${approvalId},${{ counts: p.counts, reasonCode: p.reasonCode ?? null, note: text(p.note) }})`;
  await db`update van_trips set status='reconciling' where id=${trip.id}`;
  return { entityId: id };
}
/** @param {any} db @param {any} trip @param {any} actor @param {any} env @param {any} p @param {string} opId */
async function countStock(db, trip, actor, env, p, opId, routeSales = false) {
  const id = uuid(p.reconciliationId),
    expected = await expectedStock(db, trip.id),
    input = rows(p.lines, 1000);
  await assertTruckStock(db, trip, expected);
  if (input.length !== expected.length)
    refuse("Count every stock line", "invalid_request");
  const seen = new Set();
  let short = 0n,
    over = 0n,
    differing = 0;
  for (const l of input) {
    const e = expected.find(
        (e) => e.productId === l.productId && e.status === l.status,
      ),
      key = `${l.productId}:${l.status}`;
    if (!e || seen.has(key) || integer(l.expectedBase) !== e.expectedBase)
      refuse("Expected stock changed or count is incomplete", "stock_conflict");
    seen.add(key);
    const delta = integer(l.countedBase) - e.expectedBase;
    if (delta) {
      if (!routeSales) choice(l.reasonCode, STOCK_VARIANCE_REASONS);
      differing++;
      if (delta < 0n) short -= delta;
      else over += delta;
    }
  }
  const countCode = stockCountCode(trip.id, id, input);
  const batchCount =
    p.settlementVersion === 1
      ? await validateBatchCount(db, trip, input, p.lotLines)
      : null;
  if (
    p.countCode !== countCode ||
    p.varianceLines !== differing ||
    integer(p.shortBase) !== short ||
    integer(p.overBase) !== over
  )
    refuse("Count fingerprint does not match the lines", "invalid_request");
  const approvalId =
    differing && !routeSales && p.settlementVersion !== 1
      ? await consumeApproval(
          db,
          env,
          trip,
          "stock",
          {
            countCode,
            varianceLines: differing,
            shortBase: String(short),
            overBase: String(over),
          },
          p.approval,
          opId,
        )
      : null;
  await db`insert into van_stock_counts(id,trip_id,count_code,variance_lines,short_base,over_base,approval_id,facts) values(${id},${trip.id},${countCode},${differing},${String(short)},${String(over)},${approvalId},${{ note: text(p.note), lotLines: batchCount?.lines ?? [] }})`;
  /** @type {any[]} */ const postings = batchCount?.postings ?? [];
  const explanations = [];
  for (const l of input) {
    const e = expected.find(
        (e) => e.productId === l.productId && e.status === l.status,
      ),
      delta = BigInt(l.countedBase) - e.expectedBase;
    const [balance] =
      await db`select weighted_average_cost_minor from inventory_balances where product_id=${l.productId} and location_id=${trip.truck_location_id} and deleted_at is null`;
    const cost =
      balance?.weighted_average_cost_minor === null ||
      balance?.weighted_average_cost_minor === undefined
        ? null
        : extend(
            BigInt(balance.weighted_average_cost_minor),
            delta < 0n ? -delta : delta,
            BigInt(e.facts.quantityScale),
          ) * (delta < 0n ? -1n : 1n);
    await db`insert into van_stock_count_lines(count_id,product_id,stock_status,expected_base,counted_base,variance_base,value_centavos,facts) values(${id},${l.productId},${l.status},${String(e.expectedBase)},${l.countedBase},${String(delta)},${cost === null ? null : String(cost)},${{ ...e.facts, reasonCode: l.reasonCode }})`;
    if (delta && !batchCount?.tracked.has(l.productId)) {
      // A found overage has no source to allocate from: book it to a lot this product
      // already holds on the truck (same status first). Untracked products stay lot-less.
      const lotId =
        delta > 0n ? await truckLot(db, trip, l.productId, l.status) : null;
      postings.push(
        stockLine(
          trip,
          { ...e.facts, lotId },
          delta < 0n ? -delta : delta,
          delta > 0n,
          l.status,
        ),
      );
      explanations.push({
        productId: l.productId,
        status: l.status,
        delta,
        facts: e.facts,
      });
    }
    if (delta && batchCount?.tracked.has(l.productId))
      explanations.push({
        productId: l.productId,
        status: l.status,
        delta,
        facts: e.facts,
      });
  }
  const movementId = await movement(
    db,
    trip,
    actor,
    "inventory_adjustment",
    id,
    postings,
    opId,
  );
  await assertTruckStock(
    db,
    trip,
    input.map((l) => ({ ...l, expectedBase: BigInt(l.countedBase) })),
  );
  await explainStock(db, trip, id, "count_adjustment", explanations);
  await db`update van_trips set status='reconciling' where id=${trip.id}`;
  return { entityId: id, movementId };
}
/** @param {any} db @param {any} trip @param {any} actor @param {any} p @param {string} opId */
async function closeTrip(db, trip, actor, p, opId, routeSales = false) {
  if (p.settlementVersion === 1) {
    // Field's simple route close must not bypass a linked weekly warehouse/sign-off workflow.
    // Read the persisted link, never a client flag; unlinked Field routes retain their simple close.
    const [weekly] = routeSales
      ? await db`select 1 from truck_week_trips where trip_id=${trip.id} limit 1`
      : [true];
    if (weekly) return submitSettlement(db, trip, actor, p);
  }
  uuid(p.closeId);
  const [cash] =
    await db`select * from van_cash_counts where trip_id=${trip.id}`;
  const [stock] =
    await db`select * from van_stock_counts where trip_id=${trip.id}`;
  if (!cash || !stock) refuse("Count cash and stock before closing");
  if (
    !routeSales &&
    !(await db`select 1 from van_cash_remittances where trip_id=${trip.id}`)
      .length
  )
    // VAN-083: not final. The phone keeps the close and sends it again once the office has received the cash.
    throw new ApiError(
      "dependency_missing",
      422,
      "The office must confirm receipt of the cash before closing",
      true,
    );
  if (
    (
      await db`select 1 from van_damage_records where trip_id=${trip.id} and status='pending_approval'`
    ).length
  )
    refuse(
      "A supervisor must decide the damage first",
      "evidence_pending_review",
    );
  if (
    !routeSales &&
    (BigInt(cash.variance_centavos) !== 0n || stock.variance_lines > 0) &&
    p.exceptionsReviewed !== true
  )
    refuse("Review the cash and stock differences");
  if (!Array.isArray(p.operations) || p.operations.length > 5000)
    refuse("Include the trip operation manifest", "invalid_request");
  const known = await tripOperationIds(db, trip.id);
  // SP-0191b: operations an earlier phone of a handed-over trip delivered need not be on the new phone's list.
  const gap = await manifestGap(db, trip, p.operations, known);
  if (gap === "incomplete")
    refuse(
      "Trip manifest must include every accepted trip operation",
      "dependency_missing",
    );
  if (gap === "unsynced")
    refuse(
      "Some trip operations have not reached the office",
      "dependency_missing",
    );
  if (
    p.endOdometerKm !== undefined &&
    (!Number.isFinite(p.endOdometerKm) ||
      p.endOdometerKm < (trip.start_odometer_km ?? 0))
  )
    refuse("End odometer is invalid", "invalid_request");
  const current = await expectedStock(db, trip.id);
  await assertTruckStock(db, trip, current);
  const movementId = await movement(
    db,
    trip,
    actor,
    "van_unload",
    trip.id,
    current
      .filter((l) => l.expectedBase > 0n)
      .map((l) => ({
        ...stockLine(trip, l.facts, l.expectedBase, false, l.status),
        toLocationId: trip.source_location_id,
      })),
    opId,
  );
  await explainStock(
    db,
    trip,
    p.closeId,
    "unload",
    current.map((l) => ({ ...l, delta: -l.expectedBase })),
  );
  await assertTruckStock(db, trip, []);
  await db`update van_trips set status='closed',closed_at=now(),updated_at=now() where id=${trip.id}`;
  await enqueueVanSettlement(db, trip, p);
  await audit(db, trip, actor, "van.trip.close_facts", p.closeId, {
    endOdometerKm: p.endOdometerKm ?? null,
    note: text(p.note),
    operations: p.operations.length,
    exceptionsReviewed: p.exceptionsReviewed === true,
  });
  return { entityId: trip.id, movementId };
}
