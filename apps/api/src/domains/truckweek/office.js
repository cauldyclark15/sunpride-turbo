// SP-0383: office steps reuse the stock week, its source documents and immutable audit.
import { tx } from "@sunpride/db/client";
import { roleHas } from "../../core/capabilities.js";
import { invalid, conflict, forbidden } from "../../core/errors.js";
import { currentActor } from "../van/access.js";
import { writeAudit } from "../org/audit.js";
import { requestUnits } from "./phone-requests.js";
import { visibleWeek, manilaDay } from "./index.js";
import { auditBasis, basisHash, captureCheck, lockWeek } from "./audit.js";

/** @param {any} c @param {any} p */
export async function officeCheck(c, p) {
  return captureCheck(c, p, true);
}
/** Receipt is distinct from a phone cash count. Differences are recorded, never hidden or refused.
 * @param {any} c @param {any} p */
export async function receiveWeekCash(c, p) {
  const w = await visibleWeek(c, p.weekId, "van.cash.approve", true);
  if (w.salesperson_profile_id === c.actor.profileId)
    throw forbidden("Another person must receive your cash.");
  if (w.status === "reviewed") throw conflict("This week is closed.");
  const basis = await auditBasis(c.db, w);
  if (p.basisHash !== basisHash(basis))
    throw conflict("Cash changed. Refresh before receiving.");
  if (typeof p.amountMinor !== "string" || !/^\d{1,15}$/.test(p.amountMinor))
    throw invalid("Enter the cash received.");
  const note = typeof p.note === "string" ? p.note.trim() : "";
  if (note.length > 500) throw invalid("Shorten the note.");
  const [receipt] =
    await c.db`insert into truck_week_cash_receipts(week_id,received_by,expected_minor,received_minor,note) values(${w.id},${c.actor.profileId},${basis.cashMinor},${p.amountMinor},${note}) returning id`;
  await writeAudit(c.db, {
    actor: c.actor,
    action: "truckweek.cash.received",
    entityType: "truck_weeks",
    entityId: w.id,
    details: {
      receiptId: receipt.id,
      expectedMinor: basis.cashMinor,
      receivedMinor: p.amountMinor,
    },
  });
  await c.change(
    "truckweek.bundle",
    w.id,
    `profile:${w.salesperson_profile_id}`,
  );
  return { id: w.id, receiptId: receipt.id };
}
/** An authenticated office sign-off is not a fabricated drawn signature. @param {any} c @param {any} p */
export async function closeOfficeWeek(c, p) {
  return lockWeek(c, p, true);
}

/** Visit order and money come from accepted call, sale, collection and return documents.
 * No planned/unplanned distinction is imposed on the office list.
 * @param {any} c @param {any} w */
export async function officeDay(c, w) {
  const day = c.url.searchParams.get("day") ?? manilaDay(c.now);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day
  )
    throw invalid("Choose a day.");
  const rows =
    await c.db`select c.id,c.outlet_id,c.started_at,c.ended_at,c.state,c.zero_sale_reason,o.name as store,
    coalesce((select sum(s.total_centavos) from van_sales s where s.trip_id=c.trip_id and (s.captured_request->>'clientCallId'=c.client_call_id::text or (s.captured_request->>'clientCallId' is null and exists(select 1 from call_step_events e where e.call_id=c.id and e.entity_id=s.id::text and e.adapter='order_build'))) and not exists(select 1 from van_sale_voids v where v.sale_id=s.id)),0)::text as sales,
    coalesce((select sum(p.amount_centavos) from van_payments p where p.trip_id=c.trip_id and p.kind='collection' and (p.facts->>'clientCallId'=c.client_call_id::text or (p.facts->>'clientCallId' is null and exists(select 1 from call_step_events e where e.call_id=c.id and e.entity_id=p.id::text and e.adapter='payment')))),0)::text as collections,
    coalesce((select sum(l.quantity_base) from van_return_lines l join van_returns r on r.id=l.return_id where r.trip_id=c.trip_id and (r.captured_request->>'clientCallId'=c.client_call_id::text or (r.captured_request->>'clientCallId' is null and exists(select 1 from call_step_events e where e.call_id=c.id and e.entity_id=r.id::text and e.adapter='return_pickup')))),0)::text as returned,
    coalesce((select jsonb_agg(e.facts->>'note' order by e.device_time,e.id) from call_step_events e where e.call_id=c.id and nullif(e.facts->>'note','') is not null),'[]'::jsonb) as notes
    from call_executions c join outlets o on o.id=c.outlet_id join truck_week_trips x on x.trip_id=c.trip_id
    where x.week_id=${w.id} and c.service_date=${day}::date order by c.started_at,c.created_at,c.id`;
  const visits = rows.map((/** @type {any} */ r, /** @type {number} */ i) => ({
    id: r.id,
    order: i + 1,
    store: r.store,
    startedAt: +new Date(r.started_at),
    endedAt: r.ended_at ? +new Date(r.ended_at) : null,
    status: r.state,
    salesMinor: r.sales,
    collectionsMinor: r.collections,
    returnedBase: r.returned,
    noSaleReason: r.zero_sale_reason?.label ?? r.zero_sale_reason?.code ?? null,
    notes: r.notes,
  }));
  const sum = (/** @type {string} */ k) =>
    String(
      visits.reduce(
        (/** @type {bigint} */ n, /** @type {any} */ v) => n + BigInt(v[k]),
        0n,
      ),
    );
  return {
    day,
    visits,
    totals: {
      visits: visits.length,
      salesMinor: sum("salesMinor"),
      collectionsMinor: sum("collectionsMinor"),
      returnedBase: sum("returnedBase"),
    },
  };
}
/** @param {any} router */
export function installOffice(router) {
  router.get("/api/v1/truck-weeks/day", async (/** @type {any} */ ctx) =>
    tx(ctx.db, async (db) => {
      const c = { ...ctx, db, actor: await currentActor(db, ctx.actor) };
      return officeDay(
        c,
        await visibleWeek(
          c,
          ctx.url.searchParams.get("id"),
          "van.read",
          false,
          true,
        ),
      );
    }),
  );
  router.get("/api/v1/stock-requests/summary", async (/** @type {any} */ ctx) =>
    tx(ctx.db, async (db) => {
      const actor = await currentActor(db, ctx.actor);
      if (!roleHas(actor.role, "stock.request.read"))
        throw forbidden("Stock requests are not available.");
      // Same scoped visibility as the request queue, including the encoder's approved-only view.
      const units = await requestUnits({ db, actor });
      const [r] =
        await db`select count(*)::int as waiting from truck_weeks w where request_facts is not null
      and (${units === null} or (org_unit_id=any(${db.array(units ?? [], "UUID")}::uuid[]) and salesperson_profile_id in (select id from profiles where org_unit_id=any(${db.array(units ?? [], "UUID")}::uuid[]))))
      and request_status=${actor.role === "sales_encoder" ? "approved" : "submitted"}
      and (${actor.role !== "sales_encoder"} or encoder_facts is null)`;
      return r;
    }),
  );
}
