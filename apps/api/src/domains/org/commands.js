import { employeeIdentity } from "./employee-id.js";
import { optionalReason } from "../../core/reason.js";
import { teamAt, teamSupervisor } from "./teams.js";
import { saveCoverage } from "./territory-coverage.js";
import {
  requireCapability,
  requireNationalScope,
  ASSIGNABLE_ROLES,
} from "../../core/capabilities.js";
import { ApiError } from "../../core/errors.js";
import { manilaBusinessDate } from "../../core/docnum.js";
import {
  activeAt,
  code,
  dto,
  get,
  history,
  insert,
  instant,
  integer,
  ms,
  overlaps,
  replaceInterval,
  required,
  rule,
  update,
  uuid,
} from "./model.js";
import {
  outletOwnerUnit,
  personAt,
  subtree,
  territoryOwnerUnit,
  topology,
} from "./scope.js";
import { access } from "./readers.js";
import { writeAudit } from "./audit.js";
import { APP_MODES, appModesFor, appModeRoleChange } from "../van/selling.js";

/** @typedef {import('./model.js').Ctx} Ctx */
/** @typedef {import('./model.js').Row} Row */
/** @param {Ctx} c @param {string} id @param {number} at @param {number} [to] */
export async function activeUnit(c, id, at, to = Infinity) {
  const unit = await get(c.db, "org_units", id);
  if (
    !activeAt(unit, at) ||
    unit.status !== "active" ||
    (ms(unit.effective_to) ?? Infinity) < to
  )
    rule("Branch does not cover effective interval");
  return unit;
}
/** @param {Ctx} c @param {string} childType @param {string} parentId @param {number} at @param {number} [to] */
async function parentFor(c, childType, parentId, at, to) {
  const parent = await activeUnit(c, parentId, at, to);
  const [child] =
    await c.db`select * from org_unit_types where code=${childType} and organization_id='sunpride' and active`;
  const [type] =
    await c.db`select * from org_unit_types where code=${parent.type_code} and organization_id='sunpride' and active`;
  if (!child || !type || child.level <= type.level)
    rule("Invalid parent level");
  return parent;
}
/** @param {Ctx} c @param {'create'|'edit'|'reparent'|'deactivate'} action @param {Row} b */
export async function orgCommand(c, action, b) {
  const at = action === "deactivate" ? b.effectiveTo : b.effectiveFrom;
  if (action !== "edit") instant(at, c.now);
  const actor = await requireCapability(
    c,
    "admin.manage",
    action === "create" ? uuid(b.parentId) : uuid(b.unitId),
  );
  const reason = optionalReason(b.reason, "Reason");
  if (action === "create") {
    await parentFor(c, b.typeCode, b.parentId, at);
    const row = await insert(c.db, "org_units", {
      organization_id: "sunpride",
      code: code(b.code),
      name: required(b.name, "Name", 200),
      type_code: b.typeCode,
      parent_id: at <= c.now ? b.parentId : null,
      status: "active",
      effective_from: instant(at),
    });
    await insert(c.db, "org_unit_parent_edges", {
      unit_id: row.id,
      parent_id: b.parentId,
      effective_from: instant(at),
      actor_subject: actor.subject,
      reason,
    });
    await topology(c.db, at);
    return row.id;
  }
  const unit = await get(c.db, "org_units", b.unitId);
  if (action === "edit") {
    await update(c.db, "org_units", unit.id, {
      name: required(b.name, "Name", 200),
    });
    return null;
  }
  if (
    unit.code === "SUNPRIDE" ||
    unit.status !== "active" ||
    ms(unit.effective_from) >= at
  )
    rule("This organization entry cannot be changed");
  if (action === "reparent") {
    await requireCapability(c, "admin.manage", uuid(b.parentId));
    await parentFor(
      c,
      unit.type_code,
      b.parentId,
      at,
      ms(unit.effective_to) ?? undefined,
    );
    if ((await subtree(c.db, unit.id, at)).includes(b.parentId))
      rule("Organization cycle");
    const edges = await history(
      c.db,
      "org_unit_parent_edges",
      "unit_id",
      unit.id,
    );
    if (!edges.length && unit.parent_id)
      await insert(c.db, "org_unit_parent_edges", {
        unit_id: unit.id,
        parent_id: unit.parent_id,
        effective_from: unit.effective_from,
        effective_to: instant(at),
        actor_subject: "system:backfill",
        reason: "legacy projection",
      });
    await replaceInterval(
      c.db,
      "org_unit_parent_edges",
      "unit_id",
      unit.id,
      at,
      { parent_id: b.parentId, actor_subject: actor.subject, reason },
    );
    await topology(c.db, at);
  } else {
    const tree = await topology(c.db, at);
    if (tree.some((u) => u.parent_id === unit.id))
      rule("This organization entry has active children");
    const dependent =
      await c.db`select id from org_unit_parent_edges where parent_id=${unit.id} and deleted_at is null and (effective_to is null or effective_to>${instant(at)}) limit 1`;
    if (dependent.length)
      rule("This organization entry has dependent child intervals");
    const people =
      await c.db`select id from employee_assignments where org_unit_id=${unit.id} and deleted_at is null and (effective_to is null or effective_to>${instant(at)}) limit 1`;
    if (people.length)
      rule("Reassign people before retiring this organization entry");
    await update(c.db, "org_units", unit.id, { effective_to: instant(at) });
    await c.db`update org_unit_parent_edges set effective_to=${instant(at)} where unit_id=${unit.id} and (effective_to is null or effective_to>${instant(at)})`;
  }
  return null;
}

/** A staff phone number: digits with an optional leading +, spaces, dashes and brackets; blank clears it. @param {any} value */
export function phoneNumber(value) {
  if (value === null || (typeof value === "string" && !value.trim()))
    return null;
  const text = required(value, "Phone number", 25);
  if (!/^\+?[0-9][0-9 ()-]{5,24}$/.test(text))
    rule("Enter the phone number with digits only, for example 0917 123 4567");
  return text;
}

/** Single audited history path for assignments and invitations. @param {Ctx} c @param {Row} b */
export async function assignPerson(c, b) {
  const target = await access(c, "people", uuid(b.profileId), "admin.manage");
  const actor = /** @type {NonNullable<Ctx['actor']>} */ (c.actor);
  const role = b.role ?? target.role;
  if (target.role === "super_admin" || role === "super_admin")
    rule("Bootstrap super admin cannot be changed");
  if (!ASSIGNABLE_ROLES.includes(role)) rule("Invalid app role");
  if (
    (target.role === "admin" || role === "admin") &&
    actor.role !== "super_admin"
  )
    throw new ApiError(
      "forbidden",
      403,
      "Only the super admin can manage administrators",
    );
  const requestedFrom = b.effectiveFrom;
  if (requestedFrom !== undefined) instant(requestedFrom, c.now);
  const unitId = b.orgUnitId ?? target.org_unit_id;
  // WEB-020: branch and role changes need an explanation; other edits keep optional reasons.
  if (
    (unitId !== target.org_unit_id || role !== target.role) &&
    (typeof b.reason !== "string" || !b.reason.trim())
  )
    rule("Reason required", "reason_required");
  const reason = optionalReason(b.reason, "Reason");
  if (unitId) {
    await requireCapability(c, "admin.manage", uuid(unitId));
    await activeUnit(
      c,
      unitId,
      requestedFrom ?? c.now,
      b.effectiveTo ?? Infinity,
    );
  }
  if (
    b.positionId &&
    b.positionId !== target.position_id &&
    !(await get(c.db, "positions", b.positionId)).active
  )
    rule("Unknown or inactive position");
  if (b.supervisorId) {
    let cursor = b.supervisorId;
    const seen = new Set([target.id]);
    for (let i = 0; cursor && i < 500; i++) {
      if (seen.has(cursor)) rule("Supervisor cycle");
      seen.add(cursor);
      const supervisor = await personAt(
        c.db,
        await get(c.db, "profiles", cursor),
      );
      if (supervisor.status !== "active" || !supervisor.org_unit_id || !unitId)
        rule("Invalid supervisor");
      await requireCapability(c, "admin.manage", supervisor.org_unit_id);
      if (!(await subtree(c.db, supervisor.org_unit_id)).includes(unitId))
        rule("Supervisor outside employee hierarchy");
      const [next] =
        await c.db`select id from profiles where auth_subject=${supervisor.supervisor_subject ?? ""}`;
      cursor = next?.id;
    }
    if (cursor) rule("Supervisor chain too long");
  }
  // IP-INT2: the office keeps a phone number for staff (blank clears it).
  const phone = b.phone === undefined ? undefined : phoneNumber(b.phone);
  const employeeCode = await employeeIdentity(c.db, { ...b, role }, target);
  const rows = await history(
    c.db,
    "employee_assignments",
    "profile_id",
    target.id,
  );
  const from =
    requestedFrom ??
    Math.max(
      c.now,
      ...rows
        .filter((r) => ms(r.effective_from) <= c.now)
        .map((r) => (ms(r.effective_from) ?? 0) + 1),
    );
  if (b.effectiveTo !== undefined) {
    instant(b.effectiveTo, c.now);
    if (b.effectiveTo <= from) rule("Invalid effective interval");
  }
  const current = rows.find((r) => activeAt(r, from));
  const supervisorId = b.supervisorId ?? current?.supervisor_id ?? null;
  await replaceInterval(
    c.db,
    "employee_assignments",
    "profile_id",
    target.id,
    from,
    {
      org_unit_id: unitId,
      role,
      position_id: b.positionId ?? target.position_id,
      supervisor_id: supervisorId,
      actor_subject: actor.subject,
      reason,
      effective_to: b.effectiveTo === undefined ? null : instant(b.effectiveTo),
    },
  );
  const supervisor = supervisorId
    ? await get(c.db, "profiles", supervisorId)
    : null;
  /** @type {Row} */ const projection = {
    employee_code: employeeCode,
    scope_epoch: Number(target.scope_epoch) + 1,
    ...(phone === undefined ? {} : { phone }),
  };
  if (requestedFrom === undefined || from <= c.now)
    Object.assign(projection, {
      role,
      org_unit_id: unitId,
      position_id: b.positionId ?? target.position_id,
      supervisor_subject: supervisor?.auth_subject,
      effective_from: instant(from),
      ...appModeRoleChange(target, role),
    });
  await update(c.db, "profiles", target.id, projection);
  return null;
}

/** SP-0191: Setup > People "Selling" switch. Admin-only (admin.manage, checked by the command wrapper, which also
 * audits). Only a Sales person can have it on; switching it either way makes their phone refresh (scope_epoch).
 * @param {Ctx} c @param {Row} b */
export async function setSelling(c, b) {
  const target = await access(c, "people", uuid(b.profileId), "admin.manage");
  const actor = /** @type {NonNullable<Ctx['actor']>} */ (c.actor);
  if (typeof b.selling !== "boolean") rule("Choose on or off for Selling");
  if (target.id === actor.profileId)
    throw new ApiError(
      "forbidden",
      403,
      "Ask another administrator to change your own selling",
    );
  if (b.selling && (target.role !== "sales" || target.status !== "active"))
    rule("Only an active Sales person can sell from the truck");
  // The wrapper writes the audit row from the reason; give it plain words when none was sent.
  b.reason = b.reason
    ? optionalReason(b.reason, "Reason")
    : b.selling
      ? "Selling switched on"
      : "Selling switched off";
  const previous = appModesFor(target);
  const modes = b.selling
    ? previous.length === 1
      ? [/** @type {const} */ ("selling")]
      : APP_MODES.filter((m) => m === "selling" || previous.includes(m))
    : previous.filter((m) => m !== "selling");
  if (!modes.length) modes.push("visits");
  const mode =
    b.selling && previous.length === 1
      ? "selling"
      : modes.includes(target.app_mode)
        ? target.app_mode
        : modes[0];
  const [row] =
    await c.db`update profiles set selling=${b.selling},app_mode=${mode},app_modes=${c.db.array(modes, "TEXT")},scope_epoch=scope_epoch+1,updated_at=now() where id=${target.id} returning selling`;
  return { profileId: target.id, selling: row.selling };
}

/** SP-0194: plain names of the Field app modes (Setup > People > App mode). */
export const APP_MODE_LABELS = /** @type {const} */ ({
  mapping: "Customer mapping",
  visits: "Field visits",
  selling: "Truck selling",
});
export const APP_MODE_BULK_MAX = 200;

/** Setup > People "App mode": a nonempty modes set for one person or up to 200 people.
 * Legacy {mode} requests still replace the set with a single mode. Admin-only, active people only;
 * Truck selling is Sales-only; the owner keeps every mode; nobody changes their own permissions.
 * Keeps Selling aligned with the enabled set and bumps scope_epoch. All or nothing.
 * @param {Ctx} c @param {Row} b */
export async function setAppMode(c, b) {
  const actor = /** @type {NonNullable<Ctx['actor']>} */ (c.actor);
  if (b.modes !== undefined && b.mode !== undefined)
    rule("Choose modes or a single mode, not both");
  const requested = b.modes === undefined ? [b.mode] : b.modes;
  if (
    !Array.isArray(requested) ||
    !requested.length ||
    requested.length > APP_MODES.length ||
    requested.some((m) => !APP_MODES.includes(m)) ||
    new Set(requested).size !== requested.length
  )
    rule(
      "Choose one or more of Customer mapping, Field visits or Truck selling",
    );
  const modes = APP_MODES.filter((m) => requested.includes(m));
  const bulk = b.profileIds !== undefined;
  if (bulk && b.profileId !== undefined)
    rule("Choose one person or a list of people");
  const ids = bulk ? b.profileIds : [b.profileId];
  if (!Array.isArray(ids) || !ids.length || ids.length > APP_MODE_BULK_MAX)
    rule(`Choose 1 to ${APP_MODE_BULK_MAX} people`);
  if (new Set(ids).size !== ids.length) rule("Each person can be chosen once");
  /** @type {Row[]} */ const targets = [];
  for (const id of ids)
    targets.push(await access(c, "people", uuid(id), "admin.manage"));
  for (const target of targets) {
    const who = target.name?.trim() || target.email || "this person";
    if (target.id === actor.profileId)
      throw new ApiError(
        "forbidden",
        403,
        "Ask another administrator to change your own app mode",
      );
    if (target.role === "super_admin")
      rule(`${who} is the owner and already has every app mode`);
    if (target.status !== "active")
      rule(`${who} is not active, so their app mode cannot change`);
    if (modes.includes("selling") && target.role !== "sales")
      rule(`Only Sales people can use Truck selling (${who})`);
  }
  const label = modes.map((m) => APP_MODE_LABELS[m]).join(", ");
  b.reason = b.reason
    ? optionalReason(b.reason, "Reason")
    : bulk
      ? `App mode set to ${label} for ${targets.length} ${targets.length === 1 ? "person" : "people"}`
      : `App mode set to ${label}`;
  /** @type {{profileId: string, appMode: string, appModes: string[], selling: boolean}[]} */
  const people = [];
  for (const target of targets) {
    const mode = modes.includes(target.app_mode) ? target.app_mode : modes[0];
    const [row] =
      await c.db`update profiles set app_mode=${mode},app_modes=${c.db.array(modes, "TEXT")},selling=${modes.includes("selling")},scope_epoch=scope_epoch+1,updated_at=now() where id=${target.id} returning id,app_mode,app_modes,selling`;
    // The wrapper audits a single change against the person; a bulk change gets one row per person here too.
    if (bulk)
      await writeAudit(c.db, {
        subject: actor.subject,
        action: "people.app-mode",
        entityType: "people",
        entityId: target.id,
        details: `App mode set to ${label}`,
      });
    people.push({
      profileId: row.id,
      appMode: row.app_mode,
      appModes: row.app_modes,
      selling: row.selling,
    });
  }
  return bulk
    ? { ...(b.modes === undefined ? { mode: b.mode } : {}), modes, people }
    : people[0];
}

/** @param {Ctx} c @param {'invite'|'revoke'} action @param {Row} b */
export async function invitationCommand(c, action, b) {
  const actor = await requireNationalScope(c, ["admin"]);
  if (action === "revoke") {
    const invite = await get(c.db, "access_invitations", uuid(b.invitationId));
    if (
      invite.role === "super_admin" ||
      (invite.role === "admin" && actor.role !== "super_admin")
    )
      rule("Cannot revoke this invitation");
    const [person] =
      await c.db`select * from profiles where lower(email)=${String(invite.email).toLowerCase()}`;
    if (
      person?.role === "super_admin" ||
      (person?.role === "admin" && actor.role !== "super_admin")
    )
      rule("Cannot revoke this person");
    await update(c.db, "access_invitations", invite.id, { status: "revoked" });
    if (person) {
      await update(c.db, "profiles", person.id, {
        status: "disabled",
        scope_epoch: Number(person.scope_epoch) + 1,
      });
      await c.db`update sessions set revoked_at=now() where user_id=${person.user_id} and revoked_at is null`;
    }
    return null;
  }
  const email = required(b.email, "Email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) rule("Enter a valid email");
  if (
    (c.env.BOOTSTRAP_ADMIN_EMAILS ?? "")
      .split(",")
      .some((s) => s.trim().toLowerCase() === email)
  )
    rule("Bootstrap access cannot be changed");
  if (
    !ASSIGNABLE_ROLES.includes(b.role) ||
    (b.role === "admin" && actor.role !== "super_admin")
  )
    rule("Cannot grant this role");
  if (b.orgUnitId) {
    await requireCapability(c, "admin.manage", uuid(b.orgUnitId));
    await activeUnit(c, b.orgUnitId, c.now);
  }
  if (b.positionId && !(await get(c.db, "positions", b.positionId)).active)
    rule("Unknown or inactive position");
  const [person] =
    await c.db`select * from profiles where lower(email)=${email}`;
  const [existing] =
    await c.db`select * from access_invitations where lower(email)=${email} order by invited_at desc limit 1`;
  // Add person never silently rewrites someone: a waiting invitation or a person who already has
  // access is refused in words (change them with Edit). Revoked invitations and disabled people
  // may be invited again.
  if (existing?.status === "pending")
    rule(`${email} is already invited. Find them under Invited.`);
  if (person?.status === "active")
    rule(`${email} already has access. Use Edit on their row to change it.`);
  const employeeCode = await employeeIdentity(c.db, b, person ?? null);
  if (person) {
    await assignPerson(c, {
      ...b,
      profileId: person.id,
      reason: "invitation updated",
    });
    await update(c.db, "profiles", person.id, {
      status: "active",
      name: b.name?.trim() || person.name,
    });
  }
  const values = {
    email,
    name: b.name?.trim() || null,
    employee_code: employeeCode,
    role: b.role,
    org_unit_id: b.orgUnitId,
    position_id: b.positionId,
    status: person ? "accepted" : "pending",
    invited_by: actor.subject,
    invited_at: new Date(c.now),
    email_state: "not_sent",
    email_attempted_at: null,
    profile_id: person?.id,
    accepted_at: person ? new Date(c.now) : null,
  };
  return (
    existing
      ? await update(c.db, "access_invitations", existing.id, values)
      : await insert(c.db, "access_invitations", values)
  ).id;
}

/** @param {Ctx} c @param {string} profileId @param {string} owner @param {number} from @param {number} [to] @param {string} [capability] */
async function personWindow(
  c,
  profileId,
  owner,
  from,
  to = Infinity,
  capability = "route.manage",
) {
  const person = await personAt(
    c.db,
    await get(c.db, "profiles", profileId),
    from,
  );
  if (person.status !== "active") rule("Person is not active");
  // Loosened (jc): any active person may be added, whichever branch they belong to (the
  // "Person outside owner hierarchy" rule is gone). The caller's own permission still counts.
  void owner;
  await requireCapability(c, capability, person.org_unit_id ?? undefined);
  const rows = await history(
    c.db,
    "employee_assignments",
    "profile_id",
    profileId,
  );
  if (
    rows.some((r) => ms(r.effective_from) > from && ms(r.effective_from) < to)
  )
    rule("Future employee assignment needs revalidation");
  return person;
}

/** @param {Ctx} c @param {string} action @param {Row} b */
export async function teamCommand(c, action, b) {
  const from =
    action === "removeMember" || action === "deactivate"
      ? b.effectiveTo
      : b.effectiveFrom;
  if (action !== "edit") instant(from, c.now);
  const actor = await requireCapability(
    c,
    "admin.manage",
    action === "create" ? uuid(b.orgUnitId) : undefined,
  );
  const reason = optionalReason(b.reason, "Reason");
  if (action === "create") {
    await activeUnit(c, b.orgUnitId, from);
    await teamSupervisor(c, b.supervisorProfileId, b.orgUnitId, from, Infinity);
    const team = await insert(c.db, "teams", {
      code: code(b.code),
      name: required(b.name, "Name", 200),
      org_unit_id: b.orgUnitId,
      status: "active",
      supervisor_profile_id: b.supervisorProfileId,
      effective_from: instant(from),
      created_by: actor.subject,
    });
    await insert(c.db, "team_versions", {
      team_id: team.id,
      name: team.name,
      supervisor_profile_id: b.supervisorProfileId,
      effective_from: team.effective_from,
      actor_subject: actor.subject,
      reason,
    });
    return team.id;
  }
  const team = await access(c, "teams", uuid(b.teamId), "admin.manage");
  if (action === "edit") {
    const at = b.effectiveFrom ?? Math.max(c.now, ms(team.effective_from));
    instant(at, c.now);
    if (!activeAt(team, at) || team.status !== "active")
      rule("Team not active at effective time");
    const current = await teamAt(c.db, team, at);
    const supervisor =
      b.supervisorProfileId === undefined
        ? current.supervisor_profile_id
        : b.supervisorProfileId;
    await teamSupervisor(
      c,
      supervisor,
      team.org_unit_id,
      at,
      ms(team.effective_to) ?? Infinity,
    );
    const versions = await history(c.db, "team_versions", "team_id", team.id);
    if (!versions.length && ms(team.effective_from) < at)
      await insert(c.db, "team_versions", {
        team_id: team.id,
        name: team.name,
        supervisor_profile_id: team.supervisor_profile_id,
        effective_from: team.effective_from,
        effective_to: instant(at),
        actor_subject: team.created_by,
        reason: "Existing team",
      });
    // Keep same-date corrections as zero-length audited rows instead of deleting history.
    const sameStart = versions.find(
      (v) =>
        !v.deleted_at &&
        ms(v.effective_from) === at &&
        ms(v.effective_to) !== at,
    );
    if (sameStart)
      await update(c.db, "team_versions", sameStart.id, {
        effective_to: instant(at),
      });
    await replaceInterval(c.db, "team_versions", "team_id", team.id, at, {
      name: required(b.name, "Name", 200),
      supervisor_profile_id: supervisor,
      effective_to: team.effective_to,
      actor_subject: actor.subject,
      reason,
    });
    const effective = await teamAt(c.db, team, c.now);
    await update(c.db, "teams", team.id, {
      name: effective.name,
      supervisor_profile_id: effective.supervisor_profile_id,
    });
    return null;
  }
  if (!activeAt(team, from) || team.status !== "active")
    rule("Team not active at effective time");
  if (action === "deactivate") {
    for (const table of ["team_memberships", "team_versions"]) {
      const rows = await history(c.db, table, "team_id", team.id);
      for (const row of rows)
        if (overlaps(row, from))
          await update(c.db, table, row.id, {
            effective_to: instant(
              Math.max(from, ms(row.effective_from) ?? from),
            ),
          });
    }
    await update(c.db, "teams", team.id, { effective_to: instant(from) });
    return null;
  }
  await personWindow(
    c,
    uuid(b.profileId),
    team.org_unit_id,
    from,
    ms(team.effective_to) ?? Infinity,
    "admin.manage",
  );
  const members = (
    await history(c.db, "team_memberships", "team_id", team.id)
  ).filter((r) => r.profile_id === b.profileId);
  if (action === "addMember") {
    if (members.some((r) => overlaps(r, from)))
      rule("Overlapping team membership", "overlap");
    return (
      await insert(c.db, "team_memberships", {
        team_id: team.id,
        profile_id: b.profileId,
        effective_from: instant(from),
        effective_to: team.effective_to,
        actor_subject: actor.subject,
        reason,
      })
    ).id;
  }
  const row = members.find((r) => activeAt(r, from));
  if (!row || ms(row.effective_from) >= from)
    rule("No open membership at effective time");
  await update(c.db, "team_memberships", row.id, {
    effective_to: instant(from),
  });
  return null;
}

/**
 * Loosened (jc): approved plans no longer freeze route and assignment changes ("An approved
 * coverage plan locks this interval" is gone). A plan keeps its own copy of its stores and
 * routes, so its days still read correctly. assertPlansKept (SP-0222) is unchanged.
 * @param {Ctx} _c @param {string[]} _outlets @param {string[]} _routes @param {number} _from
 */
export async function assertUnlocked(_c, _outlets, _routes, _from) {}

/**
 * SP-0222: office edits to territory coverage and customer groups may add stores freely;
 * they are refused only when, AFTER the change, a store in an approved/active plan is no
 * longer in that plan's territory for the rest of the plan's dates. Call inside the write
 * transaction after the change (and coverage refresh) so a refusal rolls everything back.
 * @param {Ctx} c @param {string[]} outlets
 */
export async function assertPlansKept(c, outlets) {
  if (!outlets.length) return;
  const broken =
    await c.db`select o.name store, t.name territory, s.name salesman, p.local_month, p.effective_to
    from coverage_plans p join coverage_plan_outlets x on x.plan_id=p.id
    join outlets o on o.id=x.outlet_id
    left join territories t on t.id=x.territory_id
    left join profiles s on s.id=p.assignee_profile_id
    where p.deleted_at is null and p.status in ('approved','active') and p.effective_to>now()
      and x.territory_id is not null
      and x.outlet_id in (select value::uuid from jsonb_array_elements_text(${JSON.stringify(outlets)}::text::jsonb))
      and not (tstzrange(greatest(now(),p.effective_from),p.effective_to,'[)') <@ coalesce((
        select range_agg(tstzrange(a.effective_from,a.effective_to,'[)')) from outlet_assignments a
        where a.outlet_id=x.outlet_id and a.territory_id=x.territory_id and a.deleted_at is null
          and a.effective_to is distinct from a.effective_from),'{}'::tstzmultirange))
    order by p.effective_to desc, o.name limit 3`;
  if (!broken.length) return;
  const day = (/** @type {any} */ d) =>
    new Date(d).toLocaleDateString("en-PH", {
      timeZone: "Asia/Manila",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  const month = (/** @type {string} */ m) =>
    new Date(`${m}-15T00:00:00+08:00`).toLocaleDateString("en-PH", {
      timeZone: "Asia/Manila",
      month: "long",
      year: "numeric",
    });
  const b = broken[0];
  rule(
    `This change would take ${b.store}${broken.length > 1 ? " and other stores" : ""} out of ${b.salesman ?? "a salesman"}'s approved coverage plan for ${month(b.local_month)} (${b.territory ?? "its territory"}). Adding stores is fine. To remove or move it, make the change on or after ${day(b.effective_to)}, or revise that plan first.`,
    "plan_locked",
  );
}

/** @param {any} raw */
function boundary(raw) {
  if (!raw) return;
  if (typeof raw !== "string" || raw.length > 100000) rule("Invalid boundary");
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    rule("Invalid GeoJSON");
  }
  if (!["Polygon", "MultiPolygon", "Feature"].includes(value?.type))
    rule("Boundary must be a polygon");
}
/** @param {Ctx} c @param {string} territoryId @param {number} from @param {number} [to] @param {string} [capability] */
async function territoryWindow(
  c,
  territoryId,
  from,
  to = Infinity,
  capability = "route.manage",
) {
  const territory = await get(c.db, "territories", territoryId);
  if (
    !activeAt(territory, from) ||
    territory.status !== "active" ||
    (ms(territory.effective_to) ?? Infinity) < to
  )
    rule("Territory does not cover interval");
  const rows = await history(
    c.db,
    "territory_ownerships",
    "territory_id",
    territoryId,
  );
  let cursor = from;
  for (const r of rows.filter((r) => !r.deleted_at && overlaps(r, from, to))) {
    if (ms(r.effective_from) > cursor) rule("Territory ownership gap");
    await requireCapability(c, capability, r.org_unit_id);
    await activeUnit(
      c,
      r.org_unit_id,
      Math.max(from, ms(r.effective_from) ?? 0),
      Math.min(to, ms(r.effective_to) ?? Infinity),
    );
    cursor = Math.max(cursor, ms(r.effective_to) ?? Infinity);
  }
  if (cursor < to) rule("Territory owner does not cover interval");
  return territory;
}

/** Allocate inside the serialized org command, including inactive/deleted legacy references.
 * @param {Ctx} c */
async function allocateTerritoryCode(c) {
  const [counter] = await c.db`
    insert into territory_code_counters(organization_id,last_value)
    select 'sunpride',coalesce(max(substring(code from 3)::bigint),0)+1
    from territories where organization_id='sunpride' and code ~ '^TR[0-9]{1,18}$'
    on conflict(organization_id) do update
    set last_value=greatest(territory_code_counters.last_value+1,excluded.last_value)
    returning last_value::text`;
  return `TR${counter.last_value.padStart(6, "0")}`;
}

/** @param {Ctx} c @param {string} kind @param {string} action @param {Row} b */
export async function geographyCommand(c, kind, action, b) {
  if (
    b.effectiveFrom !== undefined &&
    b.effectiveTo !== undefined &&
    b.effectiveTo <= b.effectiveFrom
  )
    rule("Invalid effective interval");
  const isRoute = kind === "routes",
    table = isRoute ? "routes" : "territories",
    cap = isRoute ? "route.manage" : "territory.manage";
  const from =
    action === "deactivate" || action === "endSalespersonAssignment"
      ? b.effectiveTo
      : b.effectiveFrom;
  const actor = await requireCapability(c, cap);
  const reason = optionalReason(b.reason, "Reason");
  if (!isRoute && action === "create") {
    // Date-only territory starts include today in Manila, not earlier days.
    instant(from);
    const today = Date.parse(`${manilaBusinessDate(c.now)}T00:00:00+08:00`);
    if (from < today)
      rule("Choose today or a future effective date.", "not_prospective");
  } else if (action !== "edit") instant(from, c.now);
  const territoryId = isRoute ? b.territoryId : null;
  if (action === "create" || action === "duplicateTemplate") {
    if (isRoute) {
      await access(c, "territories", uuid(territoryId), cap);
      await territoryWindow(
        c,
        territoryId,
        from,
        b.effectiveTo ?? Infinity,
        cap,
      );
    } else {
      await requireCapability(c, cap, uuid(b.orgUnitId));
      await activeUnit(c, b.orgUnitId, from, b.effectiveTo ?? Infinity);
      boundary(b.boundaryGeoJson);
    }
    let template = b;
    if (action === "duplicateTemplate") {
      const original = await access(c, "routes", uuid(b.routeId), cap);
      template = {
        ...b,
        weekdayTemplate: original.weekday_template,
        cycleDays: original.cycle_days,
      };
    }
    const weekdays = template.weekdayTemplate ?? [];
    if (
      weekdays.length > 7 ||
      new Set(weekdays).size !== weekdays.length ||
      weekdays.some(
        (/** @type {number} */ d) => !Number.isInteger(d) || d < 1 || d > 7,
      )
    )
      rule("Invalid weekday template");
    if (template.cycleDays != null) integer(template.cycleDays, 1, 366);
    const row = await insert(c.db, table, {
      organization_id: "sunpride",
      code: isRoute ? code(b.code) : await allocateTerritoryCode(c),
      name: required(b.name, "Name", 200),
      status: "active",
      effective_from: instant(from),
      effective_to: b.effectiveTo == null ? null : instant(b.effectiveTo),
      created_by: actor.subject,
      ...(isRoute
        ? { weekday_template: weekdays, cycle_days: template.cycleDays }
        : { channel: b.channel, boundary_geo_json: b.boundaryGeoJson }),
    });
    await insert(c.db, isRoute ? "route_territories" : "territory_ownerships", {
      [isRoute ? "route_id" : "territory_id"]: row.id,
      [isRoute ? "territory_id" : "org_unit_id"]: isRoute
        ? territoryId
        : b.orgUnitId,
      effective_from: instant(from),
      effective_to: b.effectiveTo == null ? null : instant(b.effectiveTo),
      actor_subject: actor.subject,
      reason,
    });
    if (!isRoute) {
      await saveCoverage(c, row.id, b);
      if (b.profileId != null && b.profileId !== "")
        await saveSalespersonAssignment(
          c,
          false,
          row.id,
          { ...b, kind: "primary" },
          actor.subject,
          reason,
        );
    }
    return row.id;
  }
  const id = uuid(isRoute ? b.routeId : b.territoryId);
  const row = await access(c, kind, id, cap);
  if (action === "deactivate" && from <= ms(row.effective_from))
    rule("Invalid effective interval");
  if (action === "edit") {
    boundary(b.boundaryGeoJson);
    const values = { name: required(b.name, "Name", 200) };
    if (isRoute) {
      if (b.weekdayTemplate) {
        if (
          b.weekdayTemplate.length > 7 ||
          new Set(b.weekdayTemplate).size !== b.weekdayTemplate.length ||
          b.weekdayTemplate.some(
            (/** @type {number} */ d) => !Number.isInteger(d) || d < 1 || d > 7,
          )
        )
          rule("Invalid weekdays");
        Object.assign(values, { weekday_template: b.weekdayTemplate });
      }
      if (b.cycleDays != null)
        Object.assign(values, { cycle_days: integer(b.cycleDays, 1, 366) });
    } else
      Object.assign(values, {
        channel: b.channel ?? row.channel,
        boundary_geo_json: b.boundaryGeoJson ?? row.boundary_geo_json,
      });
    await update(c.db, table, id, values);
    if (!isRoute) await saveCoverage(c, id, b);
    return null;
  }
  if (!activeAt(row, from) || row.status !== "active")
    rule("Not active at effective time");
  if (isRoute) await assertUnlocked(c, [], [id], from);
  if (action === "move" || action === "transferOwner") {
    const dest = isRoute ? uuid(b.territoryId) : uuid(b.orgUnitId);
    const end = ms(row.effective_to) ?? Infinity;
    if (isRoute) {
      await access(c, "territories", dest, cap);
      await territoryWindow(c, dest, from, end, cap);
      const stops =
        await c.db`select id from outlet_assignments where route_id=${id} and deleted_at is null and (effective_to is null or effective_to>${instant(from)}) limit 1`;
      if (stops.length) rule("Reassign route stops before moving route");
    } else {
      await requireCapability(c, cap, dest);
      await activeUnit(c, dest, from, end);
    }
    await replaceInterval(
      c.db,
      isRoute ? "route_territories" : "territory_ownerships",
      isRoute ? "route_id" : "territory_id",
      id,
      from,
      {
        [isRoute ? "territory_id" : "org_unit_id"]: dest,
        effective_to: row.effective_to,
        actor_subject: actor.subject,
        reason,
      },
    );
    return null;
  }
  if (action === "deactivate") {
    const children = isRoute
      ? await c.db`select id from outlet_assignments where route_id=${id} and deleted_at is null and (effective_to is null or effective_to>${instant(from)}) limit 1`
      : await c.db`select id from route_territories where territory_id=${id} and deleted_at is null and (effective_to is null or effective_to>${instant(from)}) union all select id from outlet_assignments where territory_id=${id} and deleted_at is null and (effective_to is null or effective_to>${instant(from)}) limit 1`;
    if (children.length)
      rule("Active or future dependents prevent deactivation");
    await update(c.db, table, id, { effective_to: instant(from) });
    return null;
  }
  const assignmentTable = isRoute
      ? "route_salespeople"
      : "territory_salespeople",
    field = isRoute ? "route_id" : "territory_id";
  const profileId = uuid(b.profileId);
  const rows = await history(c.db, assignmentTable, field, id);
  if (action === "endSalespersonAssignment") {
    const assignment = rows.find(
      (r) =>
        !r.deleted_at &&
        (b.assignmentId
          ? r.id === b.assignmentId
          : r.profile_id === profileId) &&
        activeAt(r, from),
    );
    if (!assignment || ms(assignment.effective_from) >= from)
      rule("No open salesperson assignment");
    await personWindow(
      c,
      profileId,
      (await personAt(c.db, await get(c.db, "profiles", profileId)))
        .org_unit_id,
      from,
      from + 1,
      cap,
    );
    const replacementProfileId =
      !isRoute &&
      b.replacementProfileId != null &&
      b.replacementProfileId !== ""
        ? uuid(b.replacementProfileId, "New salesperson")
        : null;
    if (replacementProfileId === profileId)
      rule("Choose a different new salesperson.");
    if (replacementProfileId)
      await access(c, "people", replacementProfileId, cap);
    await update(c.db, assignmentTable, assignment.id, {
      effective_to: instant(from),
    });
    // The enclosing org command makes removal and replacement all-or-nothing.
    // Reuse assignment validation and retain this slot’s kind and scheduled end.
    if (replacementProfileId)
      await geographyCommand(c, kind, "assignSalesperson", {
        territoryId: id,
        profileId: replacementProfileId,
        kind: assignment.kind,
        effectiveFrom: from,
        effectiveTo: ms(assignment.effective_to) ?? undefined,
        reason,
      });
    return null;
  }
  return saveSalespersonAssignment(c, isRoute, id, b, actor.subject, reason);
}

/** Share the assignment checks without imposing a second prospective-date check on a new territory's start today.
 * @param {Ctx} c @param {boolean} isRoute @param {string} id @param {Row} b @param {string} subject @param {string} reason */
async function saveSalespersonAssignment(c, isRoute, id, b, subject, reason) {
  const from = b.effectiveFrom;
  const cap = isRoute ? "route.manage" : "territory.manage";
  const assignmentTable = isRoute
    ? "route_salespeople"
    : "territory_salespeople";
  const field = isRoute ? "route_id" : "territory_id";
  const profileId = uuid(b.profileId);
  const rows = await history(c.db, assignmentTable, field, id);
  let owner;
  if (isRoute) {
    const association = (
      await history(c.db, "route_territories", "route_id", id)
    ).find((r) => activeAt(r, from));
    if (!association) rule("Route has no territory");
    await territoryWindow(
      c,
      association.territory_id,
      from,
      b.effectiveTo ?? Infinity,
      cap,
    );
    owner = await territoryOwnerUnit(c.db, association.territory_id, from);
  } else owner = await territoryOwnerUnit(c.db, id, from);
  if (!owner) rule("Territory has no owner");
  await personWindow(c, profileId, owner, from, b.effectiveTo ?? Infinity, cap);
  if (
    rows.some(
      (r) =>
        overlaps(r, from, b.effectiveTo ?? Infinity) &&
        (r.profile_id === profileId ||
          (isRoute
            ? b.primary !== false && r.is_primary
            : b.kind !== "secondary" && r.kind !== "secondary")),
    )
  )
    rule("Overlapping salesperson assignment", "overlap");
  return (
    await insert(c.db, assignmentTable, {
      [field]: id,
      profile_id: profileId,
      ...(isRoute
        ? { is_primary: b.primary !== false }
        : { kind: b.kind ?? "primary" }),
      effective_from: instant(from),
      effective_to: b.effectiveTo == null ? null : instant(b.effectiveTo),
      actor_subject: subject,
      reason,
    })
  ).id;
}
