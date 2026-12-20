import { tx } from "@sunpride/db/client";
import { forbidden, invalid, conflict } from "../../core/errors.js";
import { requireCapability } from "../../core/capabilities.js";
import { currentDeviceActor, tripFor, locationFor } from "./access.js";
import { audit, explainStock, productFor, frozenProduct } from "./facts.js";
import { FIELD_APP } from "./selling.js";
import { today } from "./model.js";
import { prepareRouteStock } from "./route-stock.js";

/** Wave 1: use the seller's already-loaded van, never post the load twice.
 * The phone starts the day; an office-created trip is optional.
 * @param {any} ctx
 */
export async function openRouteDay(ctx) {
  const result = await tx(ctx.db, async (db) => {
    const { actor, device, partner } = await currentDeviceActor(
      db,
      ctx.actor,
      ctx.body?.deviceId,
    );
    if (device.app !== FIELD_APP || partner)
      throw forbidden("Use the Route Sales phone.");
    const day = today(ctx.now);
    await db`select pg_advisory_xact_lock(hashtextextended(${`route-day:${actor.profileId}`},0))`;
    const trips =
      await db`select id from van_trips where salesperson_profile_id=${actor.profileId} and service_date<=${day}
      and status not in ('closed','cancelled') and deleted_at is null order by created_at desc limit 2`;
    if (trips.length > 1) throw conflict("Two days are open. Choose your van.");
    if (trips.length) {
      const trip = await tripFor(db, actor, trips[0].id, "van.operate", true);
      if (trip.started_device_id && trip.started_device_id !== device.id)
        throw forbidden("Day open on another phone. Use that phone.");
      const [request] =
        await db`select week_id from truck_week_trips where trip_id=${trip.id} limit 1`;
      if (request) await prepareRouteStock(db, trip, request.week_id);
      return { tripId: trip.id };
    }
    // A loaded request is the authority for this seller's van. Do not choose an
    // arbitrary van in the area, infer a van from its name, or fabricate stock.
    const requests = await db`select w.id,w.request_facts from truck_weeks w
      where w.salesperson_profile_id=${actor.profileId} and w.week_start<=${day}::date
      and w.request_facts is not null and (w.request_status='approved' or exists(select 1 from truck_week_lines l where l.week_id=w.id and l.served_base>0))
      and not exists(select 1 from truck_week_trips x join van_trips t on t.id=x.trip_id where x.week_id=w.id and t.status='closed')
      order by w.week_start desc,w.created_at desc limit 1 for share`;
    if (!requests.length && ctx.body?.prepare === true) return { tripId: null };
    const facts = requests[0]?.request_facts;
    if (!facts?.vehicleId || !facts?.truckLocationId || !facts?.depotId)
      throw invalid("No loaded stock. Open Stock request.");
    const [vehicle] =
      await db`select * from vehicles where id=${facts.vehicleId} and status='active' and deleted_at is null for update`;
    if (!vehicle || vehicle.truck_location_id !== facts.truckLocationId)
      throw invalid("Van changed. Open Stock request.");
    await requireCapability({ db, actor }, "van.operate", vehicle.org_unit_id);
    const truck = await locationFor(
      db,
      actor,
      facts.truckLocationId,
      "van.operate",
    );
    const source = await locationFor(db, actor, facts.depotId, "van.operate");
    if (
      truck.type !== "truck" ||
      !truck.allows_sale ||
      source.type === "truck" ||
      source.organization_id !== truck.organization_id
    )
      throw invalid("Check your van in Stock request.");
    const open =
      await db`select id from van_trips where vehicle_id=${vehicle.id} and status not in ('closed','cancelled') and deleted_at is null limit 1`;
    if (open.length) throw conflict("Van has an open day. Finish that day.");
    const balances =
      await db`select product_id,available_base,damaged_base,physical_base from inventory_balances
      where location_id=${truck.id} and deleted_at is null and physical_base<>0 order by product_id for share`;
    // Approved stock can be confirmed on the phone before checker entry.
    if (balances.length > 500)
      throw invalid("Too many products. Check Stock request.");
    const id = crypto.randomUUID();
    const [count] =
      await db`select count(*)::int as n from van_trips where vehicle_id=${vehicle.id} and service_date=${day}`;
    const number = `TRIP-${day.replaceAll("-", "")}-${vehicle.vehicle_code}-${count.n + 1}`;
    const [trip] =
      await db`insert into van_trips(id,organization_id,org_unit_id,trip_number,vehicle_id,truck_location_id,source_location_id,
      service_date,salesperson_profile_id,salesperson_subject,status,created_by)
      values(${id},${truck.organization_id},${vehicle.org_unit_id},${number},${vehicle.id},${truck.id},${source.id},${day},${actor.profileId},${actor.subject},'loaded',${actor.subject}) returning *`;
    const events = [];
    for (const row of balances) {
      const product = frozenProduct(await productFor(db, row.product_id));
      for (const [status, value] of [
        ["available", row.available_base],
        ["damaged", row.damaged_base],
      ])
        if (BigInt(value ?? 0) > 0n)
          events.push({
            productId: row.product_id,
            status,
            delta: BigInt(value),
            facts: product,
          });
    }
    // These explain stock already posted by loading, not another inventory writer.
    await explainStock(db, trip, id, "load", events);
    await db`insert into truck_week_trips(week_id,trip_id) values(${requests[0].id},${id}) on conflict do nothing`;
    await prepareRouteStock(db, trip, requests[0].id);
    await audit(db, trip, actor, "van.route_day.opened", id, {
      stockRequestId: requests[0].id,
      deviceId: device.id,
    });
    return { tripId: id };
  });
  await ctx.publish("van");
  return result;
}
