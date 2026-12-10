import { tx } from "@sunpride/db/client";
import { activePromotions } from "../tpm/active.js";
import { retailManifest } from "../retail/index.js";
import { releasesAt } from "../availability/masters.js";
import { workforceContext } from "../coverage/workforce-policies.js";
import { canonicalJson, sha256Hex } from "../../core/util.js";
import { recordChange } from "../../core/sync.js";
import {
  addedByProfileOutlets,
  bounded,
  DAY_MS,
  midnight,
  rebootstrap,
} from "./model.js";

/**
 * A manifest fence complements transactional SQL triggers. In particular a future
 * assignment may become current without a write after the phone's snapshot.
 * The fence is persisted in change_log BEFORE refusing the pull, so bootstrapping
 * elsewhere cannot accidentally make an older cursor valid again.
 * @param {import('../../core/sync.js').ProjectionCtx} ctx
 */
export async function checkDayManifest(ctx) {
  const changed = await tx(ctx.db, async (db) => {
    await db`select pg_advisory_xact_lock(hashtext(${`fieldsync-manifest:${ctx.actor.profileId}`}))`;
    const date = ctx.params.dayFrom;
    // SP-0323: the content below includes negotiated policies and this device's
    // approvals. A different supported DTO/device must not overwrite its fence.
    const manifestKey = sha256Hex(
      canonicalJson({
        app: ctx.app,
        deviceId: ctx.device.id,
        includeWorkforce: ctx.params.includeWorkforce === true,
        schemeEngine: ctx.params.schemeEngine === 1,
      }),
    );
    const at = new Date(ctx.now);
    const visits = bounded(
      await db`select pv.id,pv.change_seq,pv.outlet_id,pv.plan_id,cp.change_seq as plan_revision,
      s.change_seq as slot_revision from planned_visits pv join coverage_plans cp on cp.id=pv.plan_id join coverage_plan_slots s on s.id=pv.plan_slot_id
      where pv.assignee_profile_id=${ctx.actor.profileId} and pv.service_date>=${date}::date and pv.service_date<${date}::date+3
        and pv.status='planned' and pv.deleted_at is null and cp.status in ('approved','active') and cp.deleted_at is null
      order by pv.id limit 501`,
      500,
    );
    const person =
      await db`select id,change_seq from employee_assignments where profile_id=${ctx.actor.profileId} and deleted_at is null
      and effective_from<=${at} and (effective_to is null or effective_to>${at}) order by id limit 2`;
    const assignments = bounded(
      await db`select a.id,a.change_seq,own.id as owner_id,own.change_seq as owner_revision
      from outlet_assignments a left join territory_ownerships own on own.territory_id=a.territory_id and own.deleted_at is null
        and own.effective_from<=${at} and (own.effective_to is null or own.effective_to>${at})
      where a.outlet_id in (select outlet_id from planned_visits where assignee_profile_id=${ctx.actor.profileId}
        and service_date>=${date}::date and service_date<${date}::date+3 and status='planned' and deleted_at is null)
        and a.deleted_at is null and a.effective_from<=${at} and (a.effective_to is null or a.effective_to>${at}) order by a.id limit 501`,
      500,
    );
    const routes = bounded(
      await db`select id,change_seq from route_salespeople where profile_id=${ctx.actor.profileId} and deleted_at is null
      and effective_from<=${at} and (effective_to is null or effective_to>${at}) order by id limit 501`,
      500,
    );
    const territories = bounded(
      await db`select id,change_seq from territory_salespeople where profile_id=${ctx.actor.profileId} and deleted_at is null
      and effective_from<=${at} and (effective_to is null or effective_to>${at}) order by id limit 501`,
      500,
    );
    const tasks = bounded(
      await db`select id,change_seq from field_tasks where assignee_profile_id=${ctx.actor.profileId} and deleted_at is null and status='open'
      and effective_from<=${at} and (effective_to is null or effective_to>${at}) order by id limit 501`,
      500,
    );
    const pins = bounded(
      await db`select p.id,p.change_seq from outlet_pins p where p.deleted_at is null and p.status='verified'
      and p.effective_from<=${at} and (p.effective_to is null or p.effective_to>${at})
      and p.outlet_id in (select outlet_id from planned_visits where assignee_profile_id=${ctx.actor.profileId}
        and service_date>=${date}::date and service_date<${date}::date+3 and status='planned' and deleted_at is null) order by p.id limit 501`,
      500,
    );
    const assortments = bounded(
      await db`select a.id,a.change_seq from outlet_assortments a where a.deleted_at is null
      and a.effective_from<=${at} and (a.effective_to is null or a.effective_to>${at})
      and a.outlet_id in (select outlet_id from planned_visits where assignee_profile_id=${ctx.actor.profileId}
        and service_date>=${date}::date and service_date<${date}::date+3 and status='planned' and deleted_at is null) order by a.id limit 501`,
      500,
    );
    const prices = bounded(
      await db`select l.id,l.change_seq,p.id as list_id,p.change_seq as list_revision from price_list_lines l join price_lists p on p.id=l.price_list_id
      where l.deleted_at is null and p.deleted_at is null and p.status='active' and p.organization_id='sunpride'
        and l.effective_from<=${at} and (l.effective_to is null or l.effective_to>${at})
        and p.effective_from<=${at} and (p.effective_to is null or p.effective_to>${at}) order by l.id limit 5001`,
      5000,
    );
    const conditions = bounded(
      await db`select id,change_seq from price_conditions where organization_id='sunpride' and deleted_at is null
        and effective_from<=${at} and (effective_to is null or effective_to>${at}) order by id limit 5001`,
      5000,
    );
    // SP-0317: the VAT-exempt marker changes the gross of before-VAT condition prices.
    const vatExempt = bounded(
      await db`select id from products where vat_exempt and deleted_at is null order by id limit 5001`,
      5000,
    );
    const callflow = bounded(
      await db`select 'definition' as kind,id,version from call_flow_definitions where effective_from<=${at} and (effective_to is null or effective_to>${at})
      union all select 'policy',id,version from call_flow_policies where effective_from<=${at} and (effective_to is null or effective_to>${at})
      union all select 'presell',id,version from presell_policies where effective_from<=${at} and (effective_to is null or effective_to>${at})
      union all select 'reason',id,version from no_order_reasons where effective_from<=${at} and (effective_to is null or effective_to>${at})
      union all select 'binding',id,version from call_flow_channel_bindings where app=${ctx.app} and effective_from<=${at} and (effective_to is null or effective_to>${at}) order by kind,id limit 1001`,
      1000,
    );
    const approvals = bounded(
      await db`select r.id,d.id as decision_id from call_flow_reviews r join call_flow_decisions d on d.review_id=r.id
      where r.profile_id=${ctx.actor.profileId} and r.device_id=${ctx.device.id} and r.consumed_by is null and r.expires_at>${at} and d.decision='approve' order by r.id limit 12001`,
      12000,
    );
    const universe = callflow.length
      ? bounded(
          await db`select o.id,o.change_seq,a.id as assignment_id,a.change_seq as assignment_revision,own.id as owner_id,own.change_seq as owner_revision
      from outlets o join outlet_assignments a on a.outlet_id=o.id join territory_salespeople s on s.territory_id=a.territory_id
      join territory_ownerships own on own.territory_id=a.territory_id
      where s.profile_id=${ctx.actor.profileId} and own.org_unit_id=${ctx.actor.orgUnitId} and o.deleted_at is null and a.deleted_at is null and s.deleted_at is null and own.deleted_at is null
      and a.effective_from<=${at} and (a.effective_to is null or a.effective_to>${at})
      and s.effective_from<=${at} and (s.effective_to is null or s.effective_to>${at})
      and own.effective_from<=${at} and (own.effective_to is null or own.effective_to>${at}) order by o.id limit 501`,
          500,
        )
      : [];
    // SP-0178: an approval of a store this person added changes his Customers list.
    const addedByMe = (
      await addedByProfileOutlets(db, ctx.actor.profileId)
    ).map((/** @type {any} */ o) => ({ id: o.id, code: o.code, name: o.name }));
    const catalogue = bounded(
      await db`select id,product_id,revision from product_catalogue_versions where effective_from<=${at} and (effective_to is null or effective_to>${at}) order by id limit 10001`,
      10000,
    );
    const retail =
      await db`select id,version,payload from availability_releases where status='published' and kind in ('msl','focus','rules') and effective_from<=${at} and (effective_to is null or effective_to>${at}) order by id`;
    const retailOutlets =
      await db`select id,channel,subchannel,classification from outlets where id in (select outlet_id from planned_visits where assignee_profile_id=${ctx.actor.profileId} and service_date>=${date}::date and service_date<${date}::date+3 and status='planned' and deleted_at is null) order by id`;
    const workforce =
      ctx.params.includeWorkforce === true
        ? await workforceContext(db, ctx.actor.profileId, ctx.now)
        : null;
    const schemes =
      ctx.params.schemeEngine === 1
        ? {
            promotions: await activePromotions(db, "sunpride", ctx.now),
            authority: bounded(
              await db`select * from fiscal_authority_rules where role=${ctx.actor.role} and kind='discount' and effective_from<=${at} and (effective_to is null or effective_to>${at}) order by id limit 501`,
              500,
            ),
          }
        : null;
    const stamp = sha256Hex(
      canonicalJson({
        callflow,
        retail: await retailManifest(db, ctx.now),
        approvals,
        universe,
        ...(addedByMe.length ? { addedByMe } : {}),
        availability: retail,
        mslFramework: await releasesAt(db, "msl", ctx.now),
        retailOutlets,
        visits,
        catalogue,
        person,
        assignments,
        routes,
        territories,
        tasks,
        pins,
        assortments,
        prices,
        conditions,
        ...(vatExempt.length ? { vatExempt } : {}),
        day: date,
        ...(ctx.params.includeWorkforce === true ? { workforce } : {}),
        ...(ctx.params.schemeEngine === 1 ? { schemes } : {}),
      }),
    );
    const [prior] =
      await db`select stamp from fieldsync_projection_manifests where profile_id=${ctx.actor.profileId} and service_date=${date}::date and manifest_key=${manifestKey}`;
    if (prior?.stamp === stamp) return false;
    // Existing installations retain their pre-upgrade marker. Compare it on the
    // first use of each identity so a scheduled change cannot make an old cursor
    // valid just because this is the first request after the schema upgrade.
    const [legacy] = prior
      ? []
      : await db`select stamp from fieldsync_day_manifests where profile_id=${ctx.actor.profileId} and service_date=${date}::date`;
    const previous = prior ?? legacy;
    await db`insert into fieldsync_projection_manifests(profile_id,service_date,manifest_key,stamp) values (${ctx.actor.profileId},${date},${manifestKey},${stamp})
      on conflict(profile_id,service_date,manifest_key) do update set stamp=excluded.stamp`;
    const invalidated = Boolean(previous && previous.stamp !== stamp);
    if (invalidated)
      await recordChange(db, {
        entity: "field.manifest",
        entityId: ctx.actor.profileId,
        scopeKey: `profile:${ctx.actor.profileId}`,
      });
    return invalidated;
  });
  if (changed) throw rebootstrap();
}
