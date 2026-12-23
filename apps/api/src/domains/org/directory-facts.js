import { dto } from "./model.js";

/** Add directory facts only AFTER the existing reader has authorized its rows.
 * Child store counts use current persisted owners, not historical membership.
 * @param {import('./model.js').Ctx} c @param {string} kind
 * @param {Record<string,any>[]} rows @param {string[]|null} unitIds
 */
export async function directoryFacts(c, kind, rows, unitIds) {
  if (!rows.length) return rows;
  const db = c.db,
    ids = rows.map((r) => r._id);
  /** @type {Record<string,any>[]} */ let facts = [];
  const units = JSON.stringify(unitIds ?? []);
  if (
    kind === "people" &&
    ["super_admin", "admin", "manager"].includes(c.actor?.role ?? "")
  )
    facts =
      await db`select p.id,max(s.created_at) last_sign_in_at from profiles p
      left join sessions s on s.user_id=p.user_id
      where p.id=any(${db.array(ids, "UUID")}) group by p.id`;
  if (kind === "outlets")
    facts = await db`select o.id,(exists(select 1 from customer_profiles cp
        where cp.outlet_id=o.id and cp.deleted_at is null and (cp.municipality_code is not null or cp.barangay_code is not null))) has_place
      from outlets o where o.id=any(${db.array(ids, "UUID")})`;
  if (kind === "teams")
    facts =
      await db`select t.id,(select count(*)::int from team_memberships m where m.team_id=t.id and m.effective_from<=now() and (m.effective_to is null or m.effective_to>now())) member_count
      from teams t where t.id=any(${db.array(ids, "UUID")})`;
  if (kind === "devices")
    facts =
      await db`select d.id,u.name branch_name,coalesce(p.app_version,d.app_version_name) app_version,
      p.unsent_count waiting_items,p.checked_at waiting_checked_at
      from registered_devices d left join org_units u on u.id=d.org_unit_id
      left join phone_checkins p on p.profile_id=d.profile_id and p.app=d.app and p.key_id=d.key_id
      where d.id=any(${db.array(ids, "UUID")})`;
  if (kind === "territories")
    facts = await db`select t.id,u.name branch_name,
      (select string_agg(p.name,', ' order by p.name,sp.id) from territory_salespeople sp join profiles p on p.id=sp.profile_id
        where sp.territory_id=t.id and sp.deleted_at is null and sp.effective_from<=now() and (sp.effective_to is null or sp.effective_to>now()) and p.deleted_at is null) salesperson_names,
      (select string_agg(coalesce(m.name,b.name,g.name),', ' order by coalesce(m.name,b.name,g.name),tc.id)
        from territory_coverage tc left join ph_municipalities m on m.code=tc.municipality_code
        left join ph_barangays b on b.code=tc.barangay_code left join customer_groups g on g.id=tc.customer_group_id
        where tc.territory_id=t.id) places,
      (select count(*)::int from outlet_assignments a join outlets o on o.id=a.outlet_id
        left join lateral(select own.org_unit_id from territory_ownerships own where own.territory_id=a.territory_id and own.deleted_at is null and own.effective_from<=now() and (own.effective_to is null or own.effective_to>now()) limit 1) owner on true
        where a.territory_id=t.id and a.deleted_at is null and a.effective_from<=now() and (a.effective_to is null or a.effective_to>now()) and o.deleted_at is null
        and (${unitIds === null} or owner.org_unit_id in(select value::uuid from jsonb_array_elements_text(${units}::text::jsonb)))) store_count
      from territories t left join lateral(select own.org_unit_id from territory_ownerships own where own.territory_id=t.id and own.deleted_at is null and own.effective_from<=now() and (own.effective_to is null or own.effective_to>now()) order by own.effective_from desc limit 1) owner on true
      left join org_units u on u.id=owner.org_unit_id where t.id=any(${db.array(ids, "UUID")})`;
  if (kind === "routes")
    facts =
      await db`select r.id,t.name territory_name,t.id territory_id,u.name branch_name,
      (select string_agg(p.name,', ' order by p.name,sp.id) from route_salespeople sp join profiles p on p.id=sp.profile_id
        where sp.route_id=r.id and sp.deleted_at is null and sp.effective_from<=now() and (sp.effective_to is null or sp.effective_to>now()) and p.deleted_at is null) salesperson_names,
      (select count(*)::int from outlet_assignments a join outlets o on o.id=a.outlet_id
        left join lateral(select own.org_unit_id from territory_ownerships own where own.territory_id=a.territory_id and own.deleted_at is null and own.effective_from<=now() and (own.effective_to is null or own.effective_to>now()) limit 1) owner on true
        where a.route_id=r.id and a.deleted_at is null and a.effective_from<=now() and (a.effective_to is null or a.effective_to>now()) and o.deleted_at is null
        and (${unitIds === null} or owner.org_unit_id in(select value::uuid from jsonb_array_elements_text(${units}::text::jsonb)))) store_count
      from routes r left join lateral(select rt.territory_id from route_territories rt where rt.route_id=r.id and rt.deleted_at is null and rt.effective_from<=now() and (rt.effective_to is null or rt.effective_to>now()) order by rt.effective_from desc limit 1) rt on true
      left join territories t on t.id=rt.territory_id
      left join lateral(select own.org_unit_id from territory_ownerships own where own.territory_id=t.id and own.deleted_at is null and own.effective_from<=now() and (own.effective_to is null or own.effective_to>now()) order by own.effective_from desc limit 1) owner on true
      left join org_units u on u.id=owner.org_unit_id where r.id=any(${db.array(ids, "UUID")})`;
  const byId = new Map(facts.map((f) => [f.id, dto(f)]));
  return rows.map((row) => ({ ...row, ...byId.get(row._id) }));
}
