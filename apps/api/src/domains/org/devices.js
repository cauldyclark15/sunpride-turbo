import {
  cleanHardwareText,
  phoneModelLabel,
} from "../../core/phone-hardware.js";
import { requireCapability } from "../../core/capabilities.js";
import { queuePhoneCommand } from "../../core/phone-commands.js";
import { lockPhoneKey } from "../../core/phone-custody.js";
import { access } from "./readers.js";
import {
  dto,
  get,
  history,
  integer,
  ms,
  required,
  rule,
  update,
  uuid,
} from "./model.js";

/** @typedef {import('./model.js').Ctx} Ctx */
/** @typedef {import('./model.js').Row} Row */
const REASONS = {
  suspend: ["lost", "stolen", "suspected_compromise", "other"],
  revoke: [
    "lost",
    "stolen",
    "suspected_compromise",
    "replacement",
    "transfer",
    "decommissioned",
    "other",
  ],
  reinstate: ["found", "other"],
};
/** @param {Ctx} c @param {'suspend'|'revoke'|'reinstate'} action @param {Row} b */
export async function deviceCommand(c, action, b) {
  await requireCapability(c, "phones.manage");
  const found = await access(c, "devices", uuid(b.deviceId), "phones.manage");
  await lockPhoneKey(c.db, found.key_id);
  await c.db`select pg_advisory_xact_lock(hashtext(${`device-person:${found.profile_id}`}))`;
  const device = await access(c, "devices", found.id, "phones.manage");
  await access(c, "people", device.profile_id, "phones.manage");
  if (!REASONS[action].includes(b.reason)) rule("Choose a reason code");
  if (
    device.status === "revoked" ||
    (action === "reinstate" && device.status !== "suspended") ||
    (action === "suspend" && device.status !== "active")
  )
    rule("Invalid phone status transition");
  // F-007: ordinary admin routes must not bypass the recovery hold.
  if (
    action === "reinstate" &&
    (
      await c.db`select 1 from device_controls where device_id=${device.id} and status='pending' limit 1`
    ).length
  )
    rule(
      "Finish the pending recovery or handover before reinstating this phone",
    );
  if (action === "reinstate") {
    const person = await access(
      c,
      "people",
      device.profile_id,
      "phones.manage",
    );
    await replacePhones(c, person, device.app, device.id);
  }
  await update(c.db, "registered_devices", device.id, {
    status:
      action === "suspend"
        ? "suspended"
        : action === "revoke"
          ? "revoked"
          : "active",
  });
  if (action === "revoke")
    await c.db`update sessions set revoked_at=now() where user_id=(select user_id from profiles where id=${device.profile_id}) and device_key_id=${device.key_id} and revoked_at is null`;
  if (action === "suspend")
    // VAN-086: a pause is not a sign-out. The phone's short-lived access ends now, and every refresh answers
    // 403 device_suspended ("This phone is paused") until the phone is reinstated; the session and the work kept
    // on the phone stay, so a reinstated phone carries on without a new sign-in.
    await c.db`delete from access_tokens where session_id in (select id from sessions where user_id=(select user_id from profiles where id=${device.profile_id}) and device_key_id=${device.key_id} and revoked_at is null)`;
  if (action !== "reinstate")
    await c.db`update device_challenges set consumed_at=now() where device_id=${device.id} and consumed_at is null`;
  return null;
}
/** Revoke this person's older registrations for this app, without deleting their work/history.
 * Caller owns the transaction and the device-person lock. @param {Ctx} c @param {Row} person
 * @param {string} app @param {string|null} [exceptId] */
async function replacePhones(c, person, app, exceptId = null) {
  const old =
    await c.db`select id,key_id,profile_id,app from registered_devices where profile_id=${person.id}
    and app=${app} and status<>'revoked' and (${exceptId}::uuid is null or id<>${exceptId}) order by id for update`;
  for (const d of old) {
    await access(c, "devices", d.id, "phones.manage");
    await queuePhoneCommand(
      c.db,
      d,
      "remove",
      c.actor?.subject ?? "system:phone",
    );
    await c.db`update sessions set revoked_at=now() where user_id=${person.user_id} and app=${app}
      and device_key_id=${d.key_id} and revoked_at is null`;
    await c.db`update device_challenges set consumed_at=now() where device_id=${d.id} and consumed_at is null`;
    await c.db`insert into audit_logs(subject,action,entity_type,entity_id,details)
      values(${c.actor?.subject},'device.revoked','device',${d.id},${JSON.stringify({ reason: "replacement" })})`;
  }
}

/** Office registration also replaces older phones for the same app; binding still proves possession.
 * @param {Ctx} c @param {Row} b */
export async function registerDevice(c, b) {
  const person = await access(c, "people", uuid(b.profileId), "phones.manage");
  if (person.status !== "active" || !person.org_unit_id)
    rule("Choose an active assigned person");
  if (!["field-android", "van-android", "field-ios"].includes(b.app))
    rule("Choose a phone app");

  const unknownPhone =
    "This phone is not known yet. On the phone tap Check again, then it appears in the list above.";
  const supplied = b.phoneCode ?? b.publicKeySpki;
  if (typeof supplied !== "string" || !supplied.trim() || supplied.length > 512)
    rule(unknownPhone);
  let publicKey = supplied.replace(/\s+/g, "");
  let requestId = null;
  if (/^[a-f0-9]{16}$/i.test(publicKey)) {
    const matches =
      await c.db`select id,public_key_spki from phone_registration_requests
      where profile_id=${person.id} and app=${b.app} and status='waiting'
      and left(key_id,16)=${publicKey.toLowerCase()} limit 2`;
    if (!matches.length) rule(unknownPhone);
    if (matches.length !== 1)
      rule(
        "More than one phone matches. Choose the phone from the waiting list above.",
      );
    publicKey = matches[0].public_key_spki;
    requestId = matches[0].id;
  }
  const bytes = Buffer.from(publicKey, "base64");
  if (bytes.toString("base64") !== publicKey || bytes.length > 256)
    rule(unknownPhone);
  try {
    await crypto.subtle.importKey(
      "spki",
      bytes,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
  } catch {
    rule(unknownPhone);
  }
  const keyId = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  const label = typeof b.inventoryTag === "string" ? b.inventoryTag.trim() : "";
  const tag = required(
    label || `Phone ${keyId.slice(0, 16).toUpperCase()} (${b.app})`,
    "Phone label",
    100,
  );
  await lockPhoneKey(c.db, keyId);
  await c.db`select pg_advisory_xact_lock(hashtext(${`device-person:${person.id}`}))`;
  if (requestId) {
    const [waiting] =
      await c.db`select 1 from phone_registration_requests where id=${requestId} and status='waiting' for update`;
    if (!waiting)
      rule(
        "This phone was already registered or rejected. Refresh the waiting list above.",
      );
  }
  const existing =
    await c.db`select id,profile_id,status,public_key_spki from registered_devices where key_id=${keyId} for update`;
  if (existing.length)
    rule("This key is already registered; manage the existing phone instead");
  await replacePhones(c, person, b.app);
  // Registering with the copied phone code must retain the same report as
  // registering from the waiting list. Match the exact person, app and key.
  const [waiting] =
    await c.db`select manufacturer,model from phone_registration_requests where profile_id=${person.id} and app=${b.app} and key_id=${keyId} and status='waiting'`;
  const hardware = {
    manufacturer:
      cleanHardwareText(b.manufacturer) ??
      cleanHardwareText(waiting?.manufacturer),
    model: cleanHardwareText(b.model) ?? cleanHardwareText(waiting?.model),
  };
  const [row] =
    await c.db`insert into registered_devices(profile_id,app,platform,inventory_tag,public_key_spki,key_id,org_unit_id,status,manufacturer,model)
    values(${person.id},${b.app},${b.app === "field-ios" ? "ios" : "android"},${tag},${publicKey},${keyId},${person.org_unit_id},'active',${hardware.manufacturer},${hardware.model}) returning id`;
  await c.db`update phone_registration_requests set status='registered',decided_at=now(),decided_by=${c.actor?.subject},device_id=${row.id}
    where profile_id=${person.id} and app=${b.app} and key_id=${keyId} and status='waiting'`;
  await c.db`update phone_registration_requests set status='superseded',decided_at=now(),decided_by=${c.actor?.subject}
    where profile_id=${person.id} and app=${b.app} and status='waiting'`;
  await c.db`insert into audit_logs(subject,action,entity_type,entity_id,details)
    values(${c.actor?.subject},'device.registered','device',${row.id},'registered')`;
  return { deviceId: row.id };
}

/** @param {Ctx} c @param {Row} p */
export async function deviceReport(c, p) {
  const complete = String(p.complete) === "true";
  const device = await access(c, "devices", uuid(p.deviceId), "phones.manage");
  const [person] =
    await c.db`select name,email from profiles where id=${device.profile_id}`;
  const [custody] =
    await c.db`select state from company_phone_custody where key_id=${device.key_id}`;
  /** @type {Row[]} */ const assignments =
    await c.db`select a.*,p.name as current_name from company_phone_assignments a
    left join profiles p on p.id=a.profile_id where device_id=${device.id}
    order by effective_from desc,id desc limit ${complete ? null : 101}`;
  /** @type {Row[]} */ const operations =
    await c.db`select r.client_op_id,r.op_type,r.status,r.ack,r.server_time,s.captured_at,c.reason as saved_reason,review.decided_at as reviewed_at,w.received_at as witnessed_at
      from op_receipts r left join saved_phone_uploads s on s.device_id=r.device_id and s.client_op_id=r.client_op_id
      left join phone_work_reviews review on review.device_id=r.device_id and review.client_op_id=r.client_op_id and review.status='approved'
      left join phone_upload_cutoffs c on c.id=s.cutoff_id
      left join phone_save_witnesses w on w.device_id=r.device_id and w.client_op_id=r.client_op_id and w.payload_hash=r.payload_hash and w.received_at<c.cutoff_at
      where r.device_id=${device.id} order by r.server_time desc,r.client_op_id desc limit ${complete ? null : 100}`;
  // Filter the old contact-only capture before LIMIT, so it cannot crowd out
  // custody events. Keep every stored audit row, meaningful change and legacy
  // entry whose snapshots are absent or unreadable.
  /** @type {Row[]} */ const audits =
    await c.db`select a.id,a.action,a.created_at,a.details,p.name as actor_name
      from audit_logs a left join profiles p on p.auth_subject=a.subject
      where a.entity_id=${device.id} and case
        when a.entity_type='registered_devices' and a.action='data.update' and a.details is json object then
          not (a.details::jsonb ?& array['before','after']
            and (a.details::jsonb->'before') is not distinct from (a.details::jsonb->'after'))
        else true
      end
      order by a.created_at desc,a.id desc limit ${complete ? null : 100}`;
  return {
    device: {
      deviceId: device.id,
      inventoryTag: device.inventory_tag,
      status: device.status,
      profileId: device.profile_id,
      lost: custody?.state === "lost",
      employeeName: person?.name ?? "Former user",
      lastSeenAt: ms(device.last_seen_at),
      statusAt: null,
      offlineLeaseExpiresAt: null,
      allowedApp: device.app,
      model: phoneModelLabel(device),
      platform: device.platform,
    },
    profile: {
      name: person?.name ?? "Former user",
      email: person?.email ?? null,
    },
    assignments: (complete ? assignments : assignments.slice(0, 100)).map(
      (r) => ({
        id: r.id,
        personName: r.person_name ?? r.current_name ?? "Former user",
        from: ms(r.effective_from),
        to: ms(r.effective_to),
      }),
    ),
    assignmentsMore: !complete && assignments.length > 100,
    lastAcknowledgedAt: ms(operations[0]?.server_time),
    history: audits.map((r) => ({
      id: r.id,
      action: r.action,
      at: ms(r.created_at),
      actorName: r.actor_name ?? "Former user",
      reason: historyReason(r.details),
    })),
    acknowledged: operations.map((r) => ({
      kind: r.op_type,
      serverAt: ms(r.server_time),
      clientRequestId: r.client_op_id,
      // An office decision is not independent proof that the phone saved before withdrawal.
      savedBeforeSwitchOff: Boolean(r.witnessed_at),
      officeReviewed: Boolean(r.reviewed_at),
      receivedAfterSwitchOff: Boolean(r.saved_reason),
      savedAt: ms(r.captured_at),
      switchOffReason: r.saved_reason ?? null,
    })),
    acknowledgedMore: !complete && operations.length === 100,
    warning:
      "Unsynced work may exist only on this phone. Revocation is permanent; reconcile before recapture.",
  };
}

/**
 * FLD-013: audit details are a bare reason code (office commands) or a JSON object (phone/handover events; older
 * rows were stored as the literal "[object Object]"). The history shows only a reason code, never raw details.
 * @param {unknown} details @returns {string|null}
 */
export function historyReason(details) {
  if (typeof details !== "string") return null;
  const code = /^[a-z][a-z0-9_]{1,79}$/;
  if (code.test(details)) return details;
  try {
    const parsed = JSON.parse(details);
    return typeof parsed?.reason === "string" && code.test(parsed.reason)
      ? parsed.reason
      : null;
  } catch {
    return null;
  }
}
