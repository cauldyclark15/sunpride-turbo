/**
 * SP-0434: a salesman ends his own visit from the phone he holds now, when the phone that started it is gone
 * (new phone, or signed in again). Online only: the current phone never had the Start, so it has nothing to queue.
 */
import { writeAudit } from "../org/audit.js";
import { forbidden } from "../../core/errors.js";
import { isProductive } from "./productive.js";
import {
  OPEN,
  reject,
  uuid,
  ms,
  manilaDate,
  ownedVisit,
  employeeAt,
  event,
  changed,
  touchVisit,
} from "./shared.js";

/** Stored as the visit's reason: the office sees why it has no outcome, and time-in-store leaves it out. */
const ENDED_ELSEWHERE = "ended_from_another_phone";

/** @param {any} ctx */
async function phone(ctx) {
  const [device] =
    await ctx.db`select * from registered_devices where id=${uuid(ctx.body.deviceId)} and profile_id=${ctx.actor.profileId}
    and status='active' and bound_subject=${ctx.actor.subject} and org_unit_id=${ctx.actor.orgUnitId} and app='field-android' for share`;
  if (!device) throw forbidden("Use your registered phone");
  return device;
}

/** Today's open visit of the caller, or null. Only today's visit can stop the next Start. @param {any} ctx */
export async function openVisit(ctx) {
  await phone(ctx);
  const [v] =
    await ctx.db`select v.id,v.client_visit_id,v.outlet_id,v.planned_visit_id,o.name from visit_executions v join outlets o on o.id=v.outlet_id
    where v.assignee_profile_id=${ctx.actor.profileId} and v.service_date=${manilaDate(ctx.now)} and v.state in ${ctx.db(OPEN)} and v.deleted_at is null limit 1`;
  return {
    visit: v
      ? {
          id: v.id,
          clientVisitId: v.client_visit_id,
          outletId: v.outlet_id,
          outletName: v.name,
          plannedVisitId: v.planned_visit_id,
        }
      : null,
  };
}

/** No outcome, End location or duration is invented: nobody was asked, and the old phone may be elsewhere.
 * @param {any} ctx */
export async function endFromAnotherPhone(ctx) {
  ctx.device = await phone(ctx);
  await ctx.db`select pg_advisory_xact_lock(hashtext(${`visits:${ctx.actor.profileId}`}))`;
  const visit = await ownedVisit(
    { ...ctx, app: "field-android" },
    ctx.body.visitId,
    true,
  );
  // A second tap, or the old phone's own End arriving first, leaves the visit as it was recorded.
  if (!OPEN.includes(visit.state)) {
    if (visit.state === "checked-out") return { id: visit.id };
    reject("invalid_transition");
  }
  const activities =
    await ctx.db`select activity_kind from visit_activities where visit_id=${visit.id} and deleted_at is null order by server_time,id limit 501`;
  const [{ n }] =
    await ctx.db`select count(*)::int as n from field_collections where visit_id=${visit.id} and status='recorded' and deleted_at is null`;
  const person = await employeeAt(
    ctx.db,
    ctx.actor.profileId,
    ms(visit.started_at),
  );
  const [standard] = person.position_id
    ? await ctx.db`select productive_call_rule from position_standards where position_id=${person.position_id} and deleted_at is null
    and effective_from<=${visit.started_at} and (effective_to is null or effective_to>${visit.started_at})`
    : [];
  // The same rule as a normal End, on what already reached the office.
  const { productive } = isProductive(
    {
      inRoutePlan: !!visit.planned_visit_id,
      state: "checked-out",
      productivePolicySnapshot: visit.productive_policy_snapshot,
      activityKinds: activities.map((/** @type {any} */ a) => a.activity_kind),
      collectionCount: n,
    },
    { productiveCallRule: standard?.productive_call_rule },
  );
  const [call] =
    await ctx.db`select id from call_executions where visit_id=${visit.id} and state='open' for update`;
  if (call) {
    await ctx.db`update call_executions set state='interrupted',interrupted_at=${new Date(ctx.now)} where id=${call.id}`;
    await ctx.db`insert into call_step_events(call_id,step_key,adapter,operation_key,entity_id,facts,device_time,actor_subject)
      values (${call.id},'ended_from_another_phone','ended_from_another_phone',${crypto.randomUUID()},${call.id},${{ source: "another_phone", checkoutReceived: false }},${new Date(ctx.now)},${ctx.actor.subject})`;
    ctx.publish("callflow");
  }
  await ctx.db`update visit_executions set state='checked-out',reason_code=${ENDED_ELSEWHERE},checked_out_at=${new Date(ctx.now)},
    productivity=${productive ? "pending" : "nonproductive"} where id=${visit.id}`;
  await touchVisit(ctx, visit);
  await event(ctx, visit, "visit", visit.id, `visit.${ENDED_ELSEWHERE}`, {
    before: visit.state,
    after: "checked-out",
  });
  await writeAudit(ctx.db, {
    subject: ctx.actor.subject,
    action: "visit.ended_from_another_phone",
    entityType: "visit",
    entityId: visit.id,
    details: { deviceId: ctx.device.id, startedOn: visit.recording_device_id },
  });
  await changed(ctx, visit);
  return { id: visit.id };
}
