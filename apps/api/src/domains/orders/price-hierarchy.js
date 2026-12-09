import { fail } from "./validation.js";

/** Software defaults, awaiting Sunpride confirmation. No tax rate or conversion is implied.
 * Codes are customer_profiles authorities, NOT outlets.channel (the legacy list key).
 * Change this single configuration when the client confirms a different interpretation. */
export const DEFAULT_PRICE_HIERARCHY = Object.freeze({
  label: "Default, awaiting Sunpride confirmation",
  order: Object.freeze(["customer", "price_list", "general", "plant"]),
  vatProcedures: Object.freeze(
    /** @type {Record<string,string>} */ ({ 1: "exclusive", 2: "inclusive" }),
  ),
  priceList: "Customer price-list assignment",
  plant: "Customer delivering plant",
});
export const COMBINATION_LABELS = Object.freeze(
  /** @type {Record<string,string>} */ ({
    customer: "Sales Org./Dist. Channel/Customer/Material",
    price_list: "Sales Org./Dist. Channel/Pricelist/Material",
    general: "Sales Org./Dist. Channel/Material",
    plant: "Sales Org./Dist. Channel/Plant/Material",
  }),
);

/** Callers must authorize outlet access before exposing this trace.
 * @param {any} db @param {{organizationId:string,productId:string,uom:string,outletId?:string|null,at:number}} q */
export async function priceHierarchy(db, q) {
  const [profile] = q.outletId
    ? await db`select p.* from customer_profiles p join outlets o on o.id=p.outlet_id
      where p.outlet_id=${q.outletId} and o.organization_id=${q.organizationId} and o.deleted_at is null and p.deleted_at is null`
    : [];
  const vatBasis =
    DEFAULT_PRICE_HIERARCHY.vatProcedures[profile?.pricing_procedure_code];
  const reason = !profile
    ? "No customer pricing profile"
    : !vatBasis
      ? "Pricing procedure has no confirmed VAT basis"
      : !profile.sales_org_code || !profile.distribution_channel_code
        ? "Customer sales organization or distribution channel is missing"
        : null;
  const rows = reason
    ? []
    : await db`select * from price_conditions where organization_id=${q.organizationId}
    and sales_org_code=${profile.sales_org_code} and distribution_channel_code=${profile.distribution_channel_code}
    and vat_basis=${vatBasis} and product_id=${q.productId} and uom=${q.uom} and deleted_at is null
    and effective_from<=${new Date(q.at)} and (effective_to is null or effective_to>${new Date(q.at)})
    and (combination='general' or (combination='customer' and outlet_id=${q.outletId})
      or (combination='price_list' and price_list_code=${profile.price_list_code ?? null})
      or (combination='plant' and plant_code=${profile.delivering_plant_code ?? null}))`;
  let selected = false;
  let price = null;
  const attempts = DEFAULT_PRICE_HIERARCHY.order.map((combination) => {
    const candidates = rows.filter(
      (/** @type {any} */ r) => r.combination === combination,
    );
    if (candidates.length > 1)
      fail("Overlapping price conditions need office review");
    const row = candidates[0];
    const missing =
      combination === "price_list" && !profile?.price_list_code
        ? "Customer has no price-list assignment"
        : combination === "plant" && !profile?.delivering_plant_code
          ? "Customer has no delivering plant"
          : null;
    const matched = Boolean(row) && !selected;
    if (matched) {
      selected = true;
      price = {
        unitPriceCentavos: Number(row.unit_price_minor),
        priceListId: null,
        source: row.source === "sample" ? "hierarchy_sample" : "hierarchy",
        conditionId: row.id,
        combination,
        vatBasis,
        taxInclusive: vatBasis === "inclusive",
        sourceLabel: `${row.source === "sample" ? "Sample · " : ""}${{ customer: "Customer price", price_list: "Customer price-list price", general: "Material price", plant: "Plant price" }[combination]} · ${vatBasis === "inclusive" ? "VAT inclusive" : "before VAT"}`,
        effectiveFrom: +new Date(row.effective_from),
        effectiveTo: row.effective_to ? +new Date(row.effective_to) : null,
      };
    }
    return {
      combination,
      label: COMBINATION_LABELS[combination],
      matched,
      reason:
        reason ??
        missing ??
        (matched
          ? "Applied"
          : row
            ? "A higher level matched first"
            : "No active price for this material, unit and VAT basis on this date"),
      conditionId: row?.id ?? null,
      unitPriceCentavos: row ? Number(row.unit_price_minor) : null,
    };
  });
  return {
    config: DEFAULT_PRICE_HIERARCHY,
    vatBasis: vatBasis ?? null,
    reason,
    attempts,
    price,
  };
}
