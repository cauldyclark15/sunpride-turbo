import { locationFor } from "./access.js";
import {
  productFor,
  frozenProduct,
  explainStock,
  expectedStock,
} from "./facts.js";
import { postMovement } from "../inventory/posting.js";
import { integer, rows, uuid, refuse } from "./model.js";

/** Freeze the approved request/checker's actuals before the seller starts. No stock is posted here.
 * @param {any} db @param {any} trip @param {string} weekId */
export async function prepareRouteStock(db, trip, weekId) {
  const [old] =
    await db`select trip_id from route_day_stock_sheets where trip_id=${trip.id}`;
  if (old || !["loaded", "loading", "planned"].includes(trip.status)) return;
  const request =
    await db`select l.product_id,coalesce(l.approved_base,l.requested_base) as requested_base,l.served_base,k.loaded_base from truck_week_lines l
    left join truck_week_loaded_lines k on k.week_id=l.week_id and k.product_id=l.product_id where l.week_id=${weekId} order by l.product_id`;
  const balances =
    await db`select product_id,available_base,damaged_base from inventory_balances where location_id=${trip.truck_location_id} and deleted_at is null`;
  const ids = [
    ...new Set([
      ...request.map((/** @type {any} */ l) => l.product_id),
      ...balances
        .filter(
          (/** @type {any} */ b) =>
            BigInt(b.available_base ?? 0) || BigInt(b.damaged_base ?? 0),
        )
        .map((/** @type {any} */ b) => b.product_id),
    ]),
  ];
  const lines = [];
  for (const id of ids) {
    const r = request.find((/** @type {any} */ l) => l.product_id === id);
    const b = balances.find((/** @type {any} */ l) => l.product_id === id);
    const current = BigInt(b?.available_base ?? 0);
    const actual =
      current > 0n || r?.loaded_base != null || Number(r?.served_base) > 0
        ? current
        : BigInt(r?.requested_base ?? 0);
    lines.push({
      ...frozenProduct(await productFor(db, id)),
      expectedBase: String(actual),
      currentBase: String(current),
      damagedBase: String(b?.damaged_base ?? 0),
    });
  }
  if (lines.length)
    await db`insert into route_day_stock_sheets(trip_id,week_id,lines) values(${trip.id},${weekId},${lines}) on conflict do nothing`;
}

/** @param {any} db @param {any} trip */
export async function routeStockSnapshot(db, trip) {
  const [sheet] =
    await db`select * from route_day_stock_sheets where trip_id=${trip.id}`;
  if (!sheet) return null;
  const [confirmation] =
    await db`select facts from route_day_confirmations where trip_id=${trip.id} and kind='stock_in'`;
  return {
    weekId: sheet.week_id,
    lines: sheet.lines,
    confirmed: !!confirmation,
    actuals: confirmation?.facts.lines ?? null,
  };
}

/** Actual stock becomes sellable atomically, using only the canonical inventory writer.
 * A checker-posted load is NOT loaded twice; edits move only the difference.
 * @param {any} db @param {any} trip @param {any} actor @param {any} device @param {any} p @param {string} opId */
export async function confirmRouteStock(db, trip, actor, device, p, opId) {
  if (device.app !== "field-android" || trip.status !== "loaded")
    refuse("Confirm stock before starting the day.");
  const sheet = await routeStockSnapshot(db, trip);
  await locationFor(db, actor, trip.truck_location_id, "van.operate");
  await locationFor(db, actor, trip.source_location_id, "van.operate");
  if (!sheet || sheet.confirmed)
    refuse("Stock already confirmed. Tap Start day.");
  const supplied = rows(p.lines);
  if (supplied.length !== sheet.lines.length)
    refuse("Count every product. Then tap Confirm.", "invalid_request");
  const seen = new Set(),
    actuals = [],
    events = [];
  /** @type {any[]} */ const moves = [];
  for (const input of supplied) {
    const id = uuid(input.productId),
      line = sheet.lines.find((/** @type {any} */ l) => l.productId === id);
    if (!line || seen.has(id))
      refuse("Check the product list. Then tap Confirm.", "invalid_request");
    seen.add(id);
    const actual = integer(input.actualBase),
      current = BigInt(line.currentBase),
      delta = actual - current;
    const [balance] =
      await db`select available_base,damaged_base from inventory_balances where location_id=${trip.truck_location_id} and product_id=${id} and deleted_at is null for update`;
    if (
      BigInt(balance?.available_base ?? 0) !== current ||
      BigInt(balance?.damaged_base ?? 0) !== BigInt(line.damagedBase)
    )
      refuse("Stock changed. Refresh and check your load.", "stock_conflict");
    if (delta !== 0n) {
      moves.push({
        productId: id,
        quantityBase: Number(delta < 0n ? -delta : delta),
        uom: line.uomCode,
        fromLocationId:
          delta > 0n ? trip.source_location_id : trip.truck_location_id,
        toLocationId:
          delta > 0n ? trip.truck_location_id : trip.source_location_id,
      });
      events.push({ productId: id, delta, facts: line });
    }
    actuals.push({
      productId: id,
      actualBase: String(actual),
      expectedBase: line.expectedBase,
    });
  }
  if (moves.length) {
    await postMovement(db, {
      kind: "van_load",
      organizationId: trip.organization_id,
      sourceType: "route_stock_in",
      sourceId: trip.id,
      idempotencyKey: `route-stock:${opId}`,
      occurredAt: p.deviceTime,
      actor,
      authorizedLocations: [trip.source_location_id, trip.truck_location_id],
      lines: moves,
    });
    await explainStock(db, trip, opId, "load", events);
  }
  // A previously empty van still needs explicit zero stock facts for its counted products.
  const explained = await expectedStock(db, trip.id);
  for (const l of sheet.lines)
    if (!explained.some((/** @type {any} */ e) => e.productId === l.productId))
      await explainStock(db, trip, opId, "load", [
        { productId: l.productId, delta: 0n, facts: l },
      ]);
  await db`insert into route_day_confirmations(id,trip_id,kind,profile_id,device_id,captured_at,facts) values(${opId},${trip.id},'stock_in',${actor.profileId},${device.id},${new Date(p.deviceTime)},${{ weekId: sheet.weekId, lines: actuals }})`;
  for (const l of actuals)
    await db`update truck_week_lines set served_base=${l.actualBase},updated_at=now() where week_id=${sheet.weekId} and product_id=${l.productId}`;
  return { entityId: opId };
}

/** Independent SP-0376 checker facts, not a second checker or a fabricated count.
 * @param {any} db @param {any} trip */
export async function routeAuditSnapshot(db, trip) {
  const [check] =
    await db`select c.id,c.facts,c.basis_hash from truck_week_trips x join truck_week_checks c on c.week_id=x.week_id where x.trip_id=${trip.id} order by c.created_at desc,c.id desc limit 1`;
  const [confirmed] =
    await db`select facts from route_day_confirmations where trip_id=${trip.id} and kind='audit' order by captured_at desc,id desc limit 1`;
  return check
    ? {
        checkId: check.id,
        checker: check.facts.checker,
        lines: check.facts.lines.map((/** @type {any} */ l) => ({
          productId: l.productId,
          name: l.name,
          uom: l.uom,
          quantityScale: l.quantityScale,
          expectedBase: String(l.loadedBase - l.soldBase),
          countedBase: String(l.checkerBase),
          differenceBase: String(l.checkerBase - (l.loadedBase - l.soldBase)),
        })),
        confirmed: confirmed?.facts.checkId === check.id,
      }
    : null;
}

/** May follow trip.close: the checker and cash hand-in are depot work, not selling.
 * @param {any} db @param {any} trip @param {any} actor @param {any} device @param {any} p @param {string} opId */
export async function confirmRouteAudit(db, trip, actor, device, p, opId) {
  const snapshot = await routeAuditSnapshot(db, trip);
  if (
    device.app !== "field-android" ||
    !snapshot ||
    snapshot.checkId !== p.checkId
  )
    refuse("Count changed. Refresh and check it again.");
  await db`insert into route_day_confirmations(id,trip_id,kind,profile_id,device_id,captured_at,facts) values(${opId},${trip.id},'audit',${actor.profileId},${device.id},${new Date(p.deviceTime)},${snapshot})`;
  return { entityId: opId };
}

/** Salesman's cash hand-in declaration, not an office receipt or sign-off.
 * @param {any} db @param {any} trip @param {any} actor @param {any} device @param {any} p @param {string} opId */
export async function recordRouteCashHandin(db, trip, actor, device, p, opId) {
  if (device.app !== "field-android") refuse("Use your Route Sales phone.");
  const [cash] =
    await db`select * from van_cash_counts where trip_id=${trip.id}`;
  if (!cash || integer(p.amountMinor) !== BigInt(cash.declared_centavos))
    refuse("Count cash first. Then tap Hand in.");
  await db`insert into route_day_confirmations(id,trip_id,kind,profile_id,device_id,captured_at,facts) values(${opId},${trip.id},'cash_handover',${actor.profileId},${device.id},${new Date(p.deviceTime)},${{ expectedMinor: cash.expected_centavos, countedMinor: cash.declared_centavos, officeReceived: false }})`;
  return { entityId: opId };
}
