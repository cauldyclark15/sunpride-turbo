// SP-0385: the checker's phone uses the same loading writer as the office.
import { requireCapability } from "../../core/capabilities.js";
import { ApiError, conflict, invalid } from "../../core/errors.js";
import { OpRejected } from "../../core/sync.js";
import { isPlainObject } from "../../core/util.js";
import { currentActor } from "../van/access.js";
import { scopeFilterForActor } from "../org/scope.js";
import { visibleWeek, weekDetail } from "./index.js";
import { loadWeek } from "./loading.js";

/** Approved loads, including partially entered ones, in the checker's current scope.
 * @param {any} c */
export async function fieldLoads(c) {
  await requireCapability(c, "van.check");
  const scope = await scopeFilterForActor(c.db, c.actor);
  const rows =
    await c.db`select w.id from truck_weeks w join truck_week_loading l on l.week_id=w.id
    where w.status='open' and l.status<>'closed' and (${scope.unitIds === null} or w.org_unit_id=any(${c.db.array(scope.unitIds ?? [], "UUID")}::uuid[]))
    order by w.week_start,w.created_at,w.id limit 501`;
  if (rows.length > 500)
    throw conflict("Too many loads. Ask the office to narrow your area.");
  const loads = [];
  for (const row of rows) {
    const w = await visibleWeek(c, row.id, "van.check", false, true);
    const d = await weekDetail(c.db, w);
    loads.push({
      id: w.id,
      seller: d.seller,
      vehicle: w.request_facts.vehicle,
      weekStart: d.weekStart,
      status: d.loading.status,
      lines: d.loading.lines.map((/** @type {any} */ line) => {
        const product = d.lines.find(
          (/** @type {any} */ p) => p.productId === line.productId,
        );
        return {
          productId: line.productId,
          name: product.name,
          uom: product.uom,
          quantityScale: product.quantityScale,
          approvedBase: line.approvedBase,
          loadedBase: line.loadedBase,
        };
      }),
    });
  }
  return loads;
}

/** @param {any} router @param {any} platform */
export function installPhoneLoading(router, platform) {
  platform.registerOp(
    "truckweek.load",
    async (/** @type {any} */ ctx) => {
      try {
        const c = { ...ctx, actor: await currentActor(ctx.db, ctx.actor) };
        await visibleWeek(c, ctx.payload.weekId, "van.check", true);
        const result = await loadWeek(
          c,
          { id: ctx.payload.weekId, lines: ctx.payload.lines },
          "van.check",
        );
        return { entityId: result.id };
      } catch (e) {
        if (e instanceof ApiError)
          throw new OpRejected(
            e.status === 403 ? "out_of_scope" : "invalid_request",
          );
        throw e;
      }
    },
    async (
      /** @type {any} */ db,
      /** @type {any} */ actor,
      /** @type {any} */ op,
    ) => {
      try {
        if (!isPlainObject(op.payload))
          throw invalid("Enter the loaded quantities.");
        await visibleWeek(
          { db, actor: await currentActor(db, actor) },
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
    },
  );
}
