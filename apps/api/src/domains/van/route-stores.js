import { enrolmentCommand } from "../org/outlets.js";
import { resolvePrice as officePrice } from "./route-commercial.js";
const resolvePrice = (/** @type {any} */ db, /** @type {any} */ q) =>
  officePrice(db, { ...q, routeSales: true });
import { configuration, PROFILE_ROUTE } from "../callflow/engine.js";
import { masterId } from "../integration/replicas.js";
import { canonicalJson } from "../../core/util.js";
import { text, uuid, refuse } from "./model.js";

/** General, governed prices only: never copy another customer's price or credit.
 * @param {any} db @param {any} trip @param {any[]} products @param {number} at */
export async function routeStoreOffer(db, trip, products, at) {
  const lines = [],
    taxes = [];
  for (const p of products) {
    const price = await resolvePrice(db, {
      organizationId: trip.organization_id,
      productId: p.productId,
      uom: p.uomCode,
      channelKey: null,
      customerCode: null,
      at,
    });
    if (
      price.unitPriceCentavos === null ||
      !price.priceListId ||
      !price.taxTreatment
    )
      continue;
    lines.push({
      productId: p.productId,
      uomCode: p.uomCode,
      unitPriceMinor: String(price.unitPriceCentavos),
      currency: "PHP",
      effectiveFrom: price.effectiveFrom ?? at,
      effectiveTo: price.effectiveTo ?? null,
      priceListCode: "General prices",
    });
    taxes.push({
      productId: p.productId,
      uomCode: p.uomCode,
      sourcePriceListId: price.priceListId,
      treatment: price.taxTreatment,
      taxCode: price.taxCode ?? null,
      taxBasisPoints: price.taxBasisPoints ?? null,
      sourceTaxInclusive: price.sourceTaxInclusive ?? null,
      sourceNetUnitMinor:
        price.sourceUnitPriceCentavos == null
          ? null
          : String(price.sourceUnitPriceCentavos),
      sourceSellingUnitMinor: String(price.unitPriceCentavos),
      sourceKey: price.sapKey ?? null,
      sourceVersion: price.sapVersion ?? null,
      effectiveFrom: price.effectiveFrom ?? at,
      effectiveTo: price.effectiveTo ?? null,
    });
  }
  const priceListId = lines.length
    ? masterId("route.store.quote", JSON.stringify({ lines, taxes }))
    : null;
  return {
    priceListId,
    lines: lines.map((l) => ({ priceListId, ...l })),
    taxes: taxes.map((t) => ({ priceListId, ...t })),
    callFlow: await configuration(
      db,
      PROFILE_ROUTE,
      {
        id: "00000000-0000-4000-8000-000000000380",
        classification: null,
        channel: null,
      },
      at,
    ),
  };
}

/** Persist the phone alias and the canonical enrollment in the SAME operation transaction.
 * @param {any} ctx @param {any} trip @param {any} actor @param {any} device */
export async function captureRouteStore(ctx, trip, actor, device) {
  if (device.app !== "field-android" || trip.status !== "active")
    refuse("Start day before adding a store");
  const p = ctx.payload,
    alias = uuid(p.outletId);
  const name = text(p.name, 150, true),
    address = text(p.address, 500),
    contact = text(p.contactName, 100);
  await ctx.db`select pg_advisory_xact_lock(hashtextextended(${`route-store:${alias}`},0))`;
  const [old] =
    await ctx.db`select * from route_store_captures where client_outlet_id=${alias}`;
  if (old) {
    if (
      old.profile_id !== actor.profileId ||
      old.device_id !== device.id ||
      old.trip_id !== trip.id ||
      canonicalJson(old.captured_request) !== canonicalJson(p)
    )
      refuse("Store reference already used", "idempotency_conflict");
    return { entityId: old.outlet_id };
  }
  if ((await ctx.db`select 1 from outlets where id=${alias}`).length)
    refuse("Store reference already used", "idempotency_conflict");
  const result = await enrolmentCommand(
    { ...ctx, actor, app: "field-android", routeSales: true },
    "propose",
    {
      clientRequestId: alias,
      name,
      address: address ?? "",
      contactName: contact,
      customer: {
        customerName: name,
        customerAddress: address,
        addressCustom: true,
      },
    },
  );
  if (!result) refuse("Could not save store. Try again.");
  await ctx.db`insert into route_store_captures(client_outlet_id,outlet_id,profile_id,device_id,trip_id,captured_request)
    values(${alias},${result.outletId},${actor.profileId},${device.id},${trip.id},${p})`;
  return { entityId: result.outletId };
}
