import { routeStoreOffer } from "./route-stores.js";
import { routeStockSnapshot, routeAuditSnapshot } from "./route-stock.js";
import { routeReceivables } from "./route-collections.js";
import { modeAt, modeBundle } from "../storepos/model.js";
import { callSnapshot } from "../availability/calls.js";
import { tx } from "@sunpride/db/client";
import { deliveryBundle } from "../presell/driver.js";
import {
  configurationsForApp,
  configurations,
  PROFILE_ROUTE,
  hasConfiguredFlowsForApp,
} from "../callflow/engine.js";
import { tenderPolicy } from "../fiscal/tenders.js";
import { capBundle } from "../fiscal/privilege-cap.js";
import { surfaceEnabled } from "../fiscal/legal-sale.js";
import { fiscalBundle } from "../fiscal/transactions.js";
import { routeBundle } from "./route-read.js";
import { ApiError } from "../../core/errors.js";
import { actorFor } from "../../core/context.js";
import { requireCapability } from "../../core/capabilities.js";
import { resolvePrice, routeCredit } from "./route-commercial.js";
import { authorityContext } from "../fiscal/authority.js";
import { schemeFeed } from "./schemes.js";
import { cachedCreditView, creditTerms } from "../integration/credit-view.js";
import { creditRequestsForTrip } from "../integration/credit-exceptions.js";
import { nativeSchemeContext } from "../tpm/native-context.js";
import { masterId } from "../integration/replicas.js";
import { currentDeviceActor, tripFor, outletFor } from "./access.js";
import { VAN_APP } from "./selling.js";
import { productFor, stockBearing } from "./facts.js";
import { eligibleFreeBase } from "../inventory/eligible.js";
import { catalogueMetadata } from "../masters/catalogue.js";
import { approvalKey } from "./approvals.js";
import { refundBundle } from "../fiscal/refunds.js";
import { tripRefunds } from "./refunds.js";
import { pickupDecisions } from "./pickups.js";
import { vanDayBundle } from "./dayboard.js";
import {
  date,
  today,
  dayString,
  PAYMENT_METHODS,
  DAMAGE_POLICY,
  CLOSE_POLICY,
  LOAD_REASONS,
  DAMAGE_REASONS,
  VOID_REASONS,
  CASH_VARIANCE_REASONS,
  STOCK_VARIANCE_REASONS,
} from "./model.js";
import { customerMasterSummaries } from "../masters/customers.js";

/** @param {any} env @param {string|null} tripId */
export function policy(env, tripId) {
  const key = (/** @type {string} */ kind) => {
    try {
      return tripId ? approvalKey(env, tripId, kind) : null;
    } catch {
      return null;
    }
  };
  return {
    allowNegativeStock: false,
    loadDiscrepancyRequiresApproval: true,
    walkInAllowed: false,
    loadDiscrepancyReasons: LOAD_REASONS,
    damageReasons: DAMAGE_REASONS,
    paymentMethods: PAYMENT_METHODS,
    damagePolicy: DAMAGE_POLICY,
    voidReasons: VOID_REASONS,
    voidApproval: { required: true, thresholdMinor: "0", key: key("void") },
    cashReconciliation: {
      approvalRequired: true,
      toleranceMinor: "5000",
      reasons: CASH_VARIANCE_REASONS,
      key: key("cash"),
    },
    stockReconciliation: {
      approvalRequired: true,
      reasons: STOCK_VARIANCE_REASONS,
      key: key("stock"),
    },
    tripClose: CLOSE_POLICY,
  };
}
/**
 * IP-INT3: the van sale takes cash plus one other tender (`payment.parts` / `payments[]`). `policy.splitTender` is a new
 * key in the frozen v1 `policy` object (additionalProperties:false in beta.26/27), so it goes only to a phone that proves
 * it is the new build. beta.26/27 already send `handheld:true`; only the hh2 build also sends `vanDay:true`.
 * @param {any} ctx
 */
export function splitTenderFlag(ctx) {
  return ctx.params.handheld === true && ctx.params.vanDay === true
    ? { splitTender: true }
    : {};
}

/**
 * r6van4: truck stock the office will not let leave for a sale (quarantined, recall-held, expired or too close to
 * expiry lots), per product. The phone subtracts it from what it may sell, so it never prints an invoice the office
 * then refuses ("Insufficient eligible lot stock" refused SI-000000005 on a quarantined Sardines lot). The truck stock
 * itself is unchanged: those goods are still physically on the truck and are counted at the stock count.
 * @param {any} db @param {any} trip @param {any[]} balances @param {number} [at] */
export async function heldStock(db, trip, balances, at = Date.now()) {
  const withStock = balances.filter(
    (/** @type {any} */ b) => Number(b.available_base ?? 0) > 0,
  );
  if (!withStock.length) return [];
  const free = await eligibleFreeBase(
    db,
    trip.truck_location_id,
    withStock.map((/** @type {any} */ b) => b.product_id),
    { org: trip.organization_id, at },
  );
  /** @type {{productId:string,quantityBase:string}[]} */ const out = [];
  for (const b of withStock) {
    const held = Number(b.available_base) - (free.get(b.product_id) ?? 0);
    if (held > 0)
      out.push({ productId: b.product_id, quantityBase: String(held) });
  }
  return out;
}
/**
 * NF-5: the cash payments the office holds for a trip (`sale`, `void_refund`, `refund`; method cash), per sale. The
 * handheld adds the ones for sales it does not have (made on the seller's previous phone), so its expected cash equals
 * `cashExpectation` instead of being refused at upload as "Expected cash changed".
 * @param {any} db @param {string} tripId
 */
export async function serverCash(db, tripId) {
  const rows =
    await db`select sale_id,kind,amount_centavos::text as amount from van_payments
      where trip_id=${tripId} and method='cash' and sale_id is not null order by created_at,id limit 5001`;
  if (rows.length > 5000) return null;
  return rows.map((/** @type {any} */ r) => ({
    saleId: r.sale_id,
    kind: r.kind,
    amountMinor: r.amount,
  }));
}
/**
 * IP-P0 (SPEC 5.3): who this handheld is for, so "No trip for today" can name the van and the supervisor.
 * The van is today's trip, else the last trip this handheld or seller drove. The supervisor is the seller's current
 * employee-assignment supervisor, else the profile's supervisor. Unknown parts are null. `supervisorPhone` is the
 * number the office keeps on that supervisor's profile (null until it is filled in).
 * @param {any} db @param {any} actor @param {any} device @param {any} [trip]
 */
export async function handheldInfo(db, actor, device, trip) {
  const [vehicle] = trip
    ? await db`select vehicle_code,plate_number from vehicles where id=${trip.vehicle_id}`
    : await db`select v.vehicle_code,v.plate_number from van_trips t join vehicles v on v.id=t.vehicle_id
        where t.deleted_at is null and t.status<>'cancelled' and (t.salesperson_profile_id=${actor.profileId}
          or (t.started_device_id=${device.id} and not exists(select 1 from company_phone_custody c where c.device_id=${device.id})))
        order by t.service_date desc,t.created_at desc limit 1`;
  const [assigned] =
    await db`select p.name,p.phone,p.user_id from employee_assignments a join profiles p on p.id=a.supervisor_id
    where a.profile_id=${actor.profileId} and a.deleted_at is null and a.effective_from<=now() and (a.effective_to is null or a.effective_to>now())
      and p.deleted_at is null and p.status='active' limit 1`;
  const [named] = assigned
    ? []
    : await db`select s.name,s.phone,s.user_id from profiles p join profiles s on s.auth_subject=p.supervisor_subject
        where p.id=${actor.profileId} and s.deleted_at is null and s.status='active' limit 1`;
  return {
    vehicleCode: vehicle?.vehicle_code ?? null,
    plateNumber: vehicle?.plate_number ?? null,
    supervisorName: (assigned ?? named)?.name ?? null,
    supervisorPhone: (assigned ?? named)?.phone ?? null,
    // VAN-014: the person who can decide this trip's load difference (null: the phone says "your supervisor").
    ...(trip
      ? {
          loadApproverName: await loadApproverName(
            db,
            actor,
            trip,
            (assigned ?? named)?.user_id ?? null,
          ),
        }
      : {}),
  };
}
/** @param {any} db @param {string|null} userId @param {string} unitId */
async function canApproveLoad(db, userId, unitId) {
  if (!userId) return false;
  const who = await actorFor(db, userId);
  if (!who) return false;
  try {
    await requireCapability({ db, actor: who }, "van.load.approve", unitId);
    return true;
  } catch {
    return false;
  }
}
/**
 * VAN-014: the phone names who decides a load difference. The seller's own supervisor when they can decide loads for
 * the trip's unit; otherwise the nearest in-scope load approver (manager, then approver) of the trip's unit or the
 * unit above it. Never the seller (no self-approval). Null when nobody qualifies.
 * @param {any} db @param {any} actor @param {any} trip @param {string|null} supervisorUserId
 */
export async function loadApproverName(db, actor, trip, supervisorUserId) {
  if (
    supervisorUserId &&
    supervisorUserId !== actor.userId &&
    (await canApproveLoad(db, supervisorUserId, trip.org_unit_id))
  ) {
    const [p] =
      await db`select name from profiles where user_id=${supervisorUserId} and status='active' and deleted_at is null limit 1`;
    if (p?.name) return p.name;
  }
  const candidates = await db`with recursive up(id,depth) as (
      select ${trip.org_unit_id}::uuid,0 union all select u.parent_id,up.depth+1 from org_units u join up on u.id=up.id where u.parent_id is not null and up.depth<20)
    select p.user_id,p.name from profiles p join up on up.id=p.org_unit_id
    where p.status='active' and p.deleted_at is null and p.role in ('manager','approver') and p.user_id is distinct from ${actor.userId}
    order by up.depth, case p.role when 'manager' then 0 else 1 end, p.name limit 20`;
  for (const c of candidates)
    if (await canApproveLoad(db, c.user_id, trip.org_unit_id)) return c.name;
  return null;
}
/** @param {any[]} rows @param {number} bound */
function complete(rows, bound) {
  if (rows.length > bound)
    throw new ApiError(
      "projection_too_large",
      422,
      "Van reference data exceeds the supported bound; narrow the trip catalog",
    );
  return rows;
}
/** @param {any} env @returns {import('../../core/sync.js').Projection} */
export function vanProjection(env) {
  const snapshot = async (/** @type {any} */ ctx) => ({
    data: await bundle(ctx, env),
    next: null,
  });
  return {
    params: (p) => {
      if (p.schemeEngine !== undefined && p.schemeEngine !== 1)
        throw new ApiError(
          "version_unsupported",
          426,
          "Update the native promotion engine",
          false,
          { action: "update" },
        );
      return {
        serviceDate: date(p.serviceDate),
        ...(p.routeSales === true ? { routeSales: true } : {}),
        ...(p.routeStores === true ? { routeStores: true } : {}),
        ...(p.catalogue === true ? { catalogue: true } : {}),
        ...(p.schemeEngine === 1 ? { schemeEngine: 1 } : {}),
        ...(p.posMode === true ? { posMode: true } : {}),
        // IP-P0: the van app that can read the handheld card, the trip float and the recount note says so.
        // Older apps validate the frozen v1 trip/load/policy strictly and never ask.
        ...(p.handheld === true ? { handheld: true } : {}),
        // IP-VANDAY: roster, crew on this phone and the suggested/dispatched load; older apps never ask.
        ...(p.vanDay === true ? { vanDay: true } : {}),
        // IP-REFUND: refunds of part of a sale (reasons, supervisor amount, credit-memo range); older apps never ask.
        ...(p.refunds === true ? { refunds: true } : {}),
        // IP-SCPWD-CAP: the senior/PWD weekly limit and each card's use this week; only a phone that asks gets it.
        ...(p.privilegeCap === true ? { privilegeCap: true } : {}),
        // VAN-034: a van handheld with no POS mode row gets no `storePos`, so the limit rides `policy.privilegeCap` for a build that asks.
        ...(p.vanPrivilegeCap === true ? { vanPrivilegeCap: true } : {}),
        // SP-0169: whether Senior/PWD discounts are switched on for this van route / till; older apps never ask.
        ...(p.privilegeSwitch === true ? { privilegeSwitch: true } : {}),
        // r6van3: the office's decision on returns held for its approval (pickup review); older apps never ask.
        ...(p.pickupDecisions === true ? { pickupDecisions: true } : {}),
      };
    },
    snapshot,
    // CORE currently cannot emit snapshot mode for a since-cursor cycle. Refuse rather
    // than mislabel a full replacement as a delta or renew authority over stale data.
    scopeKeys: () => {
      throw new ApiError(
        "cursor_invalid",
        409,
        "Van stock requires a fresh full snapshot",
        false,
        { action: "rebootstrap" },
      );
    },
  };
}
/** SP-0169: the office's Senior/PWD switch for this van route (unit) or till (register), as the sale op will check it.
 * @param {any} db @param {'van'|'store'} surface @param {string|null} ref org unit (van) or register id (store) @param {string|null} routeId */
async function privilegeSwitch(db, surface, ref, routeId) {
  if (!ref) return {};
  let orgUnitId = ref;
  if (surface === "store") {
    const [r] =
      await db`select l.org_unit_id from store_registers r join inventory_locations l on l.id=r.location_id where r.id=${ref}`;
    if (!r) return {};
    orgUnitId = r.org_unit_id;
  }
  const enabled = await surfaceEnabled(db, {
    orgUnitId,
    surface,
    routeId,
    at: Date.now(),
  });
  return { privilegeDiscount: { surface, enabled } };
}
/** Complete seller/trip DTO; never serializes a raw database document. @param {any} ctx @param {any} env */
export async function bundle(ctx, env) {
  return tx(ctx.db, async (db) => {
    const { actor, device, partner } = await currentDeviceActor(
      db,
      ctx.actor,
      ctx.device.id,
    );
    const serviceDate = date(ctx.params.serviceDate);
    if (serviceDate !== today())
      throw new ApiError(
        "wrong_date",
        422,
        "Only today's trip can be downloaded",
      );
    const posMode = await modeAt(db, device.id);
    if (posMode?.mode === "store" && ctx.params.posMode !== true)
      throw new ApiError(
        "update_required",
        422,
        "Update this POS to use Store mode",
      );
    const modeFacts =
      ctx.params.posMode === true
        ? await modeBundle(db, actor, device, posMode, {
            taxFacts: ctx.params.handheld === true,
            refunds: ctx.params.refunds === true,
          })
        : null;
    // IP-SCPWD-CAP: the senior/PWD weekly limit and each card's use rides inside `storePos` (already stripped from the frozen
    // v1 policy by every build that asks for posMode), only for a phone that asks with `params.privilegeCap`.
    const storePos =
      modeFacts && ctx.params.privilegeCap === true
        ? { ...modeFacts, privilegeCap: await capBundle(db, Date.now(), env) }
        : modeFacts;
    // VAN-034: the weekly limit for a van-only handheld (no POS mode, so no `storePos`); the codec strips it before the frozen v1 check.
    const vanCap =
      ctx.params.vanPrivilegeCap === true &&
      !(modeFacts && ctx.params.privilegeCap === true)
        ? { privilegeCap: await capBundle(db, Date.now(), env) }
        : {};
    let trips =
      storePos?.mode === "store"
        ? []
        : await db`select id from van_trips where salesperson_profile_id=${actor.profileId} and (service_date=${serviceDate} or ${device.app === "field-android"} and service_date<${serviceDate}) and status not in ('cancelled','closed') and deleted_at is null order by created_at desc limit 2`;
    // Sequential trips are allowed after settlement; only multiple OPEN trips are ambiguous.
    // Keep the latest closed trip visible when the office has not planned the next one yet.
    if (!trips.length && storePos?.mode !== "store")
      trips =
        await db`select id from van_trips where salesperson_profile_id=${actor.profileId} and service_date=${serviceDate} and status='closed' and deleted_at is null order by created_at desc limit 1`;
    if (trips.length > 1)
      throw new ApiError(
        "trip_conflict",
        409,
        "More than one trip needs office reconciliation",
      );
    const handheld = ctx.params.handheld === true;
    // SP-0169: a till tells the phone its own Senior/PWD switch (the van one is set once the trip is known below).
    const storeSwitch =
      ctx.params.privilegeSwitch === true && storePos?.mode === "store"
        ? await privilegeSwitch(db, "store", storePos.registerId, null)
        : {};
    const empty = {
      serviceDate,
      seller: { profileId: actor.profileId, name: actor.name },
      policy: {
        ...policy(env, null),
        ...(storePos ? { storePos } : {}),
        ...vanCap,
        ...storeSwitch,
        ...(handheld
          ? {
              handheld: await handheldInfo(db, actor, device, null),
              ...splitTenderFlag(ctx),
            }
          : {}),
      },
      trip: null,
      load: null,
      truckStock: [],
      products: [],
      customers: [],
      priceLines: [],
      damageRecords: [],
      promotions: [],
      callFlowCalls: [],
      availability: [],
      deliveryDrops: [],
    };
    if (storePos?.mode === "store" || !trips.length) {
      if (ctx.params.vanDay === true && storePos?.mode !== "store")
        return {
          ...empty,
          vanDay: await vanDayBundle(db, actor, device, null, serviceDate),
        };
      return empty;
    }
    const trip = await tripFor(db, actor, trips[0].id, "van.operate");
    if (trip.started_device_id && trip.started_device_id !== device.id)
      throw new ApiError(
        "out_of_scope",
        403,
        "Trip is bound to another handheld",
      );
    const [vehicle] =
      await db`select * from vehicles where id=${trip.vehicle_id}`;
    const [route] = trip.route_id
      ? await db`select * from routes where id=${trip.route_id}`
      : [];
    const [load] =
      await db`select * from van_trip_loads where trip_id=${trip.id} and status<>'cancelled' and deleted_at is null`;
    /** @type {any[]} */ const lines = load
      ? await db`select l.*,p.name from van_trip_load_lines l join products p on p.id=l.product_id where l.load_id=${load.id} and l.deleted_at is null order by l.line_number`
      : [];
    // Only truck rows holding stock in some status, or for a planned load line, reference a product. A historical
    // all-zero row owes the phone nothing; counting it would multiply every outlet by dead products (still bounded below).
    const routeStock =
      device.app === "field-android"
        ? await routeStockSnapshot(db, trip)
        : null;
    const loadProductIds = new Set([
      ...lines.map((l) => l.product_id),
      ...(routeStock?.lines ?? []).map((/** @type {any} */ l) => l.productId),
    ]);
    /** @type {any[]} */ const balances = complete(
      await db`select * from inventory_balances where location_id=${trip.truck_location_id} and deleted_at is null
        and (${stockBearing(db)} ${loadProductIds.size ? db`or product_id in ${db([...loadProductIds])}` : db``}) order by product_id limit 501`,
      500,
    );
    const productIds = [
      ...new Set(
        [
          ...lines.map((l) => l.product_id),
          ...loadProductIds,
          ...balances.map((b) => b.product_id),
        ].filter(Boolean),
      ),
    ];
    if (productIds.length > 500)
      throw new ApiError(
        "projection_too_large",
        422,
        "Trip has more than 500 products",
      );
    const products = [];
    for (const id of productIds) {
      const p = await productFor(db, id);
      /** @type {any[]} */ const codes = complete(
        await db`select b.barcode,u.code from product_barcodes b join units_of_measure u on u.id=b.uom_id where b.product_id=${id} and b.active and b.deleted_at is null limit 501`,
        500,
      );
      // F-616 is opt-in: older APKs validate frozen v1 product keys strictly.
      const catalogue =
        ctx.params.catalogue === true
          ? await catalogueMetadata(db, id, ctx.now)
          : null;
      products.push({
        ...(catalogue ? { catalogue } : {}),
        // IP-HH2: the office's category for the phone's chips. Opt-in (`params.categories`): the frozen v1 product
        // schema of older APKs rejects unknown keys, so nothing changes unless the phone asks.
        ...(ctx.params.categories === true && p.category
          ? { category: String(p.category).slice(0, 60) }
          : {}),
        productId: id,
        code: p.code,
        name: p.name,
        uomCode: p.base_code,
        quantityScale: String(p.quantityScale),
        barcodes: codes.map((c) => c.barcode),
        barcodeUnits: codes
          .filter((c) => p.factors.has(c.code))
          .map((c) => ({
            barcode: c.barcode,
            uomCode: c.code,
            baseQuantity: String(p.factors.get(c.code)),
          })),
      });
    }
    // Current persisted ownership, not a historical customer link, is the authorization key.
    // SP-0191: the van bundle is the same for every selling phone (Van app or a Field app with Selling on), so its
    // call-flow answer is always the Van app's; the Field app's own visits keep using the field bundle.
    const configured = await hasConfiguredFlowsForApp(db, VAN_APP, ctx.now);
    /** @type {any[]} */ const candidates = complete(
      partner
        ? await db`select o.id,a.sequence,a.route_id from distributor_outlets g join outlets o on o.id=g.outlet_id
        left join outlet_assignments a on a.outlet_id=o.id and a.effective_from<=now() and (a.effective_to is null or a.effective_to>now()) and a.deleted_at is null
        where g.distributor_id=${partner.distributor_id} and g.effective_from<=now() and (g.effective_to is null or g.effective_to>now()) and o.status='active' and o.deleted_at is null order by a.sequence nulls last,o.code limit 601`
        : await db`select o.id,a.sequence,a.route_id from outlets o
        left join outlet_assignments a on a.outlet_id=o.id and a.effective_from<=now() and (a.effective_to is null or a.effective_to>now()) and a.deleted_at is null
        left join territory_ownerships own on own.territory_id=a.territory_id and own.effective_from<=now() and (own.effective_to is null or own.effective_to>now()) and own.deleted_at is null
        where o.status='active' and o.deleted_at is null and
        (a.route_id=${trip.route_id} or (a.route_id is null and o.custodian_org_unit_id=${trip.org_unit_id}) or
          ((${configured} or ${device.app === "field-android"}) and (case when a.id is null then o.custodian_org_unit_id else own.org_unit_id end)=${trip.org_unit_id}))
        order by case when a.route_id=${trip.route_id} then 0 else 1 end,a.sequence nulls last,o.code limit 601`,
      600,
    );
    /** @type {any[]} */ const customers = [],
      priceLines = [],
      taxQuotes = [],
      schemeContexts = [];
    const priceKeys = new Set();
    const quotedAt = ctx.now ?? Date.now();
    /** @type {Record<string,any>} */ const creditSnapshots = {};
    /** @type {Map<string,Map<string,string|null>>} */ const sourceLists =
      new Map();
    for (const candidate of candidates) {
      let o;
      try {
        o = await outletFor(db, actor, candidate.id);
      } catch (e) {
        if (e instanceof ApiError && e.status === 403) continue;
        throw e;
      }
      // F-112: one cached SAP read, never hundreds of synchronous provider checks during bootstrap.
      const creditSnapshot =
        device.app === "field-android"
          ? null
          : await cachedCreditView(
              db,
              o.customerCode,
              await creditTerms(db, o.id, ctx.now),
              ctx.now,
            );
      if (creditSnapshot) creditSnapshots[o.id] = creditSnapshot;
      const credit =
        device.app === "field-android"
          ? await routeCredit(db, o.id, ctx.now)
          : !creditSnapshot ||
              creditSnapshot.availableMinor === null ||
              creditSnapshot.termsDays === null
            ? null
            : {
                termsDays: creditSnapshot.termsDays,
                availableMinor: creditSnapshot.availableMinor,
              };
      const sourceList = new Map();
      sourceLists.set(o.id, sourceList);
      const nativePrices = [];
      /** @type {any[]} */ const quoteRows = [];
      for (const p of products) {
        const price = await resolvePrice(db, {
          organizationId: trip.organization_id,
          routeSales: device.app === "field-android",
          productId: p.productId,
          uom: p.uomCode,
          channelKey: o.channel,
          customerCode: o.customerCode,
          outletId: o.id,
          at: Date.now(),
        });
        // SP-0317: office price conditions carry governed tax facts and a known gross; one
        // without them (no dated VAT rate) is still skipped rather than inventing receipt tax.
        const condition =
          Boolean(price.conditionId) &&
          price.grossKnown === true &&
          Boolean(price.taxTreatment);
        if (
          price.unitPriceCentavos === null ||
          (!price.priceListId && !condition)
        )
          continue;
        sourceList.set(p.productId, price.priceListId);
        nativePrices.push({ productId: p.productId, uom: p.uomCode, ...price });
        quoteRows.push({
          line: {
            productId: p.productId,
            uomCode: p.uomCode,
            unitPriceMinor: String(price.unitPriceCentavos),
            currency: "PHP",
            effectiveFrom: price.effectiveFrom ?? quotedAt,
            effectiveTo: price.effectiveTo ?? null,
            // Printed on the receipt as "Prices: …" (wire limit 40 characters).
            priceListCode: condition
              ? String(price.sourceName).slice(0, 40)
              : "Selling prices",
          },
          tax: {
            productId: p.productId,
            uomCode: p.uomCode,
            sourcePriceListId: price.priceListId,
            treatment: price.taxTreatment ?? null,
            taxCode: price.taxCode ?? null,
            taxBasisPoints: price.taxBasisPoints ?? null,
            sourceTaxInclusive: price.sourceTaxInclusive ?? null,
            sourceNetUnitMinor:
              price.sourceUnitPriceCentavos == null
                ? null
                : String(price.sourceUnitPriceCentavos),
            sourceSellingUnitMinor: String(price.unitPriceCentavos),
            sourceKey: price.sapKey ?? price.conditionId ?? null,
            sourceVersion: price.sapVersion ?? null,
            effectiveFrom: price.effectiveFrom ?? quotedAt,
            effectiveTo: price.effectiveTo ?? null,
          },
        });
      }
      // F-016 a customer quote may combine base, channel and customer conditions. The offline grouping is a quote
      // identity, not a second authoritative price list. VAN-006: it is keyed by the quote's CONTENT, so customers
      // priced identically share one set of lines; keyed per outlet, a route of 30+ stores x 20+ products overflowed
      // the frozen 600-line bound and the whole bundle was refused (the handheld never saw its dispatched trip).
      const priceListId = quoteRows.length
        ? masterId("van.priceQuote", JSON.stringify(quoteRows))
        : null;
      if (priceListId && !priceKeys.has(priceListId)) {
        priceKeys.add(priceListId);
        for (const q of quoteRows) {
          priceLines.push({ priceListId, ...q.line });
          taxQuotes.push({ priceListId, ...q.tax });
        }
        complete(priceLines, 600);
      }
      if (ctx.params.schemeEngine === 1)
        schemeContexts.push(
          await nativeSchemeContext(
            { ...ctx, db, actor },
            {
              outletId: o.id,
              channelKey: o.channel,
              orgUnitId: trip.org_unit_id,
              products: products.map((p) => ({
                productId: p.productId,
                uom: p.uomCode,
                name: p.name,
                code: p.code,
              })),
              prices: nativePrices,
            },
          ),
        );
      customers.push({
        outletId: o.id,
        code: o.code,
        name: o.name,
        address: o.address,
        sequence: candidate.sequence ?? null,
        source:
          trip.route_id && candidate.route_id === trip.route_id
            ? "route"
            : "unplanned",
        credit,
        priceListId,
      });
    }
    const newStore =
      device.app === "field-android" &&
      ctx.params.routeSales === true &&
      ctx.params.routeStores === true
        ? await routeStoreOffer(db, trip, products, quotedAt)
        : null;
    if (newStore) {
      priceLines.push(...newStore.lines);
      taxQuotes.push(...newStore.taxes);
      complete(priceLines, 600);
    }
    const flowOutlets = customers.length
      ? await db`select id,classification,channel from outlets where id in ${db(customers.map((c) => c.outletId))}`
      : [];
    const routeSales =
      device.app === "field-android" && ctx.params.routeSales === true;
    const flowConfigs = routeSales
      ? await configurations(db, PROFILE_ROUTE, flowOutlets, ctx.now)
      : await configurationsForApp(db, VAN_APP, flowOutlets, ctx.now, {
          profileId: actor.profileId,
          deviceId: device.id,
        });
    for (const customer of customers)
      if (flowConfigs.has(customer.outletId))
        customer.callFlow = flowConfigs.get(customer.outletId);
    // SP-0170: the client's customer classification (additive keys only).
    const summaries = await customerMasterSummaries(
      db,
      customers.map((c) => c.outletId),
    );
    for (const customer of customers)
      Object.assign(customer, summaries.get(customer.outletId) ?? {});
    const availability = [];
    const retailEnabled =
      (
        await db`select 1 from availability_releases where kind='msl' and status='published' and effective_from<=now() and (effective_to is null or effective_to>now()) limit 1`
      ).length > 0;
    const retailContext = {
      ...ctx,
      db,
      actor,
      device,
      app: VAN_APP,
      availabilityHistory: new Map(),
      availabilityOutletIds: customers.map((c) => c.outletId),
    };
    for (const customer of customers)
      if (trip.status !== "closed" && retailEnabled)
        availability.push(
          await callSnapshot(retailContext, customer.outletId, serviceDate),
        );
    /** @type {any[]} */ const damages = complete(
      await db`select * from van_damage_records where trip_id=${trip.id} and deleted_at is null order by recorded_at desc limit 501`,
      500,
    );
    const routeOps = await routeBundle(db, trip);
    const tripPolicy = policy(env, trip.id);
    const schemes = await schemeFeed(
      db,
      actor,
      customers,
      products,
      sourceLists,
      ctx.now,
    );
    const customerChannels = customers.length
      ? await db`select id,channel from outlets where id in ${db(customers.map((c) => c.outletId))}`
      : [];
    if (routeOps || device.app === "field-android") {
      tripPolicy.tripClose = {
        ...tripPolicy.tripClose,
        requireUploadsSent: false,
        ...(device.app === "field-android"
          ? { exceptionsNeedReview: false }
          : {}),
      };
      tripPolicy.cashReconciliation.approvalRequired = false;
      tripPolicy.stockReconciliation.approvalRequired = false;
    }
    const aliases =
      device.app === "field-android" && customers.length
        ? await db`select client_outlet_id,outlet_id from route_store_captures where profile_id=${actor.profileId} and device_id=${device.id} and outlet_id in ${db(customers.map((c) => c.outletId))}`
        : [];
    for (const a of aliases) {
      const customer = customers.find((c) => c.outletId === a.outlet_id);
      if (customer) customer.outletId = a.client_outlet_id;
      const context = schemeContexts.find((c) => c.outletId === a.outlet_id);
      if (context) context.outletId = a.client_outlet_id;
      const channel = customerChannels.find(
        (/** @type {any} */ c) => c.id === a.outlet_id,
      );
      if (channel) channel.id = a.client_outlet_id;
      if (creditSnapshots[a.outlet_id]) {
        creditSnapshots[a.client_outlet_id] = creditSnapshots[a.outlet_id];
        delete creditSnapshots[a.outlet_id];
      }
    }
    return {
      serviceDate,
      seller: empty.seller,
      policy: {
        ...tripPolicy,
        ...(device.app === "field-android"
          ? {
              voidApproval: { required: false, thresholdMinor: "0", key: null },
            }
          : {}),
        ...(newStore
          ? {
              routeStore: {
                priceListId: newStore.priceListId,
                callFlow: newStore.callFlow,
                stockIn: routeStock,
                audit: await routeAuditSnapshot(db, trip),
                receivables: await routeReceivables(db, actor, customers),
                pins: customers.length
                  ? await db`select outlet_id as "outletId",latitude,longitude from outlet_pins where outlet_id in ${db(customers.map((c) => aliases.find((/** @type {any} */ a) => a.client_outlet_id === c.outletId)?.outlet_id ?? c.outletId))} and status='verified' and deleted_at is null and effective_from<=now() and (effective_to is null or effective_to>now())`
                  : [],
              },
            }
          : {}),
        ...(storePos ? { storePos } : {}),
        ...vanCap,
        ...(ctx.params.privilegeSwitch === true
          ? await privilegeSwitch(db, "van", trip.org_unit_id, trip.route_id)
          : {}),
        ...(handheld
          ? {
              handheld: await handheldInfo(db, actor, device, trip),
              ...splitTenderFlag(ctx),
            }
          : {}),
        ...(ctx.params.refunds === true
          ? {
              refunds: await refundBundle(db, {
                approvalKey: (() => {
                  try {
                    return approvalKey(env, trip.id, "refund");
                  } catch {
                    return null;
                  }
                })(),
                ...(await tripRefunds(db, trip.id)),
              }),
            }
          : {}),
        paymentMethods: await tenderPolicy(db, trip.org_unit_id),
        fiscal: {
          ...(device.app === "field-android"
            ? {
                required: false,
                ranges: [],
                authority: await authorityContext(
                  db,
                  actor,
                  trip.org_unit_id,
                  env,
                ),
              }
            : await fiscalBundle(db, actor, trip, device.id, env, {
                creditMemo: ctx.params.refunds === true,
              })),
          customerChannels: Object.fromEntries(
            customerChannels.map((/** @type {any} */ c) => [
              c.id,
              device.app === "field-android" ? "*" : c.channel,
            ]),
          ),
          taxVersion: 1,
          taxQuotes,
          schemeHolds: schemes.holds,
          creditSnapshots,
          sapCreditRequests:
            device.app === "field-android"
              ? []
              : await creditRequestsForTrip(db, actor, trip),
        },
        ...(ctx.params.schemeEngine === 1
          ? { schemes: { engineVersion: 1, outlets: schemeContexts } }
          : {}),
        ...(ctx.params.pickupDecisions === true
          ? { pickupDecisions: await pickupDecisions(db, trip.id) }
          : {}),
        ...(routeOps ? { operationsVersion: 1 } : {}),
        // VAN-081: the close screen checks the end odometer against the start, even for a trip started elsewhere.
        // Opt-in (params.vanDay): the frozen v1 schema of beta.26/27 refuses unknown policy keys.
        ...(ctx.params.vanDay === true
          ? {
              tripFacts: {
                startOdometerKm:
                  trip.start_odometer_km == null
                    ? null
                    : Number(trip.start_odometer_km),
              },
            }
          : {}),
      },
      ...(routeOps ? { vanOps: routeOps } : {}),
      trip: {
        tripId: trip.id,
        tripNumber: trip.trip_number,
        status: trip.status,
        serviceDate,
        vehicle: {
          vehicleId: vehicle.id,
          vehicleCode: vehicle.vehicle_code,
          plateNumber: vehicle.plate_number,
          name: vehicle.name,
        },
        route: route
          ? { routeId: route.id, code: route.code, name: route.name }
          : null,
        driverName: trip.driver_name,
        helperName: trip.helper_name,
        truckLocationId: trip.truck_location_id,
        routeSessionId: trip.route_session_id,
        startedAt: trip.started_at ? new Date(trip.started_at).getTime() : null,
        ...(handheld
          ? {
              openingFloatCentavos: Number(trip.opening_float_centavos ?? 0),
              // NF-5: the trip's cash the office already holds, per sale, so a seller who signs in on another
              // phone mid-trip counts against the same expected cash as the office (`cashExpectation`).
              serverCash: await serverCash(db, trip.id),
              heldStock: await heldStock(db, trip, balances),
            }
          : {}),
      },
      load: load
        ? {
            loadId: load.id,
            status: load.status,
            // The count the office saw last and, when it sent that count back, why: the phone recounts.
            ...(handheld
              ? {
                  confirmRequestId: load.confirm_request_id ?? null,
                  rejectionNote:
                    load.status === "planned" && load.confirm_request_id
                      ? (load.approval_note ?? null)
                      : null,
                }
              : {}),
            lines: lines.map((l) => ({
              lineNumber: l.line_number,
              productId: l.product_id,
              productCode: l.product_code,
              productName: l.name,
              uomCode: l.uom_code,
              quantityScale: String(l.quantity_scale),
              lotNumber: l.lot_number,
              expectedBase: String(l.expected_base),
              actualBase: l.actual_base === null ? null : String(l.actual_base),
              discrepancyReason: l.discrepancy_reason,
            })),
          }
        : null,
      truckStock: balances.map((b) => ({
        productId: b.product_id,
        availableBase: String(b.available_base ?? 0),
        damagedBase: String(b.damaged_base ?? 0),
      })),
      products,
      customers,
      availability,
      priceLines,
      damageRecords: damages.map((d) => ({
        damageId: d.id,
        clientRequestId: d.client_request_id,
        productId: d.product_id,
        uomCode: d.uom_code,
        quantityScale: String(d.quantity_scale),
        quantityBase: String(d.quantity_base),
        reason: d.reason,
        status: d.status,
        recordedAt: new Date(d.recorded_at).getTime(),
        decisionNote: d.decision_note,
      })),
      callFlowCalls: complete(
        await db`select client_call_id as "clientCallId",outlet_id as "outletId",state
        from call_executions where trip_id=${trip.id} and profile_id=${actor.profileId} and device_id=${device.id} order by started_at,id limit 501`,
        500,
      ),
      deliveryDrops: await deliveryBundle(db, actor, trip),
      promotions: schemes.promotions,
      ...(ctx.params.vanDay === true
        ? { vanDay: await vanDayBundle(db, actor, device, trip, serviceDate) }
        : {}),
    };
  });
}
