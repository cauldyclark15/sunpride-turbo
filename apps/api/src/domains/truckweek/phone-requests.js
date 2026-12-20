import { tx } from "@sunpride/db/client";
import { requireCapability, roleHas } from "../../core/capabilities.js";
import { ApiError, forbidden, invalid, conflict } from "../../core/errors.js";
import { nextDocNumber } from "../../core/docnum.js";
import { OpRejected } from "../../core/sync.js";
import { isPlainObject } from "../../core/util.js";
import { currentActor } from "../van/access.js";
import { productFor, frozenProduct } from "../van/facts.js";
import { subtree, scopeFilterForActor } from "../org/scope.js";
import { uuid } from "../org/model.js";
import { requestFacts } from "./reports.js";
import { leftoverFacts, requestAudit } from "./requests.js";
import { weekStart, weekDetail } from "./index.js";

/** CDM scope is the current territory subtree, unlike legacy company-wide office grants. @param {any} c */
export async function requestUnits(c) {
  if (["manager", "approver"].includes(c.actor.role))
    return subtree(c.db, c.actor.orgUnitId);
  return (await scopeFilterForActor(c.db, c.actor)).unitIds;
}
/** Apply before reads, replay returns and decisions. @param {any} c @param {any} w */
export async function requestAccess(c, w) {
  if (!w) throw forbidden("Request not found");
  if (c.actor.role === "sales") {
    await requireCapability(c, "van.operate", w.org_unit_id);
    if (w.salesperson_profile_id !== c.actor.profileId)
      throw forbidden("Not your request");
    return;
  }
  const units = await requestUnits(c);
  const [seller] =
    await c.db`select org_unit_id from profiles where id=${w.salesperson_profile_id} and status='active' and deleted_at is null`;
  if (
    !seller ||
    (units &&
      (!units.includes(w.org_unit_id) || !units.includes(seller.org_unit_id)))
  )
    throw forbidden("Request outside your territory");
}
/** Wire view of the SAME weekly request/loaded/count record. @param {any} c @param {any} w */
export async function requestWire(c, w) {
  await requestAccess(c, w);
  const d = await weekDetail(c.db, w);
  return {
    id: w.id,
    number: w.request_number ?? w.stock_transfer_number ?? "Stock request",
    salespersonProfileId: w.salesperson_profile_id,
    seller: d.seller,
    vehicleId: w.request_facts?.vehicleId,
    vehicle: w.request_facts?.vehicle,
    weekStart: d.weekStart,
    status: w.request_status,
    revision: w.request_revision,
    rejectionReason: w.request_rejection,
    pullout: w.request_facts?.pullout ?? [],
    notes: w.request_facts?.notes ?? "",
    submittedAt: w.request_submission?.at ?? null,
    canDecide:
      w.request_status === "submitted" &&
      roleHas(c.actor.role, "stock.request.approve") &&
      ![
        w.salesperson_profile_id,
        w.created_by,
        w.request_submission?.profileId,
      ].includes(c.actor.profileId),
    lines: d.lines.map((/** @type {any} */ l) => ({
      productId: l.productId,
      code: l.code,
      name: l.name,
      uom: l.uom,
      quantityScale: l.quantityScale,
      requestedBase: l.requestedBase,
      approvedBase: l.approvedBase ?? null,
      servedBase: l.servedBase,
      countedBase: l.countedBase,
    })),
  };
}
/** Bounded complete projection, including old decisions; no hidden prefix truncation. @param {any} c @param {boolean} [own] */
export async function requestList(c, own = false) {
  const units = await requestUnits(c),
    ids = units ? `{${units.join(",")}}` : null;
  const rows = await c.db.unsafe(
    `select w.* from truck_weeks w join profiles p on p.id=w.salesperson_profile_id where w.request_facts is not null
    and ($1::boolean=false or w.salesperson_profile_id=$2) and ($3::uuid[] is null or (w.org_unit_id=any($3::uuid[]) and p.org_unit_id=any($3::uuid[])))
    order by w.created_at desc,w.id limit 501`,
    [own || c.actor.role === "sales", c.actor.profileId, ids],
  );
  if (rows.length > 500)
    throw conflict("Too many requests. Contact the office.");
  return Promise.all(rows.map((/** @type {any} */ w) => requestWire(c, w)));
}
/** @param {any} c */
export async function requestChoices(c) {
  const ids = await subtree(c.db, c.actor.orgUnitId);
  const vehicles =
    await c.db`select id,vehicle_code as name from vehicles where status='active' and deleted_at is null and org_unit_id=any(${c.db.array(ids, "UUID")}::uuid[]) order by vehicle_code limit 501`;
  const products =
    await c.db`select p.id,p.code,p.name,coalesce(u.code,p.uom) as uom,coalesce(ip.quantity_scale,p.quantity_scale,1)::text as "quantityScale" from products p left join product_inventory_policies ip on ip.product_id=p.id and ip.active and ip.deleted_at is null left join units_of_measure u on u.id=coalesce(ip.base_uom_id,p.base_uom_id) where p.active and p.deleted_at is null and p.organization_id='sunpride' order by p.name,p.code limit 2001`;
  if (vehicles.length > 500 || products.length > 2000)
    throw conflict("Too many choices. Contact the office.");
  return { vehicles, products };
}
/** @param {any} db @param {any} actor @param {any} op */
export async function requestGuard(db, actor, op) {
  try {
    actor = await currentActor(db, actor);
    await requireCapability({ db, actor }, "van.operate");
    if (!isPlainObject(op.payload)) throw invalid("Enter a stock request");
    const [w] =
      await db`select * from truck_weeks where id=${uuid(op.payload.requestId)}`;
    if (w && w.salesperson_profile_id !== actor.profileId)
      throw forbidden("Not your request");
  } catch (e) {
    if (e instanceof ApiError)
      throw new OpRejected(
        e.status === 403 ? "out_of_scope" : "invalid_request",
      );
    throw e;
  }
}
/** @param {any} c */
export async function captureRequest(c) {
  try {
    c = { ...c, actor: await currentActor(c.db, c.actor) };
    await requireCapability(c, "van.operate");
    const p = c.payload,
      id = uuid(p.requestId),
      start = weekStart(p.weekStart);
    await c.db`select pg_advisory_xact_lock(hashtextextended(${"stock-request:" + id},0))`;
    const [w] = await c.db`select * from truck_weeks where id=${id} for update`;
    if (w) {
      await requestAccess(c, w);
      if (
        !["draft", "rejected", "revised"].includes(w.request_status) ||
        w.status !== "open"
      )
        throw conflict("Only drafts or rejected requests can change");
      if (p.expectedRevision !== w.request_revision)
        throw conflict("Request changed. Sync and try again.");
    } else if (p.expectedRevision !== 0)
      throw conflict("Request changed. Sync and try again.");
    if (
      !Array.isArray(p.lines) ||
      p.lines.length > 300 ||
      typeof p.submit !== "boolean"
    )
      throw invalid("Enter up to 300 products");
    const seen = new Set();
    const lines = p.lines.map((/** @type {any} */ l) => {
      const productId = uuid(l?.productId),
        q = l.requestedBase;
      if (
        seen.has(productId) ||
        !Number.isSafeInteger(q) ||
        q < 0 ||
        q > 100000000
      )
        throw invalid("Enter each quantity once, from 0");
      seen.add(productId);
      return { productId, requestedBase: q, servedBase: 0 };
    });
    // Pull-out requests are declarations, not counts or carried sellable stock.
    // Keep them separate from leftover_facts and all inventory postings.
    const pullout = [];
    if (p.pullout !== undefined && !Array.isArray(p.pullout))
      throw invalid("Enter remaining stock quantities");
    if ((p.pullout?.length ?? 0) > 300)
      throw invalid("Enter up to 300 remaining products");
    const pulled = new Set();
    for (const l of p.pullout ?? []) {
      const productId = uuid(l?.productId),
        quantityBase = l.quantityBase;
      if (
        pulled.has(productId) ||
        !Number.isSafeInteger(quantityBase) ||
        quantityBase < 0 ||
        quantityBase > 100000000
      )
        throw invalid("Enter each remaining quantity once, from 0");
      pulled.add(productId);
      const product = await productFor(c.db, productId);
      if (product.organization_id !== "sunpride")
        throw invalid("Use products in the vehicle's organization.");
      if (quantityBase > 0)
        pullout.push({ ...frozenProduct(product), quantityBase });
    }
    if (
      !lines.some((/** @type {any} */ l) => l.requestedBase > 0) &&
      !pullout.length
    )
      throw invalid("Enter at least one quantity");
    if (
      p.notes != null &&
      (typeof p.notes !== "string" || p.notes.length > 500)
    )
      throw invalid("Keep notes to 500 characters");
    const seller = { id: c.actor.profileId, name: c.actor.name };
    const facts = {
      ...(await requestFacts(
        c,
        { ...p, tripIds: [] },
        start,
        seller,
        lines,
        "van.operate",
      )),
      pullout,
      notes: p.notes?.trim() ?? "",
    };
    const carried = await leftoverFacts(
      c,
      w ?? { salesperson_profile_id: c.actor.profileId },
      facts,
      start,
    );
    const status = w && w.request_status !== "draft" ? "revised" : "draft";
    if (!w) {
      const number = await nextDocNumber(c.db, facts.organizationId, {
        type: "SRQ",
        locationCode: "SUNPRIDE",
        at: c.now,
      });
      await c.db`insert into truck_weeks(id,salesperson_profile_id,org_unit_id,week_start,created_by,updated_by,request_origin,request_number,request_status,request_facts,leftover_facts) values(${id},${c.actor.profileId},${c.actor.orgUnitId},${start},${c.actor.profileId},${c.actor.profileId},'phone',${number},${status},${facts},${carried})`;
    } else {
      await c.db`update truck_weeks set week_start=${start},request_status=${status},request_facts=${facts},leftover_facts=${carried},request_revision=request_revision+1,updated_by=${c.actor.profileId},updated_at=now() where id=${id}`;
      await c.db`delete from truck_week_lines where week_id=${id}`;
    }
    for (const l of lines)
      await c.db`insert into truck_week_lines(week_id,product_id,requested_base,served_base) values(${id},${l.productId},${l.requestedBase},0)`;
    await requestAudit(c, status, id, {
      previousRevision: w?.request_revision ?? 0,
      lines,
      pullout,
      notes: facts.notes,
    });
    if (p.submit) {
      await c.db`update truck_weeks set request_status='submitted',request_submission=${{ profileId: c.actor.profileId, name: c.actor.name, at: c.now }},request_rejection=null,request_approval=null,updated_at=now() where id=${id}`;
      await requestAudit(c, "submitted", id, {
        resubmitted: status === "revised",
      });
    }
    await c.change("truckweek.bundle", id, `profile:${c.actor.profileId}`);
    c.publish("van");
    return { entityId: id };
  } catch (e) {
    if (e instanceof ApiError)
      throw new OpRejected(
        e.status === 403
          ? "out_of_scope"
          : e.status === 409
            ? "invalid_transition"
            : "invalid_request",
      );
    throw e;
  }
}
/** Translate both web decision surfaces to the existing owning command. @param {any} router @param {any} platform */
export function installPhoneRequests(router, platform) {
  platform.registerOp("truckweek.request", captureRequest, requestGuard);
  router.get("/api/v1/stock-requests/review", async (/** @type {any} */ c) =>
    tx(c.db, async (db) => {
      const actor = await currentActor(db, c.actor);
      await requireCapability({ db, actor }, "stock.request.approve");
      return {
        rows: (await requestList({ ...c, db, actor })).filter(
          (r) => r.status === "submitted",
        ),
      };
    }),
  );
  router.post("/api/v1/stock-requests/decide", async (/** @type {any} */ c) => {
    const b = c.body;
    if (!isPlainObject(b) || !["approve", "reject"].includes(String(b.verdict)))
      throw invalid("Choose Approve or Reject");
    await tx(c.db, async (db) => {
      const actor = await currentActor(db, c.actor),
        cc = { ...c, db, actor };
      await requireCapability(cc, "stock.request.approve");
      const [w] =
        await db`select *,to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as version from truck_weeks where id=${uuid(b.id)}`;
      await requestAccess(cc, w);
      if (
        [
          w.salesperson_profile_id,
          w.created_by,
          w.request_submission?.profileId,
        ].includes(actor.profileId)
      )
        throw forbidden("Another person must decide this request.");
      return w;
    });
    const route = router.match("POST", `/api/v1/stock-requests/${b.verdict}`);
    if (!route || "methodNotAllowed" in route)
      throw invalid("Decision unavailable");
    return route.route.handler({
      ...c,
      body: b,
      req: new Request(c.req, {
        headers: new Headers({
          ...Object.fromEntries(c.req.headers),
          "idempotency-key":
            c.req.headers.get("idempotency-key") ?? b.idempotencyKey ?? "",
        }),
      }),
    });
  });
}
