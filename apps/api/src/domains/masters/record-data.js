import { tx } from "@sunpride/db/client";
import { requireCapability } from "../../core/capabilities.js";
import { ApiError } from "../../core/errors.js";
import { currentActor } from "../van/access.js";
import { ORG_LOCK } from "../org/identity.js";
import { uuid, rule } from "../org/model.js";

export const RECORD_TYPES = Object.freeze([
  "outlets",
  "customers",
  "store_customers",
  "products",
  "price_lists",
  "price_list_lines",
  "price_conditions",
  "profiles",
  "orders",
  "van_sales",
  "van_returns",
  "van_payments",
  "store_sales",
  "field_collections",
  "inventory_movements",
  "field_cash_remittances",
  "van_cash_remittances",
]);

/** @param {any} value */
export function dataKindFilter(value) {
  if (value == null || value === "") return null;
  if (!["live", "test", "unmarked"].includes(value))
    rule("Choose live, test or not marked.");
  return value;
}
/** @param {any} value */
function recordType(value) {
  if (!RECORD_TYPES.includes(value)) rule("Choose a record type.");
  return value;
}

/** Metadata only; the caller must authorize and lock the actual record first.
 * @param {any} c @param {string} type @param {string[]} ids @param {'live'|'test'} kind */
export async function markRecordData(c, type, ids, kind) {
  await c.db`select set_config('sunpride.actor',${c.actor.subject},true)`;
  for (const id of [...ids].sort()) {
    const [prior] =
      await c.db`select data_kind from record_data_labels where record_type=${type} and record_id=${id} for update`;
    if (prior?.data_kind === kind) continue;
    await c.db`insert into record_data_labels(record_type,record_id,data_kind,marked_by)
      values(${type},${id},${kind},${c.actor.profileId})
      on conflict(record_type,record_id) do update set data_kind=excluded.data_kind,marked_by=excluded.marked_by,marked_at=now()`;
    await c.db`insert into record_data_label_events(record_type,record_id,before_kind,after_kind,actor_profile_id)
      values(${type},${id},${prior?.data_kind ?? null},${kind},${c.actor.profileId})`;
  }
}

/** @param {any} router */
export function installRecordData(router) {
  // Setup already requires admin.manage. These office roles are company-wide;
  // no unscoped reader is made available to field or read-only roles.
  router.get("/api/v1/masters/record-data", async (/** @type {any} */ c) => {
    await requireCapability(c, "admin.manage");
    const q = c.url.searchParams;
    const type = recordType(q.get("type") ?? "outlets");
    const kind = dataKindFilter(q.get("dataKind"));
    const text = (q.get("q") ?? "").trim().slice(0, 100);
    const pattern = `%${text.replace(/[%_\\]/g, "\\$&")}%`;
    const offset = Number(q.get("offset") ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0)
      rule("Choose a valid page.");
    const rows = await c.db`with matching as materialized (
      select r.*,coalesce(l.data_kind,'unmarked') data_kind,l.marked_at,p.name marked_by
      from record_data_catalog r left join record_data_labels l on l.record_type=r.record_type and l.record_id=r.id
      left join profiles p on p.id=l.marked_by
      where r.record_type=${type} and (${kind}::text is null or coalesce(l.data_kind,'unmarked')=${kind})
        and (${text === ""} or r.name ilike ${pattern} or r.code ilike ${pattern})
    ) select (select count(*) from matching)::int total,
      coalesce((select jsonb_agg(page) from (select * from matching order by name,id limit 50 offset ${offset}) page),'[]'::jsonb) rows`;
    return { total: rows[0].total, rows: rows[0].rows };
  });
  router.post("/api/v1/masters/record-data", async (/** @type {any} */ ctx) => {
    await requireCapability(ctx, "admin.manage");
    const type = recordType(ctx.body?.type);
    const kind = ctx.body?.dataKind;
    if (kind !== "live" && kind !== "test") rule("Choose live or test data.");
    const ids = ctx.body?.ids;
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > 100 ||
      new Set(ids).size !== ids.length
    )
      rule("Select records to mark (up to 100 at a time).");
    ids.forEach((id) => uuid(id));
    await tx(ctx.db, async (db) => {
      await db`select pg_advisory_xact_lock(${ORG_LOCK})`;
      const c = { ...ctx, db, actor: await currentActor(db, ctx.actor) };
      await requireCapability(c, "admin.manage");
      // Only allowlisted table identifiers enter SQL. The UUIDs remain parameters.
      const records = await db.unsafe(
        `select id from ${type} where id=any($1::uuid[]) order by id for update`,
        [db.array(ids, "UUID")],
      );
      const visible =
        await db`select id from record_data_catalog where record_type=${type} and id=any(${db.array(ids, "UUID")})`;
      if (records.length !== ids.length || visible.length !== ids.length)
        throw new ApiError(
          "not_found",
          404,
          "A selected record is no longer available. Refresh the list.",
        );
      await markRecordData(c, type, ids, kind);
    });
    await ctx.publish("masters");
    return { updated: ids.length, dataKind: kind };
  });
}
