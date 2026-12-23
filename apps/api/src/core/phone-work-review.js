import { tx } from "@sunpride/db/client";
import { actorFor } from "./context.js";
import { capabilitiesFor, requireCapability } from "./capabilities.js";
import { ApiError, conflict, forbidden, invalid, notFound } from "./errors.js";
import { canonicalJson, isUuid, sha256Hex } from "./util.js";
import { opName, whyText } from "./op-refusals.js";
import { applyOne } from "./sync.js";
import {
  reviewedBlob,
  reviewFilePath,
  installSavedPhotoReceipt,
} from "./saved-phone-photos.js";
import { scopeFilterForActor } from "../domains/org/scope.js";

/** @param {any} op */
export const phoneWorkHash = (op) => sha256Hex(canonicalJson(op));

/** Every newly received saved operation waits for office approval, even with
 * an earlier office witness. A lost ordinary acknowledgement is replayed only.
 * @param {any} ctx @param {any} op */
export async function receivePhoneWork(ctx, op) {
  return tx(ctx.db, async (t) => {
    const hash = phoneWorkHash(op);
    await t`select pg_advisory_xact_lock(hashtext(${`phone-review:${ctx.device.id}:${op.clientOpId}`}))`;
    const [prior] =
      await t`select * from phone_work_reviews where device_id=${ctx.device.id} and client_op_id=${op.clientOpId}`;
    if (prior && prior.payload_hash !== hash)
      return {
        clientOpId: op.clientOpId,
        opType: op.opType,
        status: "rejected",
        code: "idempotency_conflict",
        retryable: false,
        ack: null,
      };
    // A lost ordinary acknowledgement is not a new sale or a new review.
    const [receipt] =
      await t`select * from op_receipts where device_id=${ctx.device.id} and subject=${ctx.actor.subject} and client_op_id=${op.clientOpId}`;
    if (receipt && !prior) {
      const normalHash = sha256Hex(
        canonicalJson({
          opType: op.opType,
          payload: op.payload,
          clientTime: op.clientTime,
          dependsOn: op.dependsOn,
        }),
      );
      return {
        clientOpId: op.clientOpId,
        opType: op.opType,
        status: receipt.payload_hash === normalHash ? "duplicate" : "rejected",
        code:
          receipt.payload_hash === normalHash ? null : "idempotency_conflict",
        retryable: false,
        ack: receipt.payload_hash === normalHash ? receipt.ack : null,
      };
    }
    const row =
      prior ??
      (
        await t`insert into phone_work_reviews(device_id,client_op_id,cutoff_id,operation,payload_hash)
      values(${ctx.device.id},${op.clientOpId},${ctx.savedWork.cutoff.id},${op},${hash}) returning *`
      )[0];
    return {
      clientOpId: op.clientOpId,
      opType: op.opType,
      status: "review",
      code:
        row.status === "pending"
          ? "office_review_pending"
          : row.status === "approved"
            ? "office_review_approved"
            : "office_review_rejected",
      retryable: false,
      kept: true,
      ack: row.result?.ack ?? null,
      reviewId: row.id,
      decision: row.status,
      reason: row.reason,
      receivedAt: new Date(row.received_at).getTime(),
    };
  });
}

/** References are inspected in the immutable submitted copy; inline ink remains in that copy.
 * Report missing evidence honestly rather than treating an unuploaded reference as a picture.
 * @param {any} db @param {any} op @param {string} deviceId @param {string} userId */
export async function phoneWorkEvidence(db, op, deviceId, userId, env = {}) {
  /** @type {any[]} */ const items = [];
  /** @param {any} v @param {string} path */
  async function visit(v, path) {
    if (!v || typeof v !== "object") return;
    for (const [key, value] of Object.entries(v)) {
      const label = `${path}${path ? " · " : ""}${key}`;
      if (
        typeof value === "string" &&
        /^(photoSha256|sha256|checksum)$/.test(key) &&
        /^[a-f0-9]{64}$/.test(value)
      ) {
        const inline =
          typeof v.base64 === "string" &&
          sha256Hex(Buffer.from(v.base64, "base64")) === value;
        const [stored] =
          await db`select id,path from files where sha256=${value} and device_id=${deviceId} and created_by=${userId} and status='stored' limit 1`;
        const file =
          stored?.path &&
          (await Bun.file(reviewFilePath(env, stored.path)).exists())
            ? stored
            : null;
        items.push({
          label: "Photo",
          state: inline || file ? "received" : "missing",
          reference: value,
          ...(file ? { fileId: file.id } : {}),
        });
      } else if (typeof value === "string" && /photo.*base64/i.test(key)) {
        items.push({
          label: "Photo",
          state: value ? "received" : "missing",
          inline: true,
        });
      } else if (
        key === "base64" &&
        /photo/i.test(path) &&
        typeof value === "string"
      ) {
        items.push({
          label: "Photo",
          state: value ? "received" : "missing",
          inline: true,
        });
      } else if ((key === "strokes" || /signature/i.test(key)) && value) {
        items.push({ label: "Signature", state: "received", inline: true });
      } else if (typeof value === "object") await visit(value, label);
    }
  }
  await visit(op.payload, "");
  await visit(op.retainedMedia, "Saved photos");
  return items;
}

/** @param {any} db @param {any} op @param {string} deviceId */
export async function saveObservation(db, op, deviceId) {
  const v = op.saveTiming;
  if (
    !v ||
    !isUuid(v.anchor) ||
    ![v.sentElapsed, v.receivedElapsed, v.savedElapsed, v.boot].every(
      Number.isSafeInteger,
    ) ||
    v.sentElapsed < 0 ||
    v.receivedElapsed < v.sentElapsed ||
    v.savedElapsed < v.receivedElapsed ||
    v.boot < 0
  )
    return null;
  const [a] =
    await db`select a.* from phone_save_anchors a join registered_devices d on d.id=a.device_id and d.key_id=a.key_id where a.id=${v.anchor} and a.device_id=${deviceId}`;
  if (!a || new Date(a.observed_at).getTime() !== v.serverTime) return null;
  return {
    officeContactAt: v.serverTime,
    savedSinceContactMs: v.savedElapsed - v.receivedElapsed,
    roundTripMs: v.receivedElapsed - v.sentElapsed,
    boot: v.boot,
    note: "Office contact and phone running-clock observation retained. This is not independent proof of an older phone's save time.",
  };
}

/** Resolve only acknowledged parents of this same phone and subject. Keep the submitted copy unchanged.
 * @param {any} t @param {any} r @param {any} f @param {any} env */
async function preparedOperation(t, r, f, env) {
  const op = structuredClone(r.operation),
    p = op.payload;
  /** @param {string} id */
  // Native later notes/End depend on the previous step, not directly on Start.
  // Resolve the explicit local Start only from this phone/person's durable receipt;
  // applyOne separately enforces every supplied immediate dependency.
  async function entity(id) {
    if (!isUuid(id))
      throw conflict("The earlier saved step needs approval first");
    const [a] =
      await t`select ack from op_receipts where device_id=${r.device_id} and subject=${f.user_id} and client_op_id=${id} and status='applied'`;
    if (!a?.ack?.entityId)
      throw conflict("The earlier saved step needs approval first");
    return a.ack.entityId;
  }
  for (const [local, field] of [
    ["localVisitRequestId", "visitId"],
    ["localSessionRequestId", "sessionId"],
  ]) {
    if (p[local]) {
      p[field] = await entity(p[local]);
      delete p[local];
    }
  }
  if (typeof p.visitId === "string" && p.visitId.startsWith("@checkin:"))
    p.visitId = await entity(p.visitId.slice("@checkin:".length));
  if (typeof p.outletId === "string" && p.outletId.startsWith("@customer:"))
    p.outletId = await entity(p.outletId.slice("@customer:".length));
  if (op.opType === "evidence.attach" && !p.blobId)
    p.blobId = await reviewedBlob(
      t,
      r,
      f,
      env,
      p.visitId,
      "visit-photo",
      p.checksum,
    );
  if (
    ["workforce.prospect", "workforce.clockIn"].includes(op.opType) &&
    p.photo &&
    !p.photo.blobId
  )
    p.photo.blobId = await reviewedBlob(
      t,
      r,
      f,
      env,
      op.clientOpId,
      op.opType === "workforce.prospect"
        ? "prospect-photo"
        : "attendance-photo",
      p.photo.checksum,
    );
  return op;
}

/** Presentation only; the immutable operation is never changed.
 * @param {any} db @param {any} value @returns {Promise<any>} */
async function officeValues(db, value) {
  if (Array.isArray(value))
    return Promise.all(value.map((v) => officeValues(db, v)));
  if (!value || typeof value !== "object") return value;
  const [product] = isUuid(value.productId)
    ? await db`select name,code,coalesce(quantity_scale,1)::text as scale,uom from products where id=${value.productId}`
    : [];
  /** @type {Record<string,any>} */ const out = {};
  for (const [key, v] of Object.entries(value)) {
    if (
      /^(expectedRevision|revision|version|photo|photoSha256|checksum|sha256|base64|strokes|customerAcknowledgement|signature|driverSignature|localVisitRequestId|localSessionRequestId)$/.test(
        key,
      )
    )
      continue;
    if (key === "productId") {
      out.product = product
        ? `${product.name} · ${product.code}`
        : "Product details retained with this save";
      continue;
    }
    if (key === "vehicleId" && isUuid(v)) {
      const [vehicle] =
        await db`select vehicle_code,plate_number,name from vehicles where id=${v}`;
      out.truck = vehicle
        ? [vehicle.name, vehicle.vehicle_code, vehicle.plate_number]
            .filter(Boolean)
            .join(" · ")
        : "Truck details retained with this save";
      continue;
    }
    if (key === "tripId" && isUuid(v)) {
      const [trip] = await db`select trip_number from van_trips where id=${v}`;
      if (trip) out.trip = trip.trip_number;
      continue;
    }
    if (/Id$/.test(key)) continue;
    if (key === "submit") {
      out.savedStep = v ? "Submitted" : "Saved";
      continue;
    }
    if (
      product &&
      /Base$/.test(key) &&
      /^-?\d+$/.test(String(v)) &&
      /^10*$/.test(product.scale)
    ) {
      const n = BigInt(String(v)),
        scale = BigInt(product.scale),
        absolute = n < 0n ? -n : n;
      const digits = product.scale.length - 1;
      const fraction = digits
        ? String(absolute % scale)
            .padStart(digits, "0")
            .replace(/0+$/, "")
        : "";
      out[key.replace(/Base$/, "Quantity")] =
        `${n < 0n ? "-" : ""}${absolute / scale}${fraction ? "." + fraction : ""} ${product.uom}`;
      continue;
    }
    if (/Minor$/.test(key) && /^-?\d+$/.test(String(v))) {
      const n = BigInt(String(v)),
        absolute = n < 0n ? -n : n;
      out[key.replace(/Minor$/, "Amount")] =
        `${n < 0n ? "-" : ""}₱${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
      continue;
    }
    out[key] = await officeValues(db, v);
  }
  return out;
}

/** @param {any} c @param {any} r */
async function view(c, r) {
  const [person] =
    await c.db`select name from profiles where id=${r.profile_id}`;
  const [phone] =
    await c.db`select inventory_tag from registered_devices where id=${r.device_id}`;
  const p = r.operation.payload;
  let id = p.outletId ?? p.customer?.outletId ?? p.customerId;
  const localStart =
    p.localVisitRequestId ??
    (typeof p.visitId === "string" && p.visitId.startsWith("@checkin:")
      ? p.visitId.slice("@checkin:".length)
      : null);
  if (!isUuid(id) && isUuid(localStart)) {
    const [parent] =
      await c.db`select r2.operation from phone_work_reviews r2 join phone_upload_cutoffs f2 on f2.id=r2.cutoff_id where r2.device_id=${r.device_id} and r2.client_op_id=${localStart} and f2.user_id=${r.actor.userId}`;
    id = parent?.operation?.payload?.outletId;
    if (!isUuid(id)) {
      const [receipt] =
        await c.db`select ack from op_receipts where device_id=${r.device_id} and subject=${r.actor.userId} and client_op_id=${localStart} and status='applied'`;
      if (isUuid(receipt?.ack?.entityId)) {
        const [visit] =
          await c.db`select outlet_id from visit_executions where id=${receipt.ack.entityId} and assignee_profile_id=${r.profile_id}`;
        id = visit?.outlet_id;
      }
    }
  }
  if (!isUuid(id) && isUuid(p.visitId)) {
    const [visit] =
      await c.db`select outlet_id from visit_executions where id=${p.visitId} and assignee_profile_id=${r.profile_id}`;
    id = visit?.outlet_id;
  }
  const [store] = isUuid(id)
    ? await c.db`select name,code from outlets where id=${id}`
    : [];
  const [decider] = r.decided_by
    ? await c.db`select name from profiles where user_id=${r.decided_by}`
    : [];
  const digest = sha256Hex(
    canonicalJson({
      opType: r.operation.opType,
      payload: p,
      clientTime: r.operation.clientTime,
      dependsOn: r.operation.dependsOn,
    }),
  );
  const [witness] =
    await c.db`select received_at from phone_save_witnesses where device_id=${r.device_id} and client_op_id=${r.client_op_id} and payload_hash=${digest} and received_at<${r.cutoff_at}`;
  const timing = witness
    ? "The office received these exact saved details before access ended."
    : r.actor.historyUnknown
      ? "This phone was already switched off before its history was kept. Its switch-off and save times are not proved. Office review is required."
      : r.status === "pending"
        ? "The phone's save time could not be proved. Office review is required."
        : "The phone's save time was not proved. The office decided from the retained details.";
  const evidence = await phoneWorkEvidence(
    c.db,
    r.operation,
    r.device_id,
    r.actor.userId,
    c.env,
  );
  const photos =
    await c.db`select sha256 from phone_work_photos where review_id=${r.id}`;
  for (const e of evidence)
    if (photos.some((/** @type {any} */ p) => p.sha256 === e.reference)) {
      e.state = "received";
      e.fileId = true;
    }
  return {
    id: r.id,
    deviceId: r.device_id,
    salesman: r.actor.name ?? person?.name ?? "Former user",
    phone: phone?.inventory_tag ?? "Phone",
    store: store
      ? `${store.name} · ${store.code}`
      : (p.customerName ?? p.name ?? "No store on this save"),
    what: opName(r.operation.opType),
    phoneTime: r.operation.clientTime,
    receivedAt: new Date(r.received_at).getTime(),
    switchOffAt: r.actor.historyUnknown
      ? null
      : new Date(r.cutoff_at).getTime(),
    switchOffReason: r.reason_code,
    status: r.status,
    decidedBy: decider?.name ?? null,
    decidedAt: r.decided_at ? new Date(r.decided_at).getTime() : null,
    reason: r.reason,
    evidence: evidence.map((e) =>
      e.fileId
        ? {
            ...e,
            imageUrl: `/api/v1/phone-work-reviews/${r.id}/photo/${e.reference}`,
          }
        : e,
    ),
    values: await officeValues(c.db, p),
    inlineEvidence: { ...p, retainedPhotos: r.operation.retainedMedia },
    timing,
    witnessedAt: witness ? new Date(witness.received_at).getTime() : null,
    saveObservation: await saveObservation(c.db, r.operation, r.device_id),
  };
}

/** @param {import('./router.js').Router} router */
export function installPhoneWorkReview(router) {
  installSavedPhotoReceipt(router);
  router.get("/api/v1/phone-work-reviews/:id/photo/:sha", async (c) => {
    const actor = await requireCapability(c, "admin.manage");
    if (!isUuid(c.params.id) || !/^[a-f0-9]{64}$/.test(c.params.sha))
      throw notFound();
    const [r] =
      await c.db`select r.*,f.actor,p.org_unit_id as current_unit from phone_work_reviews r join phone_upload_cutoffs f on f.id=r.cutoff_id left join profiles p on p.id=f.profile_id where r.id=${c.params.id}`;
    if (!r) throw notFound();
    const { unitIds } = await scopeFilterForActor(c.db, actor);
    if (unitIds !== null && !unitIds.includes(r.current_unit)) throw notFound();
    const [photo] =
      await c.db`select bytes from phone_work_photos where review_id=${r.id} and sha256=${c.params.sha}`;
    if (photo)
      return new Response(photo.bytes, {
        headers: {
          "content-type": "image/jpeg",
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
        },
      });
    const evidence = await phoneWorkEvidence(
      c.db,
      r.operation,
      r.device_id,
      r.actor.userId,
    );
    if (!evidence.some((e) => e.reference === c.params.sha)) throw notFound();
    const [file] =
      await c.db`select * from files where sha256=${c.params.sha} and device_id=${r.device_id} and created_by=${r.actor.userId} and status='stored' limit 1`;
    const path = file?.path && reviewFilePath(c.env, file.path);
    if (
      !path ||
      !["image/jpeg", "image/png", "image/webp"].includes(file.mime) ||
      !(await Bun.file(path).exists())
    )
      throw notFound();
    return new Response(Bun.file(path), {
      headers: {
        "content-type": file.mime,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  });
  router.get("/api/v1/phone-work-reviews", async (c) => {
    const actor = await requireCapability(c, "admin.manage"); // existing Phone saves page and roles
    const { unitIds } = await scopeFilterForActor(c.db, actor);
    const cursor = c.url.searchParams.get("cursor");
    if (cursor && !isUuid(cursor)) throw invalid();
    const all = c.url.searchParams.get("show") === "all";
    const rows =
      await c.db`select r.*,f.actor,f.profile_id,f.cutoff_at,f.reason as reason_code from phone_work_reviews r
      join phone_upload_cutoffs f on f.id=r.cutoff_id
      left join profiles p on p.id=f.profile_id
      where (${all} or r.status='pending') and (${cursor}::uuid is null or r.id>${cursor}::uuid)
      and (${unitIds === null} or p.org_unit_id::text=any(${c.db.array(unitIds ?? [], "TEXT")}))
      order by r.id limit 51`;
    const page = rows.slice(0, 50);
    return {
      rows: await Promise.all(page.map((/** @type {any} */ r) => view(c, r))),
      nextCursor: rows.length > 50 ? page.at(-1).id : null,
    };
  });
  router.post("/api/v1/phone-work-reviews/:id/decide", async (c) => {
    if (!isUuid(c.params.id)) throw invalid("Choose the saved work");
    const { action, reason } = c.body ?? {};
    if (!["approve", "reject"].includes(action))
      throw invalid("Choose Approve or Reject");
    if (action === "reject" && (typeof reason !== "string" || !reason.trim()))
      throw invalid("Tell the salesman why this was rejected");
    const value = await tx(c.db, async (t) => {
      const actor = c.user ? await actorFor(t, c.user.id) : null;
      const [user] = actor
        ? await t`select disabled_at from users where id=${actor.userId} for share`
        : [];
      if (!actor || !user || user.disabled_at) throw forbidden();
      await requireCapability({ db: t, actor }, "admin.manage");
      const [r] =
        await t`select * from phone_work_reviews where id=${c.params.id} for update`;
      if (!r) throw new ApiError("not_found", 404, "Saved work not found");
      const [f] =
        await t`select * from phone_upload_cutoffs where id=${r.cutoff_id}`;
      const { unitIds } = await scopeFilterForActor(t, actor);
      const [person] =
        await t`select org_unit_id from profiles where id=${f.profile_id}`;
      if (unitIds !== null && !unitIds.includes(person?.org_unit_id))
        throw forbidden("This saved work belongs to another office area");
      await requireCapability(
        { db: t, actor },
        "admin.manage",
        f.actor.orgUnitId,
      );
      if (r.status !== "pending") {
        if (r.status !== (action === "approve" ? "approved" : "rejected"))
          throw conflict("This work has already been decided");
        return {
          status: r.status,
          decidedAt: new Date(r.decided_at).getTime(),
        };
      }
      let result = null;
      if (action === "approve") {
        // Missing photos stay visible; only the existing business handler decides whether they are required.
        const [d] =
          await t`select * from registered_devices where id=${r.device_id}`;
        const owner = {
          ...f.actor,
          capabilities: new Set(capabilitiesFor(f.actor.role)),
        };
        result = await applyOne(
          {
            db: t,
            actor: owner,
            savedWork: {
              actor: owner,
              device: d,
              cutoff: f,
              reviewId: r.id,
              originalOperation: r.operation,
              reviewer: actor,
            },
          },
          await preparedOperation(t, r, f, c.env),
          r.device_id,
        );
        if (!["applied", "duplicate"].includes(result.status))
          throw conflict(
            `${whyText(result.code)}. Nothing was posted. Check the earlier steps or reject with a reason.`,
          );
      }
      const status = action === "approve" ? "approved" : "rejected";
      const [decided] =
        await t`update phone_work_reviews set status=${status},decided_by=${actor?.userId},decided_at=clock_timestamp(),reason=${typeof reason === "string" ? reason.trim() || null : null},result=${result} where id=${r.id} returning decided_at`;
      await t`insert into audit_logs(subject,action,entity_type,entity_id,details) values(${actor?.subject},'phone.saved_work_decided','phone_work_review',${r.id},${JSON.stringify({ status, reason: reason ?? null })})`;
      return { status, decidedAt: new Date(decided.decided_at).getTime() };
    });
    return value;
  });
}
