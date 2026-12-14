import { visitFrequencyWindows } from "@sunpride/customer-master";
import { verifySignature } from "./activation.js";
import { ApiError } from "../../core/errors.js";
import { requireCapability } from "../../core/capabilities.js";
import {
  bounded,
  civil,
  DAY,
  employeeAt,
  fail,
  localDate,
  manilaDate,
  monthBounds,
  monthDates,
  outletAt,
  PLAN_ROW_LIMIT,
  uuid,
} from "./model.js";

/** Reporting relationships, not a shared branch or job title, authorize CDM actions.
 * Office administrators retain their authorized end-to-end access.
 * @param {any} ctx @param {string} profileId @param {boolean} [approval] */
export async function assigneeAccess(ctx, profileId, approval = false) {
  const actor = await requireCapability(
    ctx,
    approval ? "mcp.approve" : "mcp.read",
  );
  if (["super_admin", "admin"].includes(actor.role)) return;
  if (!approval && actor.profileId === profileId) return;
  if (actor.role !== "manager") {
    if (!approval && actor.role !== "sales") return; // Existing read-only office access.
    throw new ApiError("out_of_scope", 403, "Choose your own plan");
  }
  const at = new Date(ctx.now),
    db = ctx.db;
  const rows = await db`with recursive reports(id,path) as (
    select a.profile_id,array[a.supervisor_id,a.profile_id] from employee_assignments a
    where a.supervisor_id=${actor.profileId} and a.deleted_at is null and a.effective_from<=${at} and (a.effective_to is null or a.effective_to>${at})
    union all select a.profile_id,r.path||a.profile_id from employee_assignments a join reports r on a.supervisor_id=r.id
    where not a.profile_id=any(r.path) and cardinality(r.path)<100 and a.deleted_at is null and a.effective_from<=${at} and (a.effective_to is null or a.effective_to>${at})
  ) select 1 from reports where id=${uuid(profileId)} and id<>${actor.profileId} limit 1`;
  if (!rows.length)
    throw new ApiError(
      "out_of_scope",
      403,
      "This salesperson does not report to you",
    );
}

/** Same authority as the customer frequency screen, over the covered calendar days.
 * Full months keep their configured counts; partial months never demand more visits
 * than fit at the customer's minimum spacing. No salesman-edited defaults.
 * @param {any} outlet @param {string} month @param {number} [from] @param {number} [to] */
export function requirement(outlet, month, from, to) {
  const bounds = monthBounds(month);
  const start = Math.max(from ?? bounds.from, bounds.from);
  const end = Math.min(to ?? bounds.to, bounds.to);
  const days = Math.max(0, (end - start) / DAY);
  const monthDays = monthDates(month).length;
  const partial = days < monthDays;
  if (outlet.visit_frequency_period && outlet.visit_frequency_count != null) {
    const count = outlet.visit_frequency_count;
    // Anchor weeks/fortnights at the original plan start, not at elapsed days
    // before it. Revisions keep that anchor together with their signed prefix.
    const periods = visitFrequencyWindows(
      month,
      outlet.visit_frequency_period,
      count,
    ).flatMap((p) => {
      const windowFrom = localDate(p.from) + start - bounds.from;
      const windowTo = Math.min(
        localDate(p.to) + DAY + start - bounds.from,
        end,
      );
      if (windowFrom >= windowTo) return [];
      const available = (windowTo - windowFrom) / DAY;
      return [
        {
          from: manilaDate(windowFrom),
          to: manilaDate(windowTo - DAY),
          required: !partial
            ? p.required
            : outlet.visit_frequency_period === "monthly"
              ? Math.min(available, Math.ceil((count * days) / monthDays))
              : Math.min(count, available),
        },
      ];
    });
    return {
      required: periods.reduce((total, p) => total + p.required, 0),
      intervalDays: null,
      cadence: outlet.visit_frequency_period,
      visitsPerPeriod: count,
      periods,
    };
  }
  const interval = Number(outlet.visit_frequency_days) || null;
  let required =
    outlet.visit_frequency_per_month ??
    (interval ? (interval === 30 ? 1 : Math.ceil(days / interval)) : null);
  if (partial && required != null) {
    if (outlet.visit_frequency_per_month != null)
      required = Math.ceil((required * days) / monthDays);
    const capacity =
      days === 0 ? 0 : interval ? Math.floor((days - 1) / interval) + 1 : days;
    required = Math.min(required, capacity);
  }
  return {
    required,
    intervalDays: interval,
    cadence:
      interval == null
        ? null
        : interval >= 28
          ? "monthly"
          : interval >= 14
            ? "biweekly"
            : "weekly",
  };
}

/** Complete assignee roster at the plan's first live instant, checked against current ownership too.
 * @param {any} ctx @param {string} profileId @param {string} month @param {number} [from]
 * @param {{from?:number,to?:number}} [period] */
export async function plottingContext(
  ctx,
  profileId,
  month,
  from,
  period = {},
) {
  await assigneeAccess(ctx, profileId);
  const bounds = monthBounds(month),
    db = ctx.db;
  const start =
    period.from ??
    from ??
    Math.max(bounds.from, localDate(manilaDate(ctx.now)));
  const end = period.to ?? bounds.to;
  const instant = Math.max(from ?? start, ctx.now),
    at = new Date(instant);
  const employee = await employeeAt(db, profileId, instant);
  await requireCapability(ctx, "mcp.read", employee.org_unit_id);
  const [person] =
    await db`select name,channel_scope from profiles where id=${uuid(profileId)}`;
  const territories = bounded(
    await db`select distinct t.id,t.code,t.name,t.channel from territories t
    where t.status='active' and t.deleted_at is null and t.effective_from<=${at} and (t.effective_to is null or t.effective_to>${at})
    and (exists(select 1 from territory_salespeople tp where tp.territory_id=t.id and tp.profile_id=${profileId} and tp.deleted_at is null and tp.effective_from<=${at} and (tp.effective_to is null or tp.effective_to>${at}))
      or exists(select 1 from route_territories rt join route_salespeople rp on rp.route_id=rt.route_id where rt.territory_id=t.id and rt.deleted_at is null and rt.effective_from<=${at} and (rt.effective_to is null or rt.effective_to>${at}) and rp.profile_id=${profileId} and rp.deleted_at is null and rp.effective_from<=${at} and (rp.effective_to is null or rp.effective_to>${at}))) order by t.code`,
    "Assignee territories",
    PLAN_ROW_LIMIT,
  );
  const candidates = bounded(
    await db`select distinct o.* from outlets o join outlet_assignments a on a.outlet_id=o.id
    join territories t on t.id=a.territory_id
    where o.deleted_at is null and o.status='active' and a.deleted_at is null and a.effective_from<=${at} and (a.effective_to is null or a.effective_to>${at})
    and t.deleted_at is null and t.status='active' and t.effective_from<=${at} and (t.effective_to is null or t.effective_to>${at})
    and (exists(select 1 from territory_salespeople tp where tp.territory_id=a.territory_id and tp.profile_id=${profileId} and tp.deleted_at is null and tp.effective_from<=${at} and (tp.effective_to is null or tp.effective_to>${at}))
    or exists(select 1 from route_salespeople rp where rp.route_id=a.route_id and rp.profile_id=${profileId} and rp.deleted_at is null and rp.effective_from<=${at} and (rp.effective_to is null or rp.effective_to>${at}))) order by o.code`,
    "Assigned stores",
    PLAN_ROW_LIMIT,
  );
  const outlets = [];
  for (const o of candidates) {
    await outletAt(ctx, o.id, ctx.now);
    const live = await outletAt(ctx, o.id, instant);
    const a = live.assignment;
    if (!a) fail("Store assignment changed; reopen the plan");
    outlets.push({
      outletId: o.id,
      outletCode: o.code,
      outletName: o.name,
      territoryId: a.territory_id,
      routeId: a.route_id ?? undefined,
      sequence: a.sequence ?? undefined,
      ...requirement(o, month, start, end),
      expectedDurationMinutes: 30,
      requiredObjectives: [],
    });
  }
  return {
    assigneeProfileId: profileId,
    assigneeName: person.name,
    distributionChannel:
      person.channel_scope ??
      [...new Set(territories.map((t) => t.channel).filter(Boolean))].join(
        ", ",
      ),
    territories: territories.map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
    })),
    dateFrom: manilaDate(start),
    dateTo: manilaDate(end - DAY),
    outlets,
  };
}

/** @param {any} row */
export function rosterInput(row) {
  return {
    outletId: row.outletId,
    territoryId: row.territoryId,
    ...(row.routeId ? { routeId: row.routeId } : {}),
    frequency: row.cadence ?? "monthly",
    preferredWeekdays: [],
    customLocalDates: [],
    priority: 1,
    expectedDurationMinutes: row.expectedDurationMinutes,
    requiredObjectives: row.requiredObjectives,
  };
}

/** Signed, immutable earlier days and original start retained by a prospective revision.
 * @param {any} ctx @param {any} p */
export async function plottingHistory(ctx, p) {
  const visits = [];
  let parentId = p.based_on_plan_id,
    before = +new Date(p.effective_from);
  const seen = new Set([p.id]);
  while (parentId) {
    if (seen.has(parentId) || seen.size > 100)
      return fail("Invalid plan revision chain");
    seen.add(parentId);
    const [parent] =
      await ctx.db`select * from coverage_plans where id=${parentId} and assignee_profile_id=${p.assignee_profile_id} and local_month=${p.local_month} and deleted_at is null`;
    if (!parent?.signed_content)
      return fail("Previous approved plotting is unavailable");
    verifySignature(parent);
    visits.push(
      ...parent.signed_content.slots.filter(
        (/** @type {any} */ s) =>
          s.kind === "outlet_visit" &&
          localDate(s.serviceDate) >= +new Date(parent.effective_from) &&
          localDate(s.serviceDate) < before,
      ),
    );
    before = +new Date(parent.effective_from);
    parentId = parent.based_on_plan_id;
  }
  bounded(visits, "Retained visits", PLAN_ROW_LIMIT);
  for (const id of new Set(visits.map((s) => s.outletId)))
    await outletAt(ctx, id, ctx.now);
  return { from: before, slots: visits };
}

/** Roster resolves at the revision's live instant; requirements include its signed prefix.
 * @param {any} ctx @param {any} p */
export async function planPlottingContext(ctx, p) {
  const history = await plottingHistory(ctx, p);
  return {
    ...(await plottingContext(
      ctx,
      p.assignee_profile_id,
      p.local_month,
      +new Date(p.effective_from),
      {
        from: history.from,
        to: +new Date(p.effective_to),
      },
    )),
    editableFrom: manilaDate(+new Date(p.effective_from)),
    retainedSlots: history.slots,
  };
}

/** Incomplete work may be retained, but never over-frequency or invalidly spaced.
 * Complete Save/Submit/Approve share this validation, including imports and adoption.
 * @param {any} ctx @param {any} p @param {any[]} outlets @param {any[]} slots @param {boolean} [complete] */
export async function validatePlotting(
  ctx,
  p,
  outlets,
  slots,
  complete = false,
) {
  if (p.pjp_source) return; // Generated journey plans have their own publication validator.
  const context = await planPlottingContext(ctx, p);
  const roster = new Map(context.outlets.map((o) => [o.outletId, o]));
  const visits = slots
    .map((s) => (s.service_date ? civil(s) : s))
    .filter((s) => s.kind === "outlet_visit");
  visits.push(...context.retainedSlots);
  const counts = new Map(),
    sequences = new Set();
  for (const s of visits) {
    const instant = localDate(s.serviceDate);
    const from = localDate(context.dateFrom);
    if (instant < from || instant >= +new Date(p.effective_to))
      return fail("Slot outside plan period");
    const o = roster.get(s.outletId);
    if (!o)
      return fail(
        "A plotted store is not in this salesperson's assigned stores",
      );
    if (!outlets.some((r) => (r.outlet_id ?? r.outletId) === s.outletId))
      return fail("A plotted store is missing from the plan roster");
    if ((s.routeId ?? null) !== (o.routeId ?? null))
      fail("Store route changed; reopen the plan");
    const key = `${s.serviceDate}:${s.sequence}`;
    if (
      !Number.isSafeInteger(s.sequence) ||
      s.sequence < 1 ||
      sequences.has(key)
    )
      fail("Each day's stores need a different positive visit sequence");
    sequences.add(key);
    const dates = counts.get(s.outletId) ?? [];
    if (dates.includes(s.serviceDate))
      fail(`${o.outletCode}: a store can only be plotted once per day`);
    dates.push(s.serviceDate);
    counts.set(s.outletId, dates);
  }
  for (const o of context.outlets) {
    const dates = (counts.get(o.outletId) ?? []).sort();
    if (o.required == null) {
      if (complete)
        fail(
          `${o.outletCode}: set the store's required visit frequency before completing the plan`,
        );
      continue;
    }
    if (dates.length > o.required)
      fail(`${o.outletCode}: no more than ${o.required} visits are required`);
    for (const period of o.periods ?? []) {
      const count = dates.filter(
        (/** @type {string} */ d) => d >= period.from && d <= period.to,
      ).length;
      if (count > period.required || (complete && count < period.required))
        fail(
          `${o.outletCode}: plot ${period.required} required visits from ${period.from} to ${period.to}`,
        );
    }
    for (let i = 1; i < dates.length; i++)
      if (
        o.intervalDays != null &&
        (localDate(dates[i]) - localDate(dates[i - 1])) / DAY < o.intervalDays
      )
        fail(
          `${o.outletCode}: allow at least ${o.intervalDays} days between visits`,
        );
    if (complete && dates.length !== o.required)
      fail(
        `${o.outletCode}: plot all ${o.required} required visits before completing the plan`,
      );
  }
  return context;
}

/** Full-month plans keep their deadline; partial starts and prospective revisions remain possible.
 * @param {any} ctx @param {any} p */
export function beforeMonth(ctx, p) {
  if (!p.pjp_source && ctx.now >= +new Date(p.effective_to))
    fail("Cannot submit or approve a plan whose covered period has ended");
  const monthFrom = monthBounds(p.local_month).from;
  if (
    !p.based_on_plan_id &&
    !p.pjp_source &&
    +new Date(p.effective_from) === monthFrom &&
    ctx.now >= monthFrom
  )
    fail("Submit and approve the MCP before the covered month begins");
}

/** Used inside commercial transactions, using the actual service date (including delayed uploads).
 * @param {any} db @param {string} profileId @param {string} day */
export async function requireApprovedMcp(db, profileId, day) {
  const at = localDate(day),
    month = day.slice(0, 7);
  const [p] =
    await db`select * from coverage_plans where assignee_profile_id=${uuid(profileId)} and local_month=${month}
    and status in ('approved','active','superseded') and approval_signature is not null and content_hash is not null and signed_content is not null
    and effective_from<=${new Date(at)} and coalesce(active_through,effective_to)>${new Date(at)} and deleted_at is null limit 1 for share`;
  if (!p)
    throw new ApiError(
      "mcp_required",
      422,
      "An approved MCP is required for this salesperson and covered month",
    );
  verifySignature(p);
  return p.id;
}
