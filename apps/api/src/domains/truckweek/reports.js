import { requireCapability } from "../../core/capabilities.js";
import { invalid } from "../../core/errors.js";
import { uuid } from "../org/model.js";
import { locationFor, tripFor } from "../van/access.js";
import { productFor, frozenProduct } from "../van/facts.js";
import { resolvePrice } from "../orders/pricing.js";
import { extend } from "../van/model.js";

/** Persist the request's plan, vehicle, units and governed prices, never a product-master price.
 * @param {any} c @param {any} b @param {string} start @param {any} seller @param {any[]} lines @param {string} [capability] */
export async function requestFacts(
  c,
  b,
  start,
  seller,
  lines,
  capability = "van.manage",
) {
  const at = Date.parse(`${start}T00:00:00+08:00`);
  // Wave 1 starts at the stock request, not coverage planning.
  const plans = /** @type {any[]} */ ([]);
  const [vehicle] =
    await c.db`select * from vehicles where id=${uuid(b.vehicleId)} and status='active' and deleted_at is null for share`;
  if (!vehicle) throw invalid("Choose an active vehicle.");
  await requireCapability(c, capability, vehicle.org_unit_id);
  const depot = await locationFor(
    c.db,
    c.actor,
    vehicle.home_location_id,
    capability,
  );
  const truck = await locationFor(
    c.db,
    c.actor,
    vehicle.truck_location_id,
    capability,
  );
  if (
    depot.type === "truck" ||
    truck.type !== "truck" ||
    depot.organization_id !== vehicle.organization_id ||
    truck.organization_id !== vehicle.organization_id
  )
    throw invalid(
      "Choose a vehicle with a truck and issuing depot in the same organization.",
    );
  if (
    !Array.isArray(b.tripIds) ||
    b.tripIds.length > 50 ||
    new Set(b.tripIds).size !== b.tripIds.length
  )
    throw invalid("Choose up to 50 distinct trips for this stock week.");
  const trips = [];
  for (const id of [...b.tripIds].sort()) {
    const trip = await tripFor(c.db, c.actor, uuid(id), capability, true);
    const day = String(
      trip.service_date instanceof Date
        ? trip.service_date.toISOString()
        : trip.service_date,
    ).slice(0, 10);
    if (
      trip.salesperson_profile_id !== seller.id ||
      trip.vehicle_id !== vehicle.id ||
      trip.source_location_id !== depot.id ||
      trip.status === "cancelled" ||
      trip.deleted_at ||
      day < start ||
      Date.parse(day) >= Date.parse(start) + 7 * 86400000
    )
      throw invalid(
        "Use this salesman's trips for this week, on the chosen truck and from its issuing depot.",
      );
    trips.push({ id: trip.id, number: trip.trip_number });
  }
  const channel =
    b.priceChannel == null || b.priceChannel === ""
      ? null
      : String(b.priceChannel).trim();
  if (channel && channel.length > 120)
    throw invalid("Choose a configured pricing channel.");
  const products = [];
  for (const l of lines) {
    const p = await productFor(c.db, l.productId);
    if (p.organization_id !== vehicle.organization_id)
      throw invalid("Use products in the vehicle's organization.");
    const price = await resolvePrice(c.db, {
      organizationId: vehicle.organization_id,
      productId: p.id,
      uom: p.base_code,
      channelKey: channel,
      customerCode: null,
      at,
    });
    products.push({
      ...frozenProduct(p),
      requestedBase: l.requestedBase,
      unitPriceMinor:
        price.unitPriceCentavos === null
          ? null
          : String(price.unitPriceCentavos),
      priceSource: price.source,
      priceKey: price.sapKey ?? null,
      priceVersion: price.sapVersion ?? null,
    });
  }
  return {
    plans: plans.map((/** @type {any} */ p) => ({
      id: p.id,
      version: p.version,
      hash: p.content_hash,
    })),
    organizationId: vehicle.organization_id,
    depotCode: depot.code,
    vehicleId: vehicle.id,
    vehicle: vehicle.vehicle_code,
    plate: vehicle.plate_number,
    depotId: depot.id,
    depot: depot.name,
    truckLocationId: truck.id,
    priceChannel: channel,
    sapOrderReference:
      typeof b.sapOrderReference === "string"
        ? b.sapOrderReference.trim().slice(0, 100)
        : "",
    seller: seller.name,
    products: products.sort((a, b) => a.productId.localeCompare(b.productId)),
    trips,
  };
}

/** Missing prices/counts and negative accountability stay unknown, never partial or zero totals.
 * @param {any} week @param {any[]} lines */
export function cashierFacts(week, lines) {
  const priced = lines.map((l) => {
    const f = week.request_facts?.products?.find(
      (/** @type {any} */ p) => p.productId === l.productId,
    );
    const quantity =
      l.countedBase === null
        ? null
        : l.servedBase + (l.carriedBase ?? 0) - l.countedBase;
    const price = f?.unitPriceMinor ?? null;
    const amount =
      quantity === null || quantity < 0 || price === null
        ? null
        : String(
            extend(BigInt(price), BigInt(quantity), BigInt(f.quantityScale)),
          );
    return {
      ...l,
      quantityScale: f?.quantityScale ?? l.quantityScale ?? "1",
      unitPriceMinor: price,
      priceSource: f?.priceSource ?? "missing",
      accountableBase: quantity,
      accountableMinor: amount,
    };
  });
  return {
    lines: priced,
    amountMinor: priced.some((l) => l.accountableMinor === null)
      ? null
      : String(priced.reduce((n, l) => n + BigInt(l.accountableMinor), 0n)),
  };
}

export { printReport } from "./weekly-print.js";
export { quantityText } from "./display.js";
