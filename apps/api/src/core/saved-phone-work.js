import { AsyncLocalStorage } from "node:async_hooks";
import { ambient } from "@sunpride/db/client";
import { capabilitiesFor } from "./capabilities.js";
import { forbidden, unauthenticated } from "./errors.js";
import { canonicalJson, isUuid, sha256Hex } from "./util.js";

/** Upload-only authority exists only while executing ONE authenticated saved operation.
 * It is never attached to a bearer, ordinary request, read or new phone registration.
 * @type {AsyncLocalStorage<{db:any, actor:any, device:any, cutoff:any, reviewer:any}>} */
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

/** Employment lookup exception for this exact office-approved subject only.
 * @param {any} db @param {string} profileId */
export function savedPhoneEmployment(db, profileId) {
  const current = saved.getStore();
  return current &&
    ambient(db) === current.db &&
    current.actor.profileId === profileId
    ? current
    : null;
}

/** Inventory records the active office approver, not an inactive ex-employee.
 * This seam is available only inside the exact reviewed operation's transaction.
 * @param {any} db @param {{userId:string|null,profileId:string|null}} original */
export function savedPhonePostingActor(db, original) {
  const current = saved.getStore();
  return current &&
    ambient(db) === current.db &&
    current.actor.userId === original.userId &&
    current.actor.profileId === original.profileId
    ? current.reviewer
    : null;
}

/** Look up the restricted recording interval. This is NOT authentication: the caller
 * must still prove possession of the bound phone key with the ordinary fresh P-256 proof.
 * No password, session/access credential, read permission or new binding is issued.
 * @param {import('./context.js').Ctx} ctx */
export async function savedPhoneIdentity(ctx) {
  // Intake is not posting authority. Unknown timing always waits for an office
  // decision; the phone's old clock never authorizes a business write.
  const id = ctx.body?.deviceId;
  if (!isUuid(id)) throw unauthenticated();
  const find = () => ctx.db`select c.* from phone_upload_cutoffs c
    join registered_devices d on d.id=c.device_id
    where c.device_id=${id}
      and d.profile_id=c.profile_id and d.key_id=c.key_id and d.credential_id=c.credential_id
      and d.bound_subject=c.user_id::text and d.public_key_spki=c.public_key_spki
    order by c.cutoff_at desc limit 1`;
  let [row] = await find();
  if (!row) {
    await ctx.db`select keep_unrecorded_phone_cutoff(${id}::uuid)`;
    [row] = await find();
  }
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

/** Only an office-observed exact operation from the same key, access interval and
 * unchanged authority can establish an earlier save. Phone observations alone cannot.
 * @param {any} db @param {any} identity @param {any} op */
export async function phoneSaveWitness(db, identity, op) {
  const digest = sha256Hex(
    canonicalJson({
      opType: op.opType,
      payload: op.payload,
      clientTime: op.clientTime,
      dependsOn: op.dependsOn,
    }),
  );
  const [witness] =
    await db`select w.* from phone_save_witnesses w join phone_upload_cutoffs c on c.device_id=w.device_id
    where c.id=${identity.cutoff.id} and w.client_op_id=${op.clientOpId} and w.payload_hash=${digest} and w.key_id=c.key_id
      and w.received_at>=c.eligible_from and w.received_at<c.cutoff_at
      and w.actor->>'userId'=c.actor->>'userId' and w.actor->>'profileId'=c.actor->>'profileId'
      and w.actor->>'role'=c.actor->>'role' and w.actor->>'orgUnitId' is not distinct from c.actor->>'orgUnitId'
      and w.actor->>'scopeEpoch' is not distinct from c.actor->>'scopeEpoch'
      and w.actor->'selling' is not distinct from c.actor->'selling'`;
  return witness ?? null;
}

/** @param {any} db @param {any} identity @param {any} op @param {(authority:any)=>Promise<any>} run */
export async function withSavedPhoneOperation(db, identity, op, run) {
  const [review] =
    await db`select * from phone_work_reviews where id=${identity.reviewId ?? null}
    and device_id=${identity.device.id} and client_op_id=${op.clientOpId} and status='pending' for update`;
  if (
    !review ||
    !identity.reviewer ||
    canonicalJson(review.operation) !==
      canonicalJson(identity.originalOperation ?? op)
  )
    throw forbidden("Choose the received work in the office first");
  const cutoffId = review.cutoff_id;
  const [c] =
    await db`select * from phone_upload_cutoffs where id=${cutoffId} for share`;
  if (!c || c.user_id !== identity.actor.userId) throw forbidden();
  // Reconcile the assignment that actually existed at withdrawal, not an unproved phone date.
  const assignmentAt = new Date(new Date(c.cutoff_at).getTime() - 1);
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
    and effective_from<=${assignmentAt} and (effective_to is null or effective_to>${assignmentAt})`;
  const units =
    await db`select id from org_units where id=${actor.orgUnitId} and status='active' and deleted_at is null`;
  if (assignments.length !== 1 || !units.length)
    throw forbidden("Saved work is outside its assignment", "out_of_scope");
  const authority = {
    db: ambient(db),
    actor,
    device: { ...d, org_unit_id: actor.orgUnitId },
    cutoff: c,
    reviewer: identity.reviewer,
  };
  return saved.run(authority, () => run(authority));
}
