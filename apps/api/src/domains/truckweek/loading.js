import { tx } from "@sunpride/db/client";
import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { requireCapability, roleHas } from "../../core/capabilities.js";
import { nextDocNumber } from "../../core/docnum.js";
import { conflict, invalid, forbidden } from "../../core/errors.js";
import { filesDir, MAX_MEDIA_BYTES } from "../../core/media.js";
import { readCapped } from "../../core/router.js";
import { currentActor, locationFor, tripFor } from "../van/access.js";
import { assertNotCounted, explainStock } from "../van/facts.js";
import { postMovement } from "../inventory/posting.js";
import { uuid } from "../org/model.js";
import { approveRequest } from "./requests.js";

/** @param {any} c @param {string} id @param {string} action @param {any} facts */
export async function loadingAudit(c, id, action, facts) {
  await c.db`insert into audit_logs(subject,action,entity_type,entity_id,details) values(${c.actor.userId},${action},'truck_week',${id},${JSON.stringify(facts)})`;
}

/** Lock the weekly request before its loading record, shared by approval, loading and edits.
 * @param {any} c @param {any} id @param {string} cap */
async function weekFor(c, id, cap) {
  const [w] =
    await c.db`select * from truck_weeks where id=${uuid(id)} for update`;
  if (!w) throw forbidden("Stock request not found");
  await requireCapability(c, cap, w.org_unit_id);
  if (!w.request_facts) throw invalid("Choose the van and depot first.");
  const f = w.request_facts;
  const depot = await locationFor(c.db, c.actor, f.depotId, cap);
  const van = await locationFor(c.db, c.actor, f.truckLocationId, cap);
  if (
    depot.type === "truck" ||
    van.type !== "truck" ||
    depot.organization_id !== van.organization_id
  )
    throw invalid("Check the van and depot.");
  return { w, f, depot, van };
}

/** Minimal loading approval over the existing weekly request; does not approve coverage.
 * @param {any} c @param {any} b */
export async function approveLoading(c, b) {
  const { w, f, depot } = await weekFor(c, b.id, "van.read");
  const loadingCapability =
    w.request_status === "approved" &&
    !roleHas(c.actor.role, "van.load.approve")
      ? "van.load.record"
      : "van.load.approve";
  await requireCapability(c, loadingCapability, w.org_unit_id);
  if (w.status !== "open")
    throw conflict("This stock week is already counted.");
  if (
    w.request_status !== "approved" &&
    (w.created_by === c.actor.profileId ||
      w.salesperson_profile_id === c.actor.profileId)
  )
    throw forbidden("Another person must approve this request.");
  const [prior] =
    await c.db`select 1 from truck_week_loading where week_id=${w.id}`;
  if (prior) throw conflict("This request is already approved.");
  const [version] =
    await c.db`select to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as value from truck_weeks where id=${w.id}`;
  if (version.value !== b.baseUpdatedAt)
    throw conflict("Request changed. Refresh and try again.");
  const lines =
    await c.db`select * from truck_week_lines where week_id=${w.id} order by product_id`;
  if (
    !lines.length ||
    lines.some((/** @type {any} */ l) => Number(l.served_base) !== 0)
  )
    throw invalid("Use an unserved request with products.");
  let tripId = b.tripId || f.trips[0]?.id;
  if (!tripId) {
    const [vehicle] =
      await c.db`select * from vehicles where id=${f.vehicleId} and status='active' and deleted_at is null for update`;
    if (
      !vehicle ||
      vehicle.truck_location_id !== f.truckLocationId ||
      vehicle.home_location_id !== f.depotId
    )
      throw conflict("Check the van and depot.");
    const day = new Date(c.now + 8 * 3600000).toISOString().slice(0, 10);
    const [existing] =
      await c.db`select * from van_trips where vehicle_id=${vehicle.id} and status not in ('closed','cancelled') and deleted_at is null order by created_at desc limit 1 for update`;
    if (
      existing &&
      (existing.salesperson_profile_id !== w.salesperson_profile_id ||
        existing.source_location_id !== f.depotId)
    )
      throw conflict("This van has another open day.");
    let trip = existing;
    if (!trip) {
      const [seller] =
        await c.db`select user_id,auth_subject from profiles where id=${w.salesperson_profile_id} and status='active' and deleted_at is null`;
      if (!seller) throw invalid("Choose an active salesman.");
      const number = `TRIP-${day.replaceAll("-", "")}-${vehicle.vehicle_code}-${crypto.randomUUID().slice(0, 8)}`;
      [trip] =
        await c.db`insert into van_trips(organization_id,org_unit_id,trip_number,vehicle_id,truck_location_id,source_location_id,service_date,salesperson_profile_id,salesperson_subject,status,created_by) values(${depot.organization_id},${w.org_unit_id},${number},${vehicle.id},${f.truckLocationId},${f.depotId},${day},${w.salesperson_profile_id},${seller.user_id ?? seller.auth_subject},'planned',${c.actor.subject}) returning *`;
    }
    tripId = trip.id;
    f.trips = [{ id: trip.id, number: trip.trip_number }];
    await c.db`insert into truck_week_trips(week_id,trip_id) values(${w.id},${trip.id})`;
    await c.db`update truck_weeks set request_facts=${f} where id=${w.id}`;
  }
  const trip = await tripFor(
    c.db,
    c.actor,
    uuid(tripId),
    loadingCapability,
    true,
  );
  if (
    !f.trips.some((/** @type {any} */ t) => t.id === trip.id) ||
    trip.vehicle_id !== f.vehicleId ||
    trip.truck_location_id !== f.truckLocationId ||
    trip.source_location_id !== f.depotId ||
    trip.salesperson_profile_id !== w.salesperson_profile_id ||
    ["closed", "cancelled"].includes(trip.status)
  )
    throw invalid("Choose an open trip for this request.");
  await assertNotCounted(c.db, trip.id);
  // Loading approval also makes legacy drafts visible to the encoder before any stock moves.
  // An early-approved request retains its existing number and approver.
  if (w.request_status !== "approved") await approveRequest(c, w);
  const approvedLines =
    await c.db`select * from truck_week_lines where week_id=${w.id} order by product_id`;
  const number = await nextDocNumber(c.db, depot.organization_id, {
    type: "TRF",
    locationCode: depot.site_code || depot.code,
    at: c.now,
  });
  await c.db`insert into truck_week_loading(week_id,number,status,approved_by,trip_id,facts) values(${w.id},${number},'approved',${c.actor.profileId},${trip.id},${f})`;
  for (const l of approvedLines)
    await c.db`insert into truck_week_loaded_lines(week_id,product_id,approved_base) values(${w.id},${l.product_id},${l.approved_base ?? l.requested_base})`;
  await loadingAudit(c, w.id, "truckweek.loading.approved", {
    number,
    tripId: trip.id,
    lines: lines.map((/** @type {any} */ l) => ({
      productId: l.product_id,
      approvedBase: Number(l.approved_base ?? l.requested_base),
    })),
  });
  await c.change(
    "truckweek.bundle",
    w.id,
    `profile:${w.salesperson_profile_id}`,
  );
  return { id: w.id };
}

/** Record only newly counted lines, including explicit zeroes. Never convert blank to zero.
 * All rows, posting, outbox, request close and audits share the command transaction.
 * @param {any} c @param {any} b @param {string} [capability] */
export async function loadWeek(c, b, capability = "van.load.record") {
  const { w, depot, van } = await weekFor(c, b.id, capability);
  const [load] =
    await c.db`select * from truck_week_loading where week_id=${w.id} for update`;
  if (!load || load.status === "closed" || w.status !== "open")
    throw conflict("Open an approved stock request.");
  const trip = await tripFor(c.db, c.actor, load.trip_id, capability, true);
  const f = load.facts;
  if (
    ["closed", "cancelled"].includes(trip.status) ||
    trip.vehicle_id !== f.vehicleId ||
    trip.source_location_id !== depot.id ||
    trip.truck_location_id !== van.id ||
    trip.salesperson_profile_id !== w.salesperson_profile_id
  )
    throw conflict("Trip changed. Check the request.");
  await assertNotCounted(c.db, trip.id);
  if (!Array.isArray(b.lines) || !b.lines.length || b.lines.length > 300)
    throw invalid("Enter at least one loaded quantity.");
  const stored =
    await c.db`select * from truck_week_loaded_lines where week_id=${w.id} order by product_id for update`;
  const seen = new Set();
  const lines = [];
  for (const l of b.lines) {
    const productId = uuid(l?.productId);
    const row = stored.find(
      (/** @type {any} */ r) => r.product_id === productId,
    );
    if (!row || seen.has(productId))
      throw invalid("Enter each requested product once.");
    seen.add(productId);
    if (row.loaded_base !== null)
      throw conflict("Quantity already saved. Refresh the request.");
    if (
      !Number.isSafeInteger(l.loadedBase) ||
      l.loadedBase < 0 ||
      l.loadedBase > 100000000
    )
      throw invalid("Enter whole quantities from zero.");
    const product = f.products.find(
      (/** @type {any} */ p) => p.productId === productId,
    );
    if (!product) throw conflict("Product missing. Check the request.");
    let photoFileId = null;
    if (l.photoFileId != null) {
      photoFileId = uuid(l.photoFileId);
      const [photo] =
        await c.db`select id from files where id=${photoFileId} and owner_id=${w.id} and created_by=${c.actor.userId} and purpose='truck-loading' and status='stored' and mime='image/jpeg'`;
      if (!photo) throw forbidden("Add a photo to this request first.");
    }
    lines.push({
      productId,
      loadedBase: l.loadedBase,
      approvedBase: Number(row.approved_base),
      photoFileId,
      product,
    });
  }
  const positive = lines.filter((l) => l.loadedBase > 0);
  const posted = positive.length
    ? await postMovement(c.db, {
        kind: "van_load",
        sourceType: "truck_week_loading",
        sourceId: w.id,
        idempotencyKey: `truckweek:${w.id}:${new Bun.CryptoHasher("sha256")
          .update(
            lines
              .map((l) => l.productId)
              .sort()
              .join(":"),
          )
          .digest("hex")}`,
        occurredAt: c.now,
        actor: c.actor,
        organizationId: depot.organization_id,
        lines: positive.map((l) => ({
          productId: l.productId,
          quantityBase: l.loadedBase,
          uom: l.product.uomCode,
          fromLocationId: depot.id,
          toLocationId: van.id,
        })),
        note: load.number,
      })
    : null;
  if (posted)
    await explainStock(
      c.db,
      trip,
      posted.movementId,
      "load",
      positive.map((l) => ({
        productId: l.productId,
        delta: l.loadedBase,
        facts: l.product,
      })),
    );
  for (const l of lines) {
    await c.db`update truck_week_loaded_lines set loaded_base=${l.loadedBase},movement_id=${l.loadedBase > 0 ? (posted?.movementId ?? null) : null},loaded_by=${c.actor.profileId},loaded_at=now(),photo_file_id=${l.photoFileId} where week_id=${w.id} and product_id=${l.productId}`;
    await c.db`update truck_week_lines set served_base=${l.loadedBase},updated_at=now() where week_id=${w.id} and product_id=${l.productId}`;
  }
  const complete = stored.every(
    (/** @type {any} */ r) => r.loaded_base !== null || seen.has(r.product_id),
  );
  const status = complete ? "closed" : "loading";
  await c.db`update truck_week_loading set status=${status},closed_at=${complete ? new Date(c.now) : null},updated_at=now() where week_id=${w.id}`;
  if (complete && ["planned", "loading"].includes(trip.status)) {
    await c.db`update van_trips set status='loaded',updated_at=now() where id=${trip.id}`;
    await loadingAudit(c, w.id, "truckweek.trip.loaded", { tripId: trip.id });
  }
  await c.db`update truck_weeks set updated_by=${c.actor.profileId},updated_at=now() where id=${w.id}`;
  await loadingAudit(c, w.id, "truckweek.loading.saved", {
    status,
    movementId: posted?.movementId ?? null,
    lines: lines.map(({ product, ...l }) => l),
  });
  if (complete)
    await loadingAudit(c, w.id, "truckweek.loading.closed", {
      number: load.number,
    });
  await c.change(
    "truckweek.bundle",
    w.id,
    `profile:${w.salesperson_profile_id}`,
  );
  return { id: w.id, status, movementId: posted?.movementId ?? null };
}

/** @param {any} db @param {string} id */
export async function loadingDetail(db, id) {
  const [load] =
    await db`select l.*,p.name as approver from truck_week_loading l join profiles p on p.id=l.approved_by where week_id=${id}`;
  if (!load) return null;
  const lines =
    await db`select l.*,p.name as checker,coalesce(b.physical_base,0) as van_on_hand,
      coalesce((select (a->>'actualBase')::bigint from route_day_confirmations c cross join lateral jsonb_array_elements(c.facts->'lines') a where c.trip_id=${load.trip_id} and c.kind='stock_in' and a->>'productId'=l.product_id::text),
        (select sum(ll.actual_base) from van_trip_load_lines ll join van_trip_loads vl on vl.id=ll.load_id where vl.trip_id=${load.trip_id} and ll.product_id=l.product_id and vl.confirmed_at is not null and vl.deleted_at is null)) as confirmed_base
      from truck_week_loaded_lines l left join profiles p on p.id=l.loaded_by left join inventory_balances b on b.product_id=l.product_id and b.location_id=${load.facts.truckLocationId} and b.deleted_at is null where week_id=${id} order by product_id`;
  return {
    number: load.number,
    status: load.status,
    tripId: load.trip_id,
    approver: load.approver,
    closedAt: load.closed_at ? +new Date(load.closed_at) : null,
    lines: lines.map((/** @type {any} */ l) => ({
      productId: l.product_id,
      approvedBase: Number(l.approved_base),
      loadedBase: l.loaded_base === null ? null : Number(l.loaded_base),
      confirmedBase: l.confirmed_base == null ? null : Number(l.confirmed_base),
      varianceBase:
        l.loaded_base === null
          ? null
          : Number(l.loaded_base) - Number(l.approved_base),
      movementId: l.movement_id,
      photoFileId: l.photo_file_id,
      checker: l.checker,
      vanOnHandBase: Number(l.van_on_hand),
    })),
  };
}

/** A scoped, persisted JPEG, not merely a photo counter. @param {any} c */
async function uploadLoadingPhoto(c) {
  return tx(c.db, async (db) => {
    const actor = await currentActor(db, c.actor);
    const cc = { ...c, db, actor };
    const { w } = await weekFor(
      cc,
      c.url.searchParams.get("id"),
      "van.load.record",
    );
    const [load] =
      await db`select status from truck_week_loading where week_id=${w.id}`;
    if (!load || load.status === "closed")
      throw conflict("Open an approved stock request.");
    const bytes = await readCapped(c.req, MAX_MEDIA_BYTES);
    if (
      bytes.length < 4 ||
      bytes[0] !== 255 ||
      bytes[1] !== 216 ||
      bytes[2] !== 255
    )
      throw invalid("Choose a JPEG photo.");
    const digest = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    const rel = `${digest.slice(0, 2)}/${digest}`;
    const root = filesDir(c.env);
    await mkdir(join(root, digest.slice(0, 2)), { recursive: true });
    const tmp = join(root, `${digest}.${crypto.randomUUID()}.part`);
    await Bun.write(tmp, bytes);
    await rename(tmp, join(root, rel));
    const [file] =
      await db`insert into files(owner_id,purpose,sha256,mime,size,path,status,created_by,stored_at) values(${w.id},'truck-loading',${digest},'image/jpeg',${bytes.length},${rel},'stored',${actor.userId},now()) on conflict(created_by,purpose,owner_id,sha256) do update set status='stored' returning id`;
    await loadingAudit(cc, w.id, "truckweek.loading.photo", {
      fileId: file.id,
    });
    return { fileId: file.id };
  });
}
/** @param {any} router */
export function installLoadingMedia(router) {
  router.post("/api/v1/truck-weeks/loading-photo", uploadLoadingPhoto, {
    raw: true,
    maxBytes: MAX_MEDIA_BYTES,
  });
  router.get(
    "/api/v1/truck-weeks/loading-photo",
    async (/** @type {any} */ c) => {
      const actor = await currentActor(c.db, c.actor);
      const { w } = await weekFor(
        { ...c, actor },
        c.url.searchParams.get("id"),
        "van.read",
      );
      const [file] =
        await c.db`select f.* from files f join truck_week_loaded_lines l on l.photo_file_id=f.id where l.week_id=${w.id} and f.id=${uuid(c.url.searchParams.get("fileId"))} and f.owner_id=${w.id} and f.purpose='truck-loading' and f.status='stored'`;
      if (!file) throw forbidden("Photo not found");
      return new Response(Bun.file(join(filesDir(c.env), file.path)), {
        headers: {
          "content-type": "image/jpeg",
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
        },
      });
    },
  );
}
/** @param {any} actor */
export const canApproveLoading = (actor) =>
  roleHas(actor.role, "van.load.approve");
