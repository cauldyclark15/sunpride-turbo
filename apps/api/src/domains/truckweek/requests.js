import { tx } from "@sunpride/db/client";
import { requireCapability, roleHas } from "../../core/capabilities.js";
import { nextDocNumber } from "../../core/docnum.js";
import { invalid, conflict, forbidden } from "../../core/errors.js";
import { canonicalJson, isPlainObject } from "../../core/util.js";
import { currentActor } from "../van/access.js";
import { required, uuid } from "../org/model.js";
import { requestAccess, requestUnits, requestWire } from "./phone-requests.js";

export const REMAINING_KINDS = [
  "unsold",
  "damaged",
  "expired",
  "customerReturns",
];
/** Count categories are actual physical quantities, not the reason for a variance.
 * Older clients retain an unclassified remainder; never guess its condition.
 * @param {any} value @param {number} total */
export function remainingStock(value, total) {
  if (value == null) return null;
  if (
    !isPlainObject(value) ||
    Object.keys(value).some((k) => !REMAINING_KINDS.includes(k))
  )
    throw invalid("Enter the four leftover quantities.");
  const out = /** @type {Record<string, number>} */ (
    Object.fromEntries(REMAINING_KINDS.map((k) => [k, value[k]]))
  );
  if (
    Object.values(out).some(
      (n) => !Number.isSafeInteger(n) || n < 0 || n > 100000000,
    ) ||
    Object.values(out).reduce((a, n) => a + n, 0) !== total
  )
    throw invalid("Leftover quantities must match the count.");
  return out;
}
/** @param {any} c @param {string} action @param {string} id @param {any} details */
export async function requestAudit(c, action, id, details) {
  await c.db`insert into audit_logs(subject,action,entity_type,entity_id,details) values(${c.actor.subject},${"stock_request." + action},'truck_week',${id},${JSON.stringify(details)})`;
}
/** Latest earlier count for this same salesman AND van. Snapshot once, then retain it.
 * @param {any} c @param {any} week @param {any} facts @param {string} start */
export async function leftoverFacts(c, week, facts, start) {
  if (
    week.leftover_facts &&
    ["submitted", "approved"].includes(week.request_status)
  )
    return week.leftover_facts;
  const [prior] =
    await c.db`select id,week_start,counted_at,leftover_facts from truck_weeks where salesperson_profile_id=${week.salesperson_profile_id}
    and week_start<${start}::date and counted_at is not null and request_facts->>'vehicleId'=${facts.vehicleId}
    order by week_start desc limit 1 for share`;
  if (!prior) return { sourceWeekId: null, countedAt: null, lines: [] };
  const lines =
    await c.db`select l.product_id as "productId", p.code,p.name,p.uom, l.counted_base::int as "totalBase",l.requested_base::int as "targetBase",l.remaining_stock as quantities,
    (select f from jsonb_array_elements(w.request_facts->'products') f where f->>'productId'=l.product_id::text limit 1) as frozen
    from truck_week_lines l join products p on p.id=l.product_id join truck_weeks w on w.id=l.week_id
    where l.week_id=${prior.id} and l.counted_base is not null order by p.code`;
  return {
    sourceWeekId: prior.id,
    countedAt: +new Date(prior.counted_at),
    lines: lines.map((/** @type {any} */ l) => {
      const opening =
        prior.leftover_facts?.lines?.find(
          (/** @type {any} */ p) => p.productId === l.productId,
        )?.quantities?.unsold ?? 0;
      const target = Number(l.targetBase) + opening;
      return {
        productId: l.productId,
        code: l.frozen?.code ?? l.code,
        name: l.frozen?.name ?? l.name,
        uom: l.frozen?.uomCode ?? l.uom,
        quantityScale: l.frozen?.quantityScale ?? "1",
        totalBase: l.totalBase,
        targetBase: target,
        suggestedBase: suggestedAdditional(target, l),
        quantities: l.quantities,
      };
    }),
  };
}
/** Only undamaged unsold stock offsets the next load. Returns stay separate for checking.
 * @param {number} target @param {any} leftover */
export function suggestedAdditional(target, leftover) {
  return Math.max(0, target - (leftover?.quantities?.unsold ?? 0));
}

/** Shared by early request approval and the existing loading approval command.
 * The caller holds the week lock and its transaction; never issue a second request number.
 * @param {any} c @param {any} w @param {any} [quantities] */
export async function approveRequest(c, w, quantities = null) {
  await requireCapability(c, "stock.request.approve", w.org_unit_id);
  await requestAccess(c, w);
  if (w.request_status === "approved") return w.stock_transfer_number;
  if (w.status !== "open" || !["draft", "submitted"].includes(w.request_status))
    throw invalid("Submit an open request before approval.");
  if (w.request_status === "submitted" && !w.request_submission?.profileId)
    throw invalid("Return and resubmit this request before approval.");
  if (
    w.created_by === c.actor.profileId ||
    w.salesperson_profile_id === c.actor.profileId ||
    w.request_submission?.profileId === c.actor.profileId
  )
    throw forbidden("Another person must approve this request.");
  const db = c.db;
  const stored =
    await db`select product_id,requested_base from truck_week_lines where week_id=${w.id}`;
  const approved =
    quantities ??
    stored.map((/** @type {any} */ l) => ({
      productId: l.product_id,
      approvedBase: Number(l.requested_base),
    }));
  if (
    !Array.isArray(approved) ||
    approved.length !== stored.length ||
    new Set(approved.map((l) => l.productId)).size !== stored.length
  )
    throw invalid("Approve every product once");
  for (const l of approved) {
    if (
      !stored.some((/** @type {any} */ r) => r.product_id === l.productId) ||
      !Number.isSafeInteger(l.approvedBase) ||
      l.approvedBase < 0 ||
      l.approvedBase > 100000000
    )
      throw invalid("Enter each approved quantity from 0");
    await db`update truck_week_lines set approved_base=${l.approvedBase} where week_id=${w.id} and product_id=${l.productId}`;
  }
  await db`select pg_advisory_xact_lock(hashtextextended('stock-request-series:sunpride',0))`;
  const [setting] =
    await db`select series_scope from stock_request_settings where organization_id='sunpride'`;
  const [depot] =
    await db`select code from inventory_locations where id=${w.request_facts.depotId}`;
  const code = String(depot.code).toUpperCase();
  const loc =
    setting?.series_scope === "company"
      ? "COMPANY"
      : /^[A-Z0-9][A-Z0-9-]{0,19}$/.test(code)
        ? code
        : "D" +
          w.request_facts.depotId
            .replaceAll("-", "")
            .slice(0, 19)
            .toUpperCase();
  const number =
    w.stock_transfer_number ??
    (await nextDocNumber(db, w.request_facts.organizationId ?? "sunpride", {
      type: "STR",
      locationCode: loc,
      at: c.now,
    }));
  const approval = {
    profileId: c.actor.profileId,
    name: c.actor.name,
    at: c.now,
  };
  await db`update truck_weeks set request_status='approved',stock_transfer_number=${number},request_approval=${approval},request_revision=request_revision+1,updated_at=now() where id=${w.id}`;
  await requestAudit(c, "approve", w.id, {
    approved,
    before: { status: w.request_status },
    after: {
      request_status: "approved",
      stock_transfer_number: number,
      request_approval: approval,
    },
  });
  return number;
}

/** Reuse the stock-week transaction, scope checks and change stream.
 * @param {any} router @param {any} platform @param {{visibleWeek:Function,weekDetail:Function,weekStart:Function}} deps */
export function installRequests(
  router,
  platform,
  { visibleWeek, weekDetail, weekStart },
) {
  router.get(
    "/api/v1/stock-requests/settings",
    async (/** @type {any} */ ctx) =>
      tx(ctx.db, async (db) => {
        const actor = await currentActor(db, ctx.actor);
        await requireCapability({ db, actor }, "admin.manage");
        const [settings] =
          await db`select series_scope from stock_request_settings where organization_id='sunpride'`;
        return { seriesScope: settings?.series_scope ?? "depot" };
      }),
  );
  router.get(
    "/api/v1/stock-requests/leftover",
    async (/** @type {any} */ ctx) =>
      tx(ctx.db, async (db) => {
        const actor = await currentActor(db, ctx.actor),
          c = { ...ctx, db, actor };
        await requireCapability(c, "van.manage");
        const sellerId = uuid(ctx.url.searchParams.get("salespersonProfileId")),
          vehicleId = uuid(ctx.url.searchParams.get("vehicleId")),
          start = weekStart(ctx.url.searchParams.get("weekStart"));
        const [seller] =
          await db`select org_unit_id from profiles where id=${sellerId}`;
        const [vehicle] =
          await db`select org_unit_id from vehicles where id=${vehicleId}`;
        if (!seller || !vehicle) throw invalid("Choose salesman and van.");
        await requireCapability(c, "van.manage", seller.org_unit_id);
        await requireCapability(c, "van.manage", vehicle.org_unit_id);
        return leftoverFacts(
          c,
          { salesperson_profile_id: sellerId },
          { vehicleId },
          start,
        );
      }),
  );
  router.get("/api/v1/stock-requests", async (/** @type {any} */ ctx) =>
    tx(ctx.db, async (db) => {
      const actor = await currentActor(db, ctx.actor),
        c = { ...ctx, db, actor };
      if (actor.role !== "sales")
        await requireCapability(c, "stock.request.read");
      if (ctx.url.searchParams.has("id")) {
        const [w] =
          await db`select * from truck_weeks where id=${uuid(ctx.url.searchParams.get("id"))}`;
        if (actor.role === "sales_encoder" && w?.request_status !== "approved")
          throw forbidden("Only approved requests are available.");
        return requestWire(c, w);
      }
      if (actor.role === "sales") {
        const { requestList } = await import("./phone-requests.js");
        return { rows: await requestList(c, true) };
      }
      const scopeUnits = await requestUnits(c);
      const units = scopeUnits ? `{${scopeUnits.join(",")}}` : null;
      const before = ctx.url.searchParams.get("before")?.split("|");
      if (before && before.length !== 2)
        throw invalid("Reload the request list.");
      const beforeDate = before ? weekStart(before[0]) : null;
      const beforeId = before ? uuid(before[1]) : null;
      const limit = Number(ctx.url.searchParams.get("limit") ?? 50);
      if (!Number.isInteger(limit) || limit < 1 || limit > 50)
        throw invalid("Choose up to 50 requests per page.");
      const weeks = await db.unsafe(
        `select id,week_start::text as day from truck_weeks where request_facts is not null
      and ($1::uuid[] is null or (org_unit_id=any($1::uuid[]) and salesperson_profile_id in (select id from profiles where status='active' and deleted_at is null and org_unit_id=any($1::uuid[]))))
      and ($2::boolean=false or request_status='approved')
      and ($3::date is null or (week_start,id)<($3::date,$4::uuid))
      order by week_start desc,id desc limit $5::int`,
        [
          units,
          actor.role === "sales_encoder",
          beforeDate,
          beforeId,
          limit + 1,
        ],
      );
      const page = weeks.slice(0, limit);
      const rows = [];
      for (const w of page)
        rows.push(
          await weekDetail(
            db,
            await visibleWeek(c, w.id, "stock.request.read"),
          ),
        );
      const [totals] = await db.unsafe(
        `select count(*) filter(where request_status='submitted')::int as waiting,
      count(*) filter(where request_status='approved' and encoder_facts is null)::int as preparing from truck_weeks
      where request_facts is not null and ($1::uuid[] is null or (org_unit_id=any($1::uuid[]) and salesperson_profile_id in (select id from profiles where status='active' and deleted_at is null and org_unit_id=any($1::uuid[]))))
      and ($2::boolean=false or request_status='approved')`,
        [units, actor.role === "sales_encoder"],
      );
      const last = page.at(-1);
      const nextCursor = weeks.length > limit ? `${last.day}|${last.id}` : null;
      const [settings] =
        await db`select series_scope from stock_request_settings where organization_id='sunpride'`;
      return {
        rows,
        nextCursor,
        totals,
        seriesScope: settings?.series_scope ?? "depot",
        canConfigure: roleHas(actor.role, "admin.manage"),
        canApprove: roleHas(actor.role, "stock.request.approve"),
        canEncode: roleHas(actor.role, "stock.request.encode"),
        canManage: roleHas(actor.role, "van.manage"),
      };
    }),
  );

  for (const action of ["submit", "approve", "reject", "encode", "settings"]) {
    router.post(
      `/api/v1/stock-requests/${action}`,
      async (/** @type {any} */ ctx) => {
        const result = await tx(ctx.db, async (db) => {
          const actor = await currentActor(db, ctx.actor),
            c = { ...ctx, db, actor };
          const b = ctx.body;
          if (!isPlainObject(b)) throw invalid("Enter the request details.");
          const cap =
            action === "settings"
              ? "admin.manage"
              : action === "encode"
                ? "stock.request.encode"
                : ["approve", "reject"].includes(action)
                  ? "stock.request.approve"
                  : "van.manage";
          await requireCapability(c, cap);
          const key = required(
            ctx.req.headers.get("idempotency-key"),
            "Request key",
            128,
          );
          const command = `stock-request/${action}`,
            digest = new Bun.CryptoHasher("sha256")
              .update(canonicalJson(b))
              .digest("hex");
          await db`select pg_advisory_xact_lock(hashtextextended(${actor.profileId + ":" + command + ":" + key},0))`;
          const [receipt] =
            await db`select * from master_command_receipts where actor_profile_id=${actor.profileId} and command=${command} and request_key=${key}`;
          if (receipt) {
            if (receipt.payload_hash !== digest)
              throw conflict("Request key already used. Reload.");
            if (action !== "settings")
              await visibleWeek(c, receipt.result.id, cap);
            return receipt.result;
          }
          let value;
          if (action === "settings") {
            if (!["depot", "company"].includes(String(b.seriesScope)))
              throw invalid("Choose depot or company series.");
            // Same organization lock as approval: a scope change cannot interleave numbering.
            await db`select pg_advisory_xact_lock(hashtextextended('stock-request-series:sunpride',0))`;
            const [before] =
              await db`select series_scope from stock_request_settings where organization_id='sunpride'`;
            await db`insert into stock_request_settings(organization_id,series_scope) values('sunpride',${b.seriesScope}) on conflict(organization_id) do update set series_scope=excluded.series_scope,updated_at=now()`;
            await requestAudit(c, "settings", "sunpride", {
              before: before?.series_scope ?? "depot",
              after: b.seriesScope,
            });
            value = { id: "sunpride" };
          } else {
            const w = await visibleWeek(c, b.id, cap, true);
            if (!w.request_facts)
              throw invalid("Save the stock request first.");
            if (
              b.expectedRevision !== undefined
                ? w.request_revision !== b.expectedRevision
                : w.version !== b.baseUpdatedAt
            )
              throw conflict("Request changed. Reload and try again.");
            if (
              ["approve", "reject"].includes(action) &&
              [
                w.created_by,
                w.salesperson_profile_id,
                w.request_submission?.profileId,
              ].includes(actor.profileId)
            )
              throw forbidden("Another person must decide this request.");
            const before = {
              status: w.request_status,
              encoder: w.encoder_facts,
              sapOrderReference:
                w.encoder_facts?.sapOrderReference ??
                w.request_facts.sapOrderReference ??
                "",
            };
            if (action === "submit") {
              if (!["draft", "rejected"].includes(w.request_status))
                throw invalid("This request is already submitted.");
              await db`update truck_weeks set request_status='submitted',request_submission=${{ profileId: actor.profileId, name: actor.name, at: c.now }},request_rejection=null,updated_at=now() where id=${w.id}`;
            } else if (action === "approve") {
              if (w.request_status !== "submitted")
                throw invalid("Open a submitted request.");
              await approveRequest(c, w, b.lines ?? null);
            } else if (action === "reject") {
              if (w.request_status !== "submitted")
                throw invalid("Open a submitted request.");
              await db`update truck_weeks set request_status='rejected',request_rejection=${required(b.reason, "Reason", 300)},request_revision=request_revision+1,updated_at=now() where id=${w.id}`;
            } else {
              if (w.request_status !== "approved" || w.status === "reviewed")
                throw invalid("Open an approved, unclosed request.");
              if (
                typeof b.sapOrderReference !== "string" ||
                b.sapOrderReference.length > 100
              )
                throw invalid("Keep the optional number to 100 characters.");
              const reference = b.sapOrderReference.trim();
              const encoder = {
                profileId: actor.profileId,
                name: actor.name,
                at: c.now,
                sapOrderReference: reference,
              };
              await db`update truck_weeks set encoder_facts=${encoder},request_facts=${{ ...w.request_facts, sapOrderReference: reference }},updated_at=now() where id=${w.id}`;
            }
            const [after] =
              await db`select request_status,request_submission,stock_transfer_number,encoder_facts,request_rejection from truck_weeks where id=${w.id}`;
            if (action !== "approve")
              await requestAudit(c, action, w.id, { before, after });
            await platform.recordChange(db, {
              entity: "truckweek.bundle",
              entityId: w.id,
              scopeKey: `profile:${w.salesperson_profile_id}`,
              op: "upsert",
            });
            value = { id: w.id, number: after.stock_transfer_number };
          }
          await db`insert into master_command_receipts(actor_profile_id,command,request_key,payload_hash,result) values(${actor.profileId},${command},${key},${digest},${value})`;
          return value;
        });
        await ctx.publish("van");
        return result;
      },
    );
  }
}
