import { AsyncLocalStorage } from "node:async_hooks";
import { ambient } from "@sunpride/db/client";
import { capabilitiesFor } from "./capabilities.js";
import { forbidden, unauthenticated } from "./errors.js";
import { isUuid } from "./util.js";

/** Upload-only authority exists only while executing ONE authenticated saved operation.
 * It is never attached to a bearer, ordinary request, read or new phone registration.
 * @type {AsyncLocalStorage<{db:any, actor:any, device:any, cutoff:any}>} */
const saved = new AsyncLocalStorage();

/** @param {any} db @param {any} actor @param {string} [deviceId] */
export function savedPhoneAuthority(db, actor, deviceId) {
  const current = saved.getStore();
  return current &&
    ambient(db) === current.db &&
    current.actor === actor &&
    (!deviceId || current.device.id === deviceId)
    ? current
    : null;
}

/** Look up the restricted recording interval. This is NOT authentication: the caller
 * must still prove possession of the bound phone key with the ordinary fresh P-256 proof.
 * No password, session/access credential, read permission or new binding is issued.
 * @param {import('./context.js').Ctx} ctx */
export async function savedPhoneIdentity(ctx) {
  // The USB counterexample accepts an after-withdrawal capture when the phone's
  // wall clock trails the office clock. Until recording-time provenance is solved,
  // this candidate must not grant withdrawal-time authority in a shipped service.
  // Keep the experiment reproducible only on this issue's private lane databases.
  if (ctx.env.SP419_RECOVERY_PROOF_ONLY !== "1") throw unauthenticated();
  const [database] = await ctx.db`select current_database() as name`;
  if (!/^sunpride_lane_sp419(?:_t[a-f0-9]{12})?$/.test(database.name))
    throw unauthenticated();
  const id = ctx.body?.deviceId;
  if (!isUuid(id)) throw unauthenticated();
  const [row] = await ctx.db`select c.* from phone_upload_cutoffs c
    join registered_devices d on d.id=c.device_id
    where c.device_id=${id}
      and d.profile_id=c.profile_id and d.key_id=c.key_id and d.credential_id=c.credential_id
      and d.bound_subject=c.user_id::text and d.public_key_spki=c.public_key_spki
    order by c.cutoff_at desc limit 1`;
  if (!row || ctx.body.app !== row.app) throw unauthenticated();
  const actor = {
    ...row.actor,
    capabilities: new Set(capabilitiesFor(row.actor.role)),
  };
  const device = {
    id: row.device_id,
    profile_id: row.profile_id,
    app: row.app,
    key_id: row.key_id,
    public_key_spki: row.public_key_spki,
    credential_id: row.credential_id,
    bound_subject: row.user_id,
    org_unit_id: actor.orgUnitId,
  };
  return { actor, device, cutoff: row };
}

/** @param {any} db @param {any} identity @param {any} op @param {(authority:any)=>Promise<any>} run */
export async function withSavedPhoneOperation(db, identity, op, run) {
  // Read the interval from the office, never a phone-supplied cutoff or role.
  const [c] =
    await db`select * from phone_upload_cutoffs where device_id=${identity.device.id}
    and user_id=${identity.actor.userId} and eligible_from<=${new Date(op.clientTime)}
    and cutoff_at>${new Date(op.clientTime)} order by cutoff_at limit 1 for share`;
  if (
    !c ||
    (op.payload.deviceTime !== undefined &&
      op.payload.deviceTime !== op.clientTime)
  )
    throw forbidden(
      "This work was saved after access ended",
      "work_after_cutoff",
    );
  const [d] =
    await db`select * from registered_devices where id=${c.device_id} for share`;
  const [p] =
    await db`select p.*,u.disabled_at from profiles p join users u on u.id=p.user_id
    where p.id=${c.profile_id} for share of p,u`;
  if (
    !d ||
    !p ||
    p.user_id !== c.user_id ||
    d.profile_id !== c.profile_id ||
    d.key_id !== c.key_id ||
    d.public_key_spki !== c.public_key_spki ||
    d.bound_subject !== c.user_id ||
    d.credential_id !== c.credential_id
  )
    throw forbidden(
      "Saved work belongs to another phone",
      "device_unavailable",
    );
  const actor = {
    ...c.actor,
    capabilities: new Set(capabilitiesFor(c.actor.role)),
  };
  // Keep assignment and org checks. Only the current employment/phone status is
  // replaced by its frozen authorization; targets, pricing, stock and cash stay live.
  const assignments =
    await db`select id from employee_assignments where profile_id=${c.profile_id}
    and role=${actor.role} and org_unit_id=${actor.orgUnitId} and deleted_at is null
    and effective_from<=${new Date(op.clientTime)} and (effective_to is null or effective_to>${new Date(op.clientTime)})`;
  const units =
    await db`select id from org_units where id=${actor.orgUnitId} and status='active' and deleted_at is null`;
  if (assignments.length !== 1 || !units.length)
    throw forbidden("Saved work is outside its assignment", "out_of_scope");
  const authority = {
    db: ambient(db),
    actor,
    device: { ...d, org_unit_id: actor.orgUnitId },
    cutoff: c,
  };
  return saved.run(authority, () => run(authority));
}
