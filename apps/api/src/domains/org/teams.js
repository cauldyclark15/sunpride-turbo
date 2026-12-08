import { activeAt, get, history, instant, ms, rule } from "./model.js";
import { personAt, subtree } from "./scope.js";
import { requireCapability } from "../../core/capabilities.js";

/** @typedef {import('./model.js').Ctx} Ctx */
/** @typedef {import('./model.js').Row} Row */

/** Resolve history, never a future materialized supervisor. @param {import('./model.js').Db} db @param {Row} team @param {number} at */
export async function teamAt(db, team, at) {
  const versions = (
    await history(db, "team_versions", "team_id", team.id)
  ).filter((v) => !v.deleted_at);
  const version = versions.find((v) => activeAt(v, at));
  const supervisor = versions.length
    ? version?.supervisor_profile_id
    : team.supervisor_profile_id;
  const [person] = supervisor
    ? await db`select name from profiles where id=${supervisor}`
    : [];
  return {
    ...team,
    name: version?.name ?? team.name,
    supervisor_profile_id: supervisor ?? null,
    supervisor_name: person?.name ?? null,
  };
}

/** Validate the same branch subtree offered by the picker, without restricting job titles/roles.
 * @param {Ctx} c @param {string|null|undefined} id @param {string} unit @param {number} from @param {number} to */
export async function teamSupervisor(c, id, unit, from, to) {
  if (id == null) return;
  // Today's date control resolves to midnight; a person assigned later today is eligible now.
  const at = Math.max(from, c.now);
  const person = await personAt(c.db, await get(c.db, "profiles", id), at);
  await requireCapability(c, "admin.manage", person.org_unit_id ?? undefined);
  if (
    person.status !== "active" ||
    !(await subtree(c.db, unit, at)).includes(person.org_unit_id)
  )
    rule("Choose an active supervisor in the team's branch");
  const assignments = await history(
    c.db,
    "employee_assignments",
    "profile_id",
    id,
  );
  if (
    assignments.some(
      (a) =>
        !a.deleted_at &&
        ((ms(a.effective_from) > at && ms(a.effective_from) < to) ||
          (a.effective_to &&
            ms(a.effective_to) > at &&
            ms(a.effective_to) < to)),
    )
  )
    rule("Future employee assignment needs revalidation");
  instant(from);
}
