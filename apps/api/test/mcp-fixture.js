import { monthBounds } from "../src/domains/coverage/model.js";
import { digest } from "../src/domains/coverage/workflow.js";

/** Commercial tests seed their unrelated MCP prerequisite explicitly. This is
 * a signed fixture, NOT evidence of the coverage approval workflow (that is
 * exercised through public commands in monthly-plotting.test.js).
 * @param {any} db @param {string} profileId @param {string} unitId @param {string} day */
export async function seedApprovedMcp(db, profileId, unitId, day) {
  const month = day.slice(0, 7),
    { from, to } = monthBounds(month);
  const [existing] =
    await db`select id from coverage_plans where assignee_profile_id=${profileId} and local_month=${month} and status in ('approved','active') and deleted_at is null limit 1`;
  if (existing) return existing.id;
  const id = crypto.randomUUID(),
    at = from - 1;
  const [v] =
    await db`select coalesce(max(version),0)+1 n from coverage_plans where assignee_profile_id=${profileId} and local_month=${month}`;
  const signed = {
    plan: {
      id,
      version: v.n,
      assignee: profileId,
      unit: unitId,
      month,
      effectiveFrom: from,
      effectiveTo: to,
    },
    slots: [],
  };
  const hash = digest(signed),
    signature = `${id}:${v.n}:SAMPLE-MCP:${at}:${hash}`;
  await db`insert into coverage_plans(id,organization_id,assignee_profile_id,local_month,version,cycle_type,org_unit_id,requested_from,requested_to,effective_from,effective_to,status,prepared_by,prepared_at,approved_by,approved_at,approval_signature,content_revision,content_hash,signed_content,created_by,updated_by)
    values(${id},'sunpride',${profileId},${month},${v.n},'monthly',${unitId},${new Date(from)},${new Date(to)},${new Date(from)},${new Date(to)},'approved','SAMPLE-MCP',${new Date(at)},'SAMPLE-MCP',${new Date(at)},${signature},1,${hash},${signed},'SAMPLE-MCP','SAMPLE-MCP')`;
  return id;
}
