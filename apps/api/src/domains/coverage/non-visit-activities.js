import { tx } from "@sunpride/db/client";
import { requireCapability } from "../../core/capabilities.js";
import { ApiError, forbidden } from "../../core/errors.js";
import { hooks } from "../../core/hooks.js";
import { writeAudit } from "../org/audit.js";
import { bounded, fail, required, uuid } from "./model.js";

/** Unlike company-wide read access, maintaining this list requires national office scope.
 * @param {any} c */
async function authorize(c) {
  const actor = await requireCapability(c, "admin.manage");
  if (
    actor.role !== "super_admin" &&
    (!actor.orgUnitId || actor.orgUnitId !== (await hooks.rootUnitId(c.db)))
  )
    throw forbidden(
      "Non-visit activities are maintained by the national office",
    );
}

/** @param {any} c */
export async function nonVisitCatalog(c) {
  await requireCapability(c, "mcp.read");
  let canManage = false;
  try {
    await authorize(c);
    canManage = true;
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 403) throw error;
  }
  return {
    canManage,
    activities: bounded(
      await c.db`select id,name,active,version from non_visit_activity_definitions order by name,id limit 501`,
      "Non-visit activities",
    ),
  };
}

/** @param {any} ctx */
async function saveActivity(ctx) {
  return tx(ctx.db, async (db) => {
    // Re-read effective access inside the write transaction, before any replay/no-op.
    const profile =
      ctx.actor && (await hooks.loadProfile(db, ctx.actor.userId));
    if (
      !profile ||
      profile.status !== "active" ||
      profile.id !== ctx.actor.profileId
    )
      throw forbidden("Your access is no longer active");
    const c = {
      ...ctx,
      db,
      actor: { ...ctx.actor, role: profile.role, orgUnitId: profile.orgUnitId },
    };
    await authorize(c);
    const b = c.body;
    if (!b || typeof b !== "object" || Array.isArray(b))
      fail("Enter activity details");
    const name = required(b.name, "Activity name");
    if (name.length > 200 || typeof b.active !== "boolean")
      fail("Enter a name up to 200 characters and an active choice");
    if (/^work[ -]?with$/i.test(name))
      fail("Work-With is already available in every coverage plan");
    await db`select pg_advisory_xact_lock(hashtext('non-visit-activity-masters'))`;
    const [before] = b.id
      ? await db`select * from non_visit_activity_definitions where id=${uuid(b.id)} for update`
      : [];
    if (b.id && !before) fail("Activity not found");
    if (before && before.version !== b.baseVersion)
      fail("This activity changed. Reload before saving.");
    const [duplicate] =
      await db`select id from non_visit_activity_definitions where lower(name)=lower(${name}) and id<>${before?.id ?? "00000000-0000-0000-0000-000000000000"}`;
    if (duplicate) fail("That activity name is already used");
    if (!before) {
      const [{ n }] =
        await db`select count(*)::int as n from non_visit_activity_definitions`;
      if (n >= 500) fail("This list supports up to 500 entries");
    }
    if (before?.name === name && before.active === b.active)
      return { id: before.id };
    const [row] = before
      ? await db`update non_visit_activity_definitions set name=${name},active=${b.active},version=version+1,updated_by=${c.actor.subject},updated_at=now() where id=${before.id} returning id`
      : await db`insert into non_visit_activity_definitions(name,active,updated_by) values(${name},${b.active},${c.actor.subject}) returning id`;
    await writeAudit(db, {
      subject: c.actor.subject,
      action: "non_visit_activity.saved",
      entityType: "non_visit_activity_definitions",
      entityId: row.id,
      details: {
        before: before ? { name: before.name, active: before.active } : null,
        after: { name, active: b.active },
      },
      at: c.now,
    });
    return { id: row.id };
  });
}

/** Resolve new choices, while retaining the exact saved name on existing/revised plans.
 * Only the internal position-routine writer supplies inherited routine rows.
 * @param {any} db @param {any} slot @param {any} previous */
export async function resolveNonVisitActivity(db, slot, previous) {
  if (
    previous?.kind === "non_visit" &&
    previous.activity_kind === slot.activityKind
  )
    return previous.activity_kind;
  const name = required(slot.activityKind, "Activity");
  if (name === "Work-With") return name;
  const [activity] =
    await db`select name from non_visit_activity_definitions where name=${name} and active for share`;
  if (!activity)
    fail("Choose an active non-visit activity from the office list");
  return activity.name;
}

/** @param {any} router @param {any} platform */
export function installNonVisitActivities(router, platform) {
  router.get("/api/v1/coverage/non-visit-activities", (/** @type {any} */ c) =>
    tx(c.db, (db) => nonVisitCatalog({ ...c, db })),
  );
  router.post(
    "/api/v1/coverage/non-visit-activities",
    async (/** @type {any} */ c) => {
      const result = await saveActivity(c);
      await platform.publish("coverage");
      return result;
    },
  );
}
