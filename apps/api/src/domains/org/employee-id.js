import { code, required, rule } from "./model.js";

// Invitations reserve IDs before first sign-in. All people writers use the same
// transaction lock, including partner writers which do not take the org lock.
const EMPLOYEE_ID_LOCK = 7343320;
export async function lockEmployeeIds(
  /** @type {import('./model.js').Db} */ db,
) {
  await db`select pg_advisory_xact_lock(${EMPLOYEE_ID_LOCK})`;
}
export const needsEmployeeId = (/** @type {string} */ role) =>
  role === "sales" || role === "manager";

/** Validate identity before any person/assignment write. Existing IDs stay immutable.
 * Caller owns the transaction; existing profiles are not validated on ordinary reads.
 * @param {import('./model.js').Db} db
 * @param {import('./model.js').Row} input
 * @param {import('./model.js').Row|null} [person]
 */
export async function employeeIdentity(db, input, person = null) {
  const value =
    input.employeeCode === undefined
      ? person?.employee_code
      : input.employeeCode;
  const mandatory =
    needsEmployeeId(input.role) || needsEmployeeId(person?.role);
  const employeeCode =
    value == null || (typeof value === "string" && !value.trim())
      ? mandatory
        ? required(value, "Employee ID", 40)
        : null
      : input.employeeCode === undefined && person?.employee_code
        ? person.employee_code
        : code(required(value, "Employee ID", 40));
  if (person?.employee_code && employeeCode !== person.employee_code)
    rule("Employee ID cannot be changed once assigned");
  if (!employeeCode) return null;
  await lockEmployeeIds(db);
  const [duplicate] = await db`select id from profiles
    where upper(btrim(employee_code))=upper(${employeeCode})
      and id<>${person?.id ?? "00000000-0000-0000-0000-000000000000"} limit 1`;
  const [reserved] = await db`select id from access_invitations
    where status='pending' and upper(btrim(employee_code))=upper(${employeeCode})
      and lower(email)<>${String(input.email ?? person?.email ?? "").toLowerCase()} limit 1`;
  if (duplicate || reserved)
    rule("Employee ID is already used by another person");
  return employeeCode;
}
