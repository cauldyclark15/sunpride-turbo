import { optionalReason } from "../../core/reason.js";
import { tx } from "@sunpride/db/client";
import {
  requireCapability,
  requireNationalScope,
} from "../../core/capabilities.js";
import { writeAudit } from "../org/audit.js";
import {
  access,
  bounded,
  civil,
  fail,
  loadPlan,
  outletAt,
  required,
  uuid,
} from "./model.js";

/** @param {any} db @param {any} id */
export async function storeWorkChannel(db, id) {
  const [channel] =
    await db`select id,name,code,sales_org_code from customer_reference_values where id=${uuid(id)} and list='distribution_channel' and active for share`;
  if (!channel)
    fail("Choose an active Distribution Channel from the master list");
  return channel;
}

/** No title-to-form inference: these are self-reported tasks, not money or productive-call evidence.
 * @param {any} db @param {any} selection @param {string|null} [channelId] */
export async function resolveStoreWork(db, selection, channelId) {
  if (selection == null) return { activities: [] };
  if (typeof selection !== "object" || Array.isArray(selection))
    fail("Invalid store activities");
  let routine = null;
  if (selection.routineId) {
    [routine] =
      await db`select *,array_to_json(activity_ids) as activity_ids from store_work_routines where id=${uuid(selection.routineId)} and active for share`;
    if (!routine) fail("Routine is no longer active; choose another routine");
  }
  if (
    selection.activities !== undefined &&
    !Array.isArray(selection.activities)
  )
    fail("Invalid store activities");
  const extras =
    selection.activityIds ??
    selection.activities?.map((/** @type {any} */ a) => a?.activityId) ??
    [];
  if (
    !Array.isArray(extras) ||
    extras.length > 50 ||
    new Set(extras).size !== extras.length
  )
    fail("Choose up to 50 different activities");
  extras.forEach(uuid);
  const ids = [...new Set([...(routine?.activity_ids ?? []), ...extras])];
  if (ids.length > 50) fail("Choose up to 50 different activities");
  const rows = ids.length
    ? await db`select id,name,array_to_json(distribution_channel_ids) as distribution_channel_ids from store_activity_definitions where id in ${db(ids)} and active for share`
    : [];
  if (rows.length !== ids.length)
    fail("An activity is no longer active; update the stop or routine");
  if (ids.length && channelId !== undefined) {
    if (!channelId)
      fail(
        "Choose the plan's Distribution Channel before assigning activities",
      );
    await storeWorkChannel(db, channelId);
    if (
      rows.some(
        (/** @type {any} */ row) =>
          !row.distribution_channel_ids.includes(channelId),
      )
    )
      fail("An activity does not apply to the plan's Distribution Channel");
  }
  return {
    ...(routine
      ? {
          routineId: routine.id,
          routineName: routine.name,
          routineActivityIds: routine.activity_ids,
        }
      : {}),
    activityIds: extras,
    activities: ids.map((id) => ({
      activityId: id,
      name: rows.find((/** @type {any} */ a) => a.id === id).name,
    })),
  };
}
/** @param {any} ctx */
export async function storeWorkCatalog(ctx) {
  await requireCapability(ctx, "mcp.read");
  let canManage = false;
  try {
    await requireNationalScope(ctx, ["admin", "operations"]);
    canManage = true;
  } catch {
    /* Read-only picker remains available. */
  }
  return {
    canManage,
    distributionChannels: bounded(
      await ctx.db`select id,name,code,sales_org_code as "salesOrgCode" from customer_reference_values where list='distribution_channel' and active order by sales_org_code,sort_order,code limit 1001`,
      "Distribution Channels",
      1000,
    ),
    activities: bounded(
      await ctx.db`select id as "activityId",name,active,array_to_json(distribution_channel_ids) as "distributionChannelIds" from store_activity_definitions order by name,id limit 501`,
      "Activities",
    ),
    routines: bounded(
      await ctx.db`select id as "routineId",name,array_to_json(activity_ids) as "activityIds",active from store_work_routines order by name,id limit 501`,
      "Routines",
    ),
  };
}
/** Every dated customer card needs its own resolved work before saving or submitting.
 * Previously saved work keeps main's retirement/history behavior.
 * @param {any} plan @param {any[]} slots */
export function validateStopActivities(plan, slots) {
  if (plan.pjp_source) return; // Journey plans have their own publication authority.
  for (const slot of slots) {
    if (
      slot.kind === "outlet_visit" &&
      !(slot.storeWork ?? slot.store_work)?.activities?.length
    )
      fail(
        `${slot.serviceDate ?? civil(slot).serviceDate}: choose at least one activity for every store card before saving or submitting`,
      );
  }
}

/** @param {any} ctx @param {string} kind */
export async function saveStoreMaster(ctx, kind) {
  return tx(ctx.db, async (db) => {
    const c = { ...ctx, db };
    await requireNationalScope(c, ["admin", "operations"]);
    const b = ctx.body;
    if (!b || typeof b !== "object" || Array.isArray(b))
      fail("Enter activity or routine details");
    const name = required(b.name, "Name");
    if (name.length > 200 || typeof b.active !== "boolean")
      fail("Enter a name up to 200 characters and an active choice");
    const reason = optionalReason(b.reason, "Reason");
    await db`select pg_advisory_xact_lock(hashtext('store-work-masters'))`;
    const table =
      kind === "activity"
        ? "store_activity_definitions"
        : "store_work_routines";
    const id = b.id ? uuid(b.id) : crypto.randomUUID();
    const membership =
      kind === "activity" ? "distribution_channel_ids" : "activity_ids";
    const [before] = await db.unsafe(
      `select *,array_to_json(${membership}) as ${membership} from ${table} where id=$1 for update`,
      [id],
    );
    if (b.id && !before) fail("Activity or routine not found");
    const [duplicate] = await db.unsafe(
      `select id from ${table} where lower(name)=lower($1) and id<>$2`,
      [name, id],
    );
    if (duplicate) fail("That name is already used");
    if (!before) {
      const [{ n }] = await db.unsafe(
        `select count(*)::int as n from ${table}`,
      );
      if (n >= 500) fail("This list supports up to 500 entries");
    }
    let channelIds;
    if (kind === "activity") {
      channelIds =
        b.distributionChannelIds === undefined
          ? before?.distribution_channel_ids
          : b.distributionChannelIds;
      if (
        !Array.isArray(channelIds) ||
        ((!before || b.active) && !channelIds.length) ||
        channelIds.length > 1000 ||
        new Set(channelIds).size !== channelIds.length
      )
        fail("Select at least one Distribution Channel for the activity");
      for (const channelId of channelIds) {
        uuid(channelId);
        if (!before?.distribution_channel_ids?.includes(channelId))
          await storeWorkChannel(db, channelId);
      }
      await db`insert into store_activity_definitions(id,name,active,distribution_channel_ids,updated_by) values (${id},${name},${b.active},${db.array(channelIds, "UUID")},${ctx.actor.subject}) on conflict(id) do update set name=excluded.name,active=excluded.active,distribution_channel_ids=excluded.distribution_channel_ids,updated_by=excluded.updated_by,updated_at=now()`;
    } else {
      if (!Array.isArray(b.activityIds) || !b.activityIds.length)
        fail("Choose at least one activity");
      // Archived routines may retain archived members; reactivating requires active members.
      if (b.active) await resolveStoreWork(db, { activityIds: b.activityIds });
      else {
        if (
          b.activityIds.length > 50 ||
          new Set(b.activityIds).size !== b.activityIds.length
        )
          fail("Invalid routine activities");
        b.activityIds.forEach(uuid);
        const rows =
          await db`select id from store_activity_definitions where id in ${db(b.activityIds)}`;
        if (rows.length !== b.activityIds.length) fail("Activity not found");
      }
      await db`insert into store_work_routines(id,name,activity_ids,active,updated_by) values (${id},${name},${db.array(b.activityIds, "UUID")},${b.active},${ctx.actor.subject}) on conflict(id) do update set name=excluded.name,activity_ids=excluded.activity_ids,active=excluded.active,updated_by=excluded.updated_by,updated_at=now()`;
    }
    await writeAudit(db, {
      subject: ctx.actor.subject,
      action: `store_work.${kind}.saved`,
      entityType: table,
      entityId: id,
      details: {
        reason,
        before: before
          ? {
              name: before.name,
              active: before.active,
              activityIds: before.activity_ids,
              distributionChannelIds: before.distribution_channel_ids,
            }
          : null,
        after: {
          name,
          active: b.active,
          ...(kind === "routine"
            ? { activityIds: b.activityIds }
            : { distributionChannelIds: channelIds }),
        },
      },
    });
    return { id };
  });
}
/** Plan-scoped planned-versus-actual; every tick retains actor/time in visit_activities.
 * @param {any} ctx @param {string} planId */
export async function storeWorkResults(ctx, planId) {
  const p = await loadPlan(ctx.db, planId);
  await access(ctx, p);
  const rows = bounded(
    await ctx.db`select distinct on (v.slot_id,a.activity->>'activityId') a.activity,v.slot_id,v.outlet_id,a.visit_id,a.server_time from visit_activities a join visit_executions v on v.id=a.visit_id where v.plan_id=${p.id} and v.deleted_at is null and a.deleted_at is null and a.activity_kind='planned_activity' order by v.slot_id,a.activity->>'activityId',a.server_time desc,a.change_seq desc,a.id desc limit 10001`,
    "Recorded store activities",
    10000,
  );
  for (const id of new Set(rows.map((/** @type {any} */ r) => r.outlet_id)))
    await outletAt(ctx, id, ctx.now);
  return rows.map((/** @type {any} */ r) => ({
    slotId: r.slot_id,
    visitId: r.visit_id,
    activityId: r.activity.activityId,
    done: r.activity.done,
    recordedAt: +new Date(r.server_time),
  }));
}
/** @param {any} router @param {any} platform */
export function installStoreWork(router, platform) {
  router.get("/api/v1/store-work/catalog", (/** @type {any} */ c) =>
    tx(c.db, (db) => storeWorkCatalog({ ...c, db })),
  );
  router.get("/api/v1/store-work/results", (/** @type {any} */ c) =>
    tx(c.db, (db) =>
      storeWorkResults({ ...c, db }, c.url.searchParams.get("planId")),
    ),
  );
  for (const kind of ["activity", "routine"])
    router.post(`/api/v1/store-work/${kind}`, async (/** @type {any} */ c) => {
      const result = await saveStoreMaster(c, kind);
      await platform.publish("coverage");
      return result;
    });
}
