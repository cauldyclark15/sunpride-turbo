import { ApiError } from "../../core/errors.js";
import { code, insert, required, rule } from "./model.js";

/** @typedef {import('./model.js').Ctx} Ctx */
/** @typedef {import('./model.js').Row} Row */

// Job titles are data, not permission grants. Creation runs inside the org command
// transaction/lock, with admin.manage and national-scope checks before this writer.
/** @param {Ctx} c @param {Row} b */
export async function createPosition(c, b) {
  const positionCode = code(b.code);
  const label = required(b.label, "Position name", 200).replace(/\s+/g, " ");
  const category = required(b.category, "Category", 30);
  if (
    !["leadership", "supervisory", "specialist", "field", "support"].includes(
      category,
    )
  )
    rule("Choose a position category");
  const [duplicate] =
    await c.db`select id from positions where organization_id='sunpride' and (upper(code)=${positionCode} or lower(regexp_replace(trim(label), '\\s+', ' ', 'g'))=lower(${label})) limit 1`;
  if (duplicate)
    throw new ApiError(
      "conflict",
      409,
      "A position with this code or name already exists. Choose the existing position or use a different code and name.",
    );
  // Existing People and standards readers support 100 active titles. Do not let
  // an otherwise successful add make all those pickers fail on their next read.
  const [count] =
    await c.db`select count(*)::int as n from positions where organization_id='sunpride' and active`;
  if (count.n >= 100) rule("The position list is full (100 active positions).");
  const row = await insert(c.db, "positions", {
    organization_id: "sunpride",
    code: positionCode,
    label,
    category,
    active: true,
  });
  return row.id;
}
