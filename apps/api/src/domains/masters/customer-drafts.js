import { requireCapability } from "../../core/capabilities.js";
import { reauthorizeDevice } from "../../core/devices.js";
import { ApiError } from "../../core/errors.js";
import { isPlainObject } from "../../core/util.js";
import { currentActor } from "../van/access.js";
import { scopeFilterForActor } from "../org/scope.js";
import { integer, rule, uuid } from "../org/model.js";
import { readCustomers } from "./customers.js";

/** Storage shape only: deliberately accepts blank and partly typed enrollment values. @param {any} p */
function draftProfile(p) {
  if (!isPlainObject(p) || JSON.stringify(p).length > 100000)
    rule("Send the draft details.");
  /** @type {Record<string, any>} */ const out = {};
  for (const key of ["form", "details", "customFields"]) {
    const values = p[key] ?? {};
    if (!isPlainObject(values) || Object.keys(values).length > 200)
      rule("Send the draft details.");
    for (const value of Object.values(values))
      if (typeof value !== "string" || value.length > 2000)
        rule("Send text in the draft fields.");
    out[key] = values;
  }
  for (const key of [
    "shipToParty",
    "shipToAddress",
    "shipToMobileNo",
    "shipToEmail",
  ]) {
    if (
      p[key] !== undefined &&
      (typeof p[key] !== "string" || p[key].length > 2000)
    )
      rule("Send text in the draft fields.");
    if (p[key] !== undefined) out[key] = p[key];
  }
  out.sameAsCustomer = p.sameAsCustomer !== false;
  out.photoPresent = p.photoPresent === true;
  if (
    isPlainObject(p.fix) &&
    Number.isFinite(p.fix.latitude) &&
    Number.isFinite(p.fix.longitude)
  )
    out.fix = { latitude: p.fix.latitude, longitude: p.fix.longitude };
  return out;
}

/** No customer validation here: unfinished and invalid text must remain drafts.
 * The structural/size bounds protect storage, not enrollment completeness.
 * @param {any} ctx */
export async function shareCustomerDraft(ctx) {
  const actor = await currentActor(ctx.db, ctx.actor);
  const { device } = await reauthorizeDevice(ctx.db, actor, ctx.device.id);
  if (ctx.app !== "field-android" || device.app !== ctx.app)
    throw new ApiError("forbidden", 403, "Use the Field app.");
  await requireCapability(
    { ...ctx, actor },
    "outlet.enrol.propose",
    actor.orgUnitId,
  );
  const p = ctx.payload;
  const id = uuid(p.draftId);
  const revision = integer(p.revision, 1, Number.MAX_SAFE_INTEGER);
  if (!["save", "discard"].includes(p.action)) rule("Choose a draft action.");
  const profile = p.action === "save" ? draftProfile(p.profile) : {};
  const [prior] =
    await ctx.db`select actor_profile_id from customer_enrollment_drafts where device_id=${device.id} and draft_id=${id} for update`;
  if (prior && prior.actor_profile_id !== actor.profileId)
    throw new ApiError(
      "forbidden",
      403,
      "This draft belongs to another person.",
    );
  await ctx.db`insert into customer_enrollment_drafts(device_id,draft_id,actor_profile_id,org_unit_id,revision,status,profile)
    values(${device.id},${id},${actor.profileId},${actor.orgUnitId},${revision},${p.action === "save" ? "draft" : "discarded"},${profile})
    on conflict(device_id,draft_id) do update set revision=excluded.revision,status=excluded.status,profile=excluded.profile,org_unit_id=excluded.org_unit_id,updated_at=now()
    where customer_enrollment_drafts.status<>'submitted' and customer_enrollment_drafts.revision<excluded.revision`;
  ctx.publish("masters");
  return { entityId: id, eventIds: [] };
}

/** The capture and its closed-draft marker commit together; a delayed draft save cannot reopen it.
 * @param {any} ctx @param {unknown} draftId */
export async function submittedCustomerDraft(ctx, draftId) {
  if (draftId === undefined) return;
  const id = uuid(draftId);
  const [prior] =
    await ctx.db`select actor_profile_id from customer_enrollment_drafts where device_id=${ctx.device.id} and draft_id=${id} for update`;
  if (prior && prior.actor_profile_id !== ctx.actor.profileId)
    throw new ApiError(
      "forbidden",
      403,
      "This draft belongs to another person.",
    );
  await ctx.db`insert into customer_enrollment_drafts(device_id,draft_id,actor_profile_id,org_unit_id,revision,status,profile)
    values(${ctx.device.id},${id},${ctx.actor.profileId},${ctx.actor.orgUnitId},1,'submitted','{}')
    on conflict(device_id,draft_id) do update set status='submitted',profile='{}',updated_at=now()`;
}

/** Separate read-only office list: these IDs never identify an approvable outlet.
 * @param {any} ctx */
export async function listCustomerDrafts(ctx) {
  await requireCapability(ctx, "outlet.read");
  if (!["super_admin", "admin", "manager", "approver"].includes(ctx.actor.role))
    throw new ApiError(
      "forbidden",
      403,
      "Only administrators and approvers can view customer drafts.",
    );
  const { unitIds } = await scopeFilterForActor(ctx.db, ctx.actor);
  const offset = integer(
    Number(ctx.url.searchParams.get("offset") ?? 0),
    0,
    1000000,
  );
  // Select only identities first. In particular, do not compare every saved
  // customer with every phone draft via a correlated OR/EXISTS (SP-0391).
  // All open drafts participate in deduplication, just as before; visibility
  // is applied separately, so a hidden phone draft cannot duplicate a customer.
  const scope =
    unitIds === null
      ? ctx.db``
      : ctx.db`join analytics_store_scope s on s.id=o.id
          and s.owner_unit_id::text=any(${ctx.db.array(unitIds, "TEXT")})`;
  const drafts = ctx.db`
    with open_drafts as materialized (
      select device_id,draft_id,actor_profile_id,org_unit_id,updated_at
      from customer_enrollment_drafts where status='draft'
    ), represented_customers as materialized (
      select draft_id as id from open_drafts
      union
      select r.outlet_id from customer_capture_revisions r join open_drafts d
        on d.draft_id=r.draft_id and d.actor_profile_id=r.profile_id
    ), saved_drafts as materialized (
      select id from customer_lifecycle where customer_state='draft'
    )
    select d.draft_id as id,d.device_id::text as source,d.updated_at as "updatedAt"
    from open_drafts d
    where (${unitIds === null} or d.org_unit_id::text=any(${ctx.db.array(unitIds ?? [], "TEXT")}))
    union all
    select o.id,'customer',o.updated_at
    from saved_drafts lifecycle join outlets o on o.id=lifecycle.id ${scope}
    where not exists(select 1 from represented_customers represented where represented.id=o.id)`;
  if (ctx.url.searchParams.get("countOnly") === "true") {
    const [count] =
      await ctx.db`select count(*) as total from (${drafts}) drafts`;
    return { total: Number(count.total) };
  }
  // Count and page share one identity set and statement snapshot. Fetch names
  // and raw phone answers only after the 51-row lookahead, never for the total.
  const selected = await ctx.db`
    with drafts as materialized (${drafts}), page as materialized (
      select * from drafts order by "updatedAt" desc,id,source limit 51 offset ${offset}
    )
    select totals.total,page.*,d.profile,
      case when page.source='customer' then page.id end as "customerId",
      coalesce(p.name,pr.name) as "addedByName"
    from (select count(*) as total from drafts) totals
    left join page on true
    left join customer_enrollment_drafts d on d.draft_id=page.id
      and d.device_id=case when page.source<>'customer' then page.source::uuid end
    left join profiles p on p.id=d.actor_profile_id
    left join outlets o on o.id=page.id and page.source='customer'
    left join lateral(select coalesce(
      (select pr.name from outlet_enrolments e join profiles pr on pr.id=e.proposed_by_profile_id where e.outlet_id=o.id and e.deleted_at is null order by e.proposed_at limit 1),
      (select p.name from profiles p where o.created_by in (p.user_id::text,p.auth_subject) order by p.id limit 1)) name
      where o.id is not null) pr on true
    order by page."updatedAt" desc,page.id,page.source`;
  const total = Number(selected[0].total);
  const rows = selected.filter((/** @type {any} */ r) => r.source != null);
  /** @type {any[]} */ const pageRows = rows.slice(0, 50);
  // Resolve only the saved customers on this page. Their shared lists and child
  // facts must be read once per page, not once for each draft (SP-0346).
  const customers = new Map(
    (
      await readCustomers(
        ctx.db,
        pageRows.filter((r) => r.customerId).map((r) => r.customerId),
      )
    ).map((customer) => [customer.id, customer]),
  );
  const page = [];
  for (const r of pageRows) {
    let profile = r.profile;
    let code;
    if (r.customerId) {
      const customer = customers.get(r.customerId);
      if (!customer)
        throw new ApiError("not_found", 404, "Customer not found.");
      const ship = customer.shipTos[0] ?? {};
      const form = Object.fromEntries(
        Object.entries(customer).filter(([, v]) => typeof v === "string"),
      );
      profile = {
        form,
        customFields: customer.customFields,
        sameAsCustomer: ship.sameAsCustomer,
        shipToParty: ship.shipToParty,
        shipToAddress: ship.shipToAddress,
        shipToMobileNo: ship.mobileNo,
        shipToEmail: ship.email,
      };
      code = customer.code;
    }
    page.push({
      id: r.id,
      rowKey: `${r.source}:${r.id}`,
      profile,
      addedByName: r.addedByName ?? "Former user",
      updatedAt: new Date(r.updatedAt).getTime(),
      status: "draft",
      canApprove: false,
      ...(code ? { customerCode: code } : {}),
    });
  }
  return { rows: page, hasMore: rows.length > 50, total };
}
