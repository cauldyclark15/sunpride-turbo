// SP-0376. Signed audit supplements the existing stock/movement and SAP authorities.
// It never posts stock or acknowledges SAP on the strength of a signature.
import { tx } from "@sunpride/db/client";
import { requireCapability, roleHas } from "../../core/capabilities.js";
import { ApiError, forbidden, invalid, conflict } from "../../core/errors.js";
import { OpRejected } from "../../core/sync.js";
import { canonicalJson, sha256Hex, isPlainObject } from "../../core/util.js";
import { currentActor } from "../van/access.js";
import { writeAudit } from "../org/audit.js";
import { uuid, required } from "../org/model.js";
import { scopeFilterForActor } from "../org/scope.js";
import { printAudit } from "./audit-print.js";
import { visibleWeek, weekDetail, mondayOf, manilaDay } from "./index.js";

/** Bounded normalized pen strokes only, never caller-supplied SVG/HTML. @param {any} raw */
export function signature(raw) {
  if (
    !isPlainObject(raw) ||
    !Array.isArray(raw.strokes) ||
    raw.strokes.length < 1 ||
    raw.strokes.length > 30
  )
    throw invalid("Sign in the box.");
  let points = 0;
  let ink = false;
  for (const stroke of raw.strokes) {
    if (!Array.isArray(stroke) || stroke.length < 2 || stroke.length > 1000)
      throw invalid("Sign in the box.");
    points += stroke.length;
    for (const p of stroke) {
      if (
        !Array.isArray(p) ||
        p.length !== 2 ||
        p.some((n) => !Number.isInteger(n) || n < 0 || n > 10000)
      )
        throw invalid("Sign in the box.");
      if (p[0] !== stroke[0][0] || p[1] !== stroke[0][1]) ink = true;
    }
  }
  if (points > 2000 || !ink) throw invalid("Sign in the box.");
  return { strokes: raw.strokes };
}
/** @param {any} n */
function quantity(n) {
  if (!Number.isSafeInteger(n) || n < 0 || n > 100000000)
    throw invalid("Enter a whole quantity from zero.");
  return n;
}
/** Source fingerprint excludes viewing clock and status; late sales/count/reloads invalidate the check. @param {any} d */
export const basisHash = (d) => sha256Hex(canonicalJson(d));

/** Full product union; unload is read from the existing postMovement explanation, not keyed twice.
 * @param {any} db @param {any} w */
export async function auditBasis(db, w) {
  // Van writers take the trip row lock before changing stock, sales or payments.
  await db`select t.id from truck_week_trips x join van_trips t on t.id=x.trip_id where x.week_id=${w.id} order by t.id for share of t`;
  const d = await weekDetail(db, w);
  const events =
    await db`select e.product_id,e.kind,sum(e.delta_base)::text as quantity from van_stock_events e join truck_week_trips x on x.trip_id=e.trip_id where x.week_id=${w.id} and e.kind in ('load','reload','reload_recount','unload') group by e.product_id,e.kind order by e.product_id,e.kind`;
  const [phone] =
    await db`select c.id from van_stock_counts c join van_trips t on t.id=c.trip_id join truck_week_trips x on x.trip_id=t.id where x.week_id=${w.id} order by t.service_date desc,c.created_at desc,c.id desc limit 1`;
  const phoneCounts = phone
    ? await db`select product_id,sum(counted_base)::text as quantity from van_stock_count_lines where count_id=${phone.id} group by product_id`
    : [];
  const ids = new Set([
    ...d.lines.map((/** @type {any} */ l) => l.productId),
    ...events.map((/** @type {any} */ e) => e.product_id),
  ]);
  if (ids.size > 300)
    throw conflict("Too many products. Ask the office to split the week.");
  const lines = [];
  for (const id of [...ids].sort()) {
    const line = d.lines.find((/** @type {any} */ l) => l.productId === id);
    const [p] = line
      ? []
      : await db`select code,name,uom from products where id=${id}`;
    const rows = events.filter((/** @type {any} */ e) => e.product_id === id);
    const sum = (/** @type {string[]} */ kinds) =>
      rows
        .filter((/** @type {any} */ e) => kinds.includes(e.kind))
        .reduce(
          (/** @type {number} */ n, /** @type {any} */ e) =>
            n + Number(e.quantity),
          0,
        );
    const loadedBase = rows.some((/** @type {any} */ e) => e.kind === "load")
      ? sum(["load", "reload", "reload_recount"])
      : (line?.servedBase ?? 0) + sum(["reload", "reload_recount"]);
    lines.push({
      productId: id,
      code: line?.code ?? p.code,
      name: line?.name ?? p.name,
      uom: line?.uom ?? p.uom,
      quantityScale: line?.quantityScale ?? "1",
      loadedBase,
      soldBase: line?.soldBase ?? 0,
      returnedBase: -sum(["unload"]),
      salesmanBase:
        line?.countedBase ??
        (phoneCounts.find((/** @type {any} */ p) => p.product_id === id)
          ? Number(
              phoneCounts.find((/** @type {any} */ p) => p.product_id === id)
                .quantity,
            )
          : null),
    });
  }
  const trips =
    await db`select t.id,t.status from truck_week_trips x join van_trips t on t.id=x.trip_id where x.week_id=${w.id} order by t.id`;
  const [cash] =
    await db`select coalesce(sum(case when p.kind in ('refund','void_refund') then -p.amount_centavos else p.amount_centavos end),0)::text as amount from van_payments p join truck_week_trips x on x.trip_id=p.trip_id where x.week_id=${w.id} and p.method='cash'`;
  return {
    weekId: w.id,
    seller: d.seller,
    salespersonProfileId: w.salesperson_profile_id,
    weekStart: d.weekStart,
    salesmanSignature: w.salesman_signature,
    lines,
    trips,
    cashMinor: cash.amount,
  };
}

/** @param {any} c @param {any} p */
export async function captureCheck(c, p, office = false) {
  const w = await visibleWeek(c, p.weekId, "van.check", true);
  if (w.salesperson_profile_id === c.actor.profileId)
    throw forbidden("Another person must check your stock.");
  if (
    w.status === "reviewed" ||
    (await c.db`select 1 from truck_week_locks where week_id=${w.id}`).length
  )
    throw conflict("This week is locked.");
  const basis = await auditBasis(c.db, w);
  if (p.basisHash !== basisHash(basis))
    throw conflict("Stock changed. Refresh before counting.");
  if (!Array.isArray(p.lines) || p.lines.length !== basis.lines.length)
    throw invalid("Count every product.");
  const seen = new Set();
  const lines = p.lines.map((/** @type {any} */ l) => {
    if (!isPlainObject(l)) throw invalid("Count every product once.");
    const source = basis.lines.find((b) => b.productId === l.productId);
    if (!source || seen.has(l.productId))
      throw invalid("Count every product once.");
    seen.add(l.productId);
    const splits = {
      unsoldBase: quantity(l.unsoldBase),
      damagedBase: quantity(l.damagedBase),
      expiredBase: quantity(l.expiredBase),
      customerReturnsBase: quantity(l.customerReturnsBase),
      empties: quantity(l.empties),
      remainingBase: quantity(l.remainingBase),
    };
    const unclassifiedBase =
      office && l.countedBase != null ? quantity(l.countedBase) : 0;
    const returned =
      unclassifiedBase +
      splits.unsoldBase +
      splits.damagedBase +
      splits.expiredBase;
    const varianceBase =
      source.loadedBase - source.soldBase - returned - splits.remainingBase;
    const reason = typeof l.reason === "string" ? l.reason.trim() : "";
    if (
      reason.length > 300 ||
      (!office &&
        (varianceBase !== 0 ||
          returned !== source.returnedBase ||
          splits.remainingBase !== 0 ||
          source.salesmanBase !== returned + splits.remainingBase) &&
        !reason)
    )
      throw invalid("Give a reason for the difference or stock left.");
    return {
      ...source,
      ...splits,
      ...(office ? { unclassifiedBase } : {}),
      postedReturnedBase: source.returnedBase,
      returnedBase: returned,
      checkerBase: returned + splits.remainingBase,
      varianceBase,
      reason,
    };
  });
  const sign = office
    ? { confirmedBy: c.actor.profileId, name: c.actor.name, at: c.now }
    : signature(p.signature);
  const facts = {
    ...basis,
    lines,
    checker: c.actor.name,
    checkerId: c.actor.profileId,
    checkedAt: c.now,
  };
  const [row] =
    await c.db`insert into truck_week_checks(week_id,checker_id,signature,basis_hash,facts) values(${w.id},${c.actor.profileId},${sign},${basisHash(basis)},${facts}) returning id`;
  await writeAudit(c.db, {
    actor: c.actor,
    action: "truckweek.checked",
    entityType: "truck_weeks",
    entityId: w.id,
    details: { checkId: row.id, basisHash: basisHash(basis) },
  });
  return { id: w.id, checkId: row.id };
}

/** Lock the report, never the SAP transport. Remittances are existing confirmed, uniquely linked records.
 * @param {any} c @param {any} p */
export async function lockWeek(c, p, office = false) {
  const w = await visibleWeek(c, p.weekId, "van.week.lock", true);
  if ((await c.db`select 1 from truck_week_locks where week_id=${w.id}`).length)
    throw conflict("This week is locked.");
  const [check] =
    await c.db`select * from truck_week_checks where week_id=${w.id} order by created_at desc,id desc limit 1`;
  if (!check || check.id !== p.checkId)
    throw conflict("Open the latest checker count.");
  if (
    (!office && check.checker_id === c.actor.profileId) ||
    w.salesperson_profile_id === c.actor.profileId
  )
    throw forbidden("Another person must approve the count.");
  const basis = await auditBasis(c.db, w);
  if (basisHash(basis) !== check.basis_hash)
    throw conflict("Stock changed. Ask for a fresh checker count.");
  if (!office && !w.salesman_signature)
    throw invalid("Ask the salesman to sign the count.");
  if (
    !basis.trips.length ||
    basis.trips.some((/** @type {any} */ t) => t.status !== "closed")
  )
    throw invalid("Finish the linked trips first.");
  const ids = office ? [] : p.remittanceIds;
  const [cashReceipt] =
    await c.db`select r.received_by,p.name as "receivedBy",r.expected_minor::text as "expectedMinor",r.received_minor::text as "receivedMinor",r.note,r.created_at from truck_week_cash_receipts r join profiles p on p.id=r.received_by where r.week_id=${w.id} order by r.created_at desc,r.id desc limit 1`;
  if (office && (!cashReceipt || cashReceipt.expectedMinor !== basis.cashMinor))
    throw invalid("Receive the week's cash first.");
  if (
    !Array.isArray(ids) ||
    ids.length > 100 ||
    new Set(ids).size !== ids.length
  )
    throw invalid("Choose the cash remittances.");
  ids.forEach((/** @type {any} */ id) => uuid(id));
  const remittances =
    await c.db`select id,salesman_profile_id,status,amount_minor::text,channel,channel_other,reference_number,remitted_at from field_cash_remittances where id=any(${c.db.array(ids, "UUID")}::uuid[]) order by id for update`;
  if (
    remittances.length !== ids.length ||
    remittances.some(
      (/** @type {any} */ r) =>
        r.salesman_profile_id !== w.salesperson_profile_id ||
        r.status !== "confirmed",
    )
  )
    throw invalid("Choose confirmed remittances for this salesman.");
  if (
    !office &&
    remittances.reduce(
      (/** @type {bigint} */ n, /** @type {any} */ r) =>
        n + BigInt(r.amount_minor),
      0n,
    ) !== BigInt(basis.cashMinor)
  )
    throw invalid("Remitted cash must match the week's cash.");
  const sign = office
    ? { confirmedBy: c.actor.profileId, name: c.actor.name, at: c.now }
    : signature(p.signature);
  // Physical stock is never zeroed here. A carried remainder needs its recorded reason.
  const balances =
    await c.db`select product_id,sum(physical_base)::text as quantity from inventory_balances where location_id=${w.request_facts?.truckLocationId ?? null} and deleted_at is null group by product_id having sum(physical_base)<>0`;
  for (const b of balances) {
    const l = check.facts.lines.find(
      (/** @type {any} */ l) => l.productId === b.product_id,
    );
    if (!l || Number(b.quantity) !== l.remainingBase || !l.reason)
      throw invalid("Explain the van's remaining stock before signing.");
  }
  const facts = JSON.parse(
    JSON.stringify({
      ...check.facts,
      checkerSignature: check.signature,
      checkId: check.id,
      manager: c.actor.name,
      managerId: c.actor.profileId,
      managerSignature: sign,
      lockedAt: c.now,
      remittances,
      cashReceipt: office ? cashReceipt : null,
      officeClosed: office,
    }),
  );
  const hash = basisHash(facts);
  const closed = {
    ...(await weekDetail(c.db, w)),
    auditLocked: true,
    status: "reviewed",
    reviewedAt: c.now,
  };
  await c.db`update truck_weeks set status='reviewed',reviewed_at=${new Date(c.now)},reviewed_by=${c.actor.profileId},closed_report=${closed},updated_at=now() where id=${w.id}`;
  await c.db`insert into truck_week_locks(week_id,check_id,manager_id,signature,content_hash,facts) values(${w.id},${check.id},${c.actor.profileId},${sign},${hash},${facts})`;
  for (const id of ids)
    await c.db`insert into truck_week_remittances(remittance_id,week_id) values(${id},${w.id})`;
  await writeAudit(c.db, {
    actor: c.actor,
    action: "truckweek.locked",
    entityType: "truck_weeks",
    entityId: w.id,
    details: { checkId: check.id, contentHash: hash, remittanceIds: ids },
  });
  return { id: w.id, contentHash: hash };
}

/** @param {any} c @param {any} w */
export async function readAudit(c, w) {
  const [locked] =
    await c.db`select * from truck_week_locks where week_id=${w.id}`;
  const [check] =
    await c.db`select * from truck_week_checks where week_id=${w.id} order by created_at desc,id desc limit 1`;
  const basis = locked ? null : await auditBasis(c.db, w);
  // The signed week is approved when the manager locks it. SAP transport is not
  // a Wave 1 prerequisite (JC, 20 December); legacy posting rows cannot delay it.
  const amendments =
    await c.db`select a.id,a.note,p.name as author,a.created_at as "createdAt" from truck_week_amendments a join profiles p on p.id=a.actor_id where a.week_id=${w.id} order by a.created_at,a.id limit 501`;
  if (amendments.length > 500)
    throw conflict("Too many amendments. Ask the office for the full history.");
  const remittances = roleHas(c.actor.role, "van.week.lock")
    ? await c.db`select r.id,r.amount_minor::text as "amountMinor",r.channel,r.reference_number as reference from field_cash_remittances r where r.salesman_profile_id=${w.salesperson_profile_id} and r.status='confirmed' and not exists(select 1 from truck_week_remittances x where x.remittance_id=r.id) order by r.remitted_at desc,r.id limit 101`
    : [];
  const [cashReceipt] =
    await c.db`select r.id,r.expected_minor::text as "expectedMinor",r.received_minor::text as "receivedMinor",r.note,p.name as "receivedBy" from truck_week_cash_receipts r join profiles p on p.id=r.received_by where r.week_id=${w.id} order by r.created_at desc,r.id desc limit 1`;
  return {
    canCheck:
      roleHas(c.actor.role, "van.check") &&
      c.actor.profileId !== w.salesperson_profile_id,
    canReceive:
      roleHas(c.actor.role, "van.cash.approve") &&
      c.actor.profileId !== w.salesperson_profile_id,
    canClose:
      roleHas(c.actor.role, "van.week.lock") &&
      c.actor.profileId !== w.salesperson_profile_id,
    cashReceipt: locked?.facts?.cashReceipt ?? cashReceipt ?? null,
    weekId: w.id,
    locked: Boolean(locked),
    contentHash: locked?.content_hash ?? null,
    status: locked
      ? locked.facts?.officeClosed
        ? "Closed"
        : "Approved"
      : check
        ? "Count checked"
        : "Awaiting checker",
    basis,
    basisHash: basis ? basisHash(basis) : null,
    check: check
      ? { id: check.id, facts: check.facts, signature: check.signature }
      : null,
    facts: locked?.facts ?? check?.facts ?? null,
    canLock:
      roleHas(c.actor.role, "van.week.lock") &&
      c.actor.profileId !== check?.checker_id &&
      c.actor.profileId !== w.salesperson_profile_id,
    remittances: remittances.slice(0, 100),
    remittancesTruncated: remittances.length > 100,
    amendments,
  };
}

/** Scoped checker queue in the same signed projection and encrypted outbox used by the salesman.
 * @param {any} c */
export async function fieldChecks(c) {
  await requireCapability(c, "van.check");
  const scope = await scopeFilterForActor(c.db, c.actor);
  const start = mondayOf(manilaDay(c.now));
  const weeks =
    await c.db`select id from truck_weeks where week_start between ${start}::date - 56 and ${start}::date and (status<>'reviewed' or week_start=${start}::date) and (${scope.unitIds === null} or org_unit_id=any(${c.db.array(scope.unitIds ?? [], "UUID")}::uuid[])) order by week_start desc,id limit 101`;
  if (weeks.length > 100)
    throw conflict("Too many weeks. Narrow your assigned area.");
  const checks = [];
  for (const row of weeks) {
    const w = await visibleWeek(c, row.id, "van.check", false, true);
    checks.push(await readAudit(c, w));
  }
  return checks;
}

/** @param {any} router @param {any} platform */
export function installAudit(router, platform) {
  router.get("/api/v1/truck-weeks/audit", async (/** @type {any} */ ctx) =>
    tx(ctx.db, async (db) => {
      const c = { ...ctx, db, actor: await currentActor(db, ctx.actor) };
      const data = await readAudit(
        c,
        await visibleWeek(
          c,
          ctx.url.searchParams.get("id"),
          "van.read",
          false,
          true,
        ),
      );
      if (ctx.url.searchParams.get("format") === "print")
        return new Response(printAudit(data), {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "private, no-store",
            "content-security-policy":
              "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
            "x-content-type-options": "nosniff",
          },
        });
      return data;
    }),
  );
  for (const [
    name,
    handler,
  ] of /** @type {[string,(c:any,p:any)=>Promise<any>][]} */ ([
    ["lock", lockWeek],
    [
      "amend",
      async (c, p) => {
        const w = await visibleWeek(c, p.weekId, "van.week.lock", true);
        if (
          !(await c.db`select 1 from truck_week_locks where week_id=${w.id}`)
            .length
        )
          throw invalid("Sign and lock the week first.");
        const note = required(p.note, "Correction note", 500);
        const [row] =
          await c.db`insert into truck_week_amendments(week_id,actor_id,note) values(${w.id},${c.actor.profileId},${note}) returning id`;
        await writeAudit(c.db, {
          actor: c.actor,
          action: "truckweek.amended",
          entityType: "truck_weeks",
          entityId: w.id,
          details: { amendmentId: row.id, note },
        });
        return { id: w.id, amendmentId: row.id };
      },
    ],
  ]))
    router.post(
      `/api/v1/truck-weeks/${name}`,
      async (/** @type {any} */ ctx) => {
        if (!isPlainObject(ctx.body)) throw invalid("Enter the week details.");
        const result = await tx(ctx.db, async (db) => {
          const c = { ...ctx, db, actor: await currentActor(db, ctx.actor) };
          await visibleWeek(c, ctx.body.weekId, "van.week.lock", true);
          await db`select set_config('sunpride.actor',${c.actor.subject},true)`;
          const key = required(
            ctx.req.headers.get("idempotency-key"),
            "Request key",
            128,
          );
          const command = `truckweek/${name}`,
            hash = basisHash(ctx.body);
          await db`select pg_advisory_xact_lock(hashtextextended(${c.actor.profileId + command + key},0))`;
          const [prior] =
            await db`select * from master_command_receipts where actor_profile_id=${c.actor.profileId} and command=${command} and request_key=${key}`;
          if (prior) {
            if (prior.payload_hash !== hash)
              throw conflict("Request details changed.");
            return prior.result;
          }
          const value = await handler(c, ctx.body);
          await db`insert into master_command_receipts(actor_profile_id,command,request_key,payload_hash,result) values(${c.actor.profileId},${command},${key},${hash},${value})`;
          return value;
        });
        await ctx.publish("van");
        return result;
      },
    );
  async function guard(
    /** @type {any} */ db,
    /** @type {any} */ actor,
    /** @type {any} */ op,
  ) {
    try {
      if (
        !isPlainObject(op.payload) ||
        op.clientTime < 0 ||
        op.clientTime > Date.now() + 60000
      )
        throw invalid("Refresh the count.");
      const fresh = await currentActor(db, actor);
      await visibleWeek(
        { db, actor: fresh },
        op.payload.weekId,
        "van.check",
        true,
      );
    } catch (e) {
      if (e instanceof ApiError)
        throw new OpRejected(
          e.status === 403 ? "out_of_scope" : "invalid_request",
        );
      throw e;
    }
  }
  platform.registerOp(
    "truckweek.check",
    async (/** @type {any} */ ctx) => {
      try {
        const c = { ...ctx, actor: await currentActor(ctx.db, ctx.actor) };
        const result = await captureCheck(c, ctx.payload);
        await ctx.change(
          "truckweek.bundle",
          result.id,
          `unit:${c.actor.orgUnitId}`,
        );
        ctx.publish("van");
        return { entityId: result.id };
      } catch (e) {
        if (e instanceof ApiError)
          throw new OpRejected(
            e.status === 403 ? "out_of_scope" : "invalid_request",
          );
        throw e;
      }
    },
    guard,
  );
}
