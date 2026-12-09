import {
  requireCapability,
  requireNationalScope,
} from "../../core/capabilities.js";
import { sapOwnsPrices } from "./price-ownership.js";
import { fail, ORGANIZATION, text } from "./validation.js";
import { hooks } from "../../core/hooks.js";
import { forbidden } from "../../core/errors.js";

/** Price conditions explicitly require national scope; the general office helper also
 * admits cross-scope testers, so retain the contract's narrower money-maintenance boundary.
 * @param {any} c @param {string[]} allowed */
export async function nationalPriceScope(c, allowed) {
  await requireNationalScope(c, allowed);
  if (
    c.actor.role !== "super_admin" &&
    (!c.actor.orgUnitId || c.actor.orgUnitId !== (await hooks.rootUnitId(c.db)))
  )
    throw forbidden(
      "Price conditions are maintained at national office scope",
      "out_of_scope",
    );
}

/** Same nationwide price-maintenance authority as price lists. @param {any} c */
export async function authorizeConditions(c) {
  await requireCapability(c, "masterdata.manage");
  await nationalPriceScope(c, ["admin", "operations"]);
}
/** @param {any} c */
export function officeConditions(c) {
  if (sapOwnsPrices(c.env))
    fail("SAP owns prices; use the replicated conditions", "sap_read_only");
}
/** Nullable assignment is office-owned, including customer imports. @param {any} c @param {any} value */
export async function validatePriceListAssignment(c, value) {
  await authorizeConditions(c);
  officeConditions(c);
  if (value == null || value === "") return null;
  const code = text(value, "Price list code", 80);
  const [list] =
    await c.db`select id from price_lists where organization_id=${ORGANIZATION} and code=${code} and deleted_at is null`;
  if (!list) fail("Choose an existing price list code");
  return code;
}
