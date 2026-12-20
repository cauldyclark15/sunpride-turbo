import { hooks } from "./hooks.js";
import { canonicalJson, sha256Hex } from "./util.js";
import {
  partnerContext,
  partnerStoreGrants,
} from "../domains/partners/boundary.js";

/**
 * Device-independent sync scope for an actor. `id` is what clients echo as `scopeId`;
 * `fingerprint` changes whenever person, subject, unit, role or the reachable units change
 * (partners: also their grant epoch).
 * @param {import('@sunpride/db/client').Db} db
 * @param {import('./context.js').Actor} actor
 */
export async function scopeOf(db, actor) {
  const partner = await partnerContext(db, actor);
  const assignments = partner ? await partnerStoreGrants(db, partner) : [];
  const arrangements = partner?.grants.includes("van")
    ? await db`select id,vehicle_id,effective_from,effective_to from distributor_van_arrangements where distributor_id=${partner.distributor_id} and effective_from<=now() and (effective_to is null or effective_to>now()) order by id`
    : [];
  const orgUnitIds = await hooks.scopeUnitIds(db, actor);
  // Staff: the fingerprint is the authority itself (person, unit, role, the units it reaches), not
  // an edit counter. An office edit that leaves those unchanged (a supervisor or phone edit, a unit
  // created elsewhere, a move that was put back) must not strand the phone's queued work in a held
  // partition; the server still re-authorizes every operation on delivery. Partners keep their
  // grant epoch: their grants are not all visible in this hash.
  const fingerprint = sha256Hex(
    [
      actor.profileId,
      actor.subject,
      actor.orgUnitId ?? "",
      actor.role,
      partner ? (actor.scopeEpoch ?? "") : [...orgUnitIds].sort().join(","),
      ...(partner
        ? [
            canonicalJson({
              id: partner.id,
              partnerId: partner.distributor_id,
              grants: partner.grants,
              until: partner.effective_to,
              assignments,
              arrangements,
            }),
          ]
        : []),
    ].join("|"),
  );
  return {
    id: actor.orgUnitId ?? "unscoped",
    fingerprint,
    epoch: actor.scopeEpoch ?? fingerprint.slice(0, 16),
    orgUnitIds,
  };
}

/**
 * Next 22:00 Manila reporting boundary strictly after `now`, never an offline access deadline.
 * Manila is UTC+8 with no DST, so 22:00 local = 14:00 UTC.
 * @param {number} now
 */
export function nextDayClose(now) {
  const d = new Date(now);
  let close = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    14,
    0,
    0,
    0,
  );
  if (close <= now) close += 24 * 60 * 60 * 1000;
  return close;
}
