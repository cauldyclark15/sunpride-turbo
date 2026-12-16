import { fail } from "./validation.js";
import { VAT_POLICY, vatOnNet, vatRateAt } from "./vat-policy.js";

/** SP-0317 rules confirmed by Sunpride (Ms Suez, Viber 10 Dec 2026; activated by JC the same day).
 * Codes are customer_profiles authorities, NOT outlets.channel (the legacy list key).
 * Pricing procedure codes were read from the customer reference list:
 * 1 = "Standard Exclusive Tax", 2 = "Standard Inclusive Tax". */
export const PRICE_HIERARCHY = Object.freeze({
  label: "Sunpride's pricing rules",
  order: Object.freeze(["customer", "price_list", "general", "plant"]),
  vatProcedures: Object.freeze(
    /** @type {Record<string,string>} */ ({ 1: "exclusive", 2: "inclusive" }),
  ),
  procedureNames: Object.freeze(
    /** @type {Record<string,string>} */ ({
      1: "Standard Exclusive Tax",
      2: "Standard Inclusive Tax",
    }),
  ),
  priceList: "The price list assigned to the customer",
  plant: "The customer's delivering plant",
  vat: Object.freeze({
    rateBasisPoints:
      VAT_POLICY.rates[VAT_POLICY.rates.length - 1].rateBasisPoints,
    rule: "VAT-exclusive prices add 12% VAT unless the material is VAT exempt; VAT-inclusive prices are used as entered.",
  }),
});
export const COMBINATION_LABELS = Object.freeze(
  /** @type {Record<string,string>} */ ({
    customer: "Sales Org./Dist. Channel/Customer/Material",
    price_list: "Sales Org./Dist. Channel/Pricelist/Material",
    general: "Sales Org./Dist. Channel/Material",
    plant: "Sales Org./Dist. Channel/Plant/Material",
  }),
);
export const SOURCE_NAMES = Object.freeze(
  /** @type {Record<string,string>} */ ({
    customer: "Customer price",
    price_list: "Customer price-list price",
    general: "Material price",
    plant: "Plant price",
  }),
);
const peso = new Intl.NumberFormat("en-PH", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
/** @param {number} centavos */
const php = (centavos) => `₱${peso.format(centavos / 100)}`;

/** Governed tax facts for one condition amount. Inclusive amounts stay as entered; exclusive
 * non-exempt amounts add the dated VAT rate per unit (half-up); exempt items carry no VAT.
 * grossKnown=false only when no governed rate covers the date (the old safety refusal).
 * @param {{amount:number,vatBasis:string,exempt:boolean,at:number}} p */
export function conditionTax({ amount, vatBasis, exempt, at }) {
  const bps = vatRateAt(at);
  if (exempt)
    return {
      unitPriceCentavos: amount,
      unitVatCentavos: 0,
      grossKnown: true,
      taxTreatment: "exempt",
      taxBasisPoints: 0,
      taxCode: VAT_POLICY.exemptTaxCode,
    };
  if (bps === null)
    return {
      unitPriceCentavos: amount,
      unitVatCentavos: null,
      grossKnown: vatBasis === "inclusive",
      taxTreatment: null,
      taxBasisPoints: null,
      taxCode: null,
    };
  const denominator = BigInt(10000 + bps);
  const vat =
    vatBasis === "exclusive"
      ? vatOnNet(amount, bps)
      : amount -
        Number((BigInt(amount) * 10000n + denominator / 2n) / denominator);
  return {
    unitPriceCentavos: vatBasis === "exclusive" ? amount + vat : amount,
    unitVatCentavos: vat,
    grossKnown: true,
    taxTreatment: "vatable",
    taxBasisPoints: bps,
    taxCode: VAT_POLICY.taxCode,
  };
}

/** Callers must authorize outlet access before exposing this trace.
 * @param {any} db @param {{organizationId:string,productId:string,uom:string,outletId?:string|null,at:number}} q */
export async function priceHierarchy(db, q) {
  return (
    await priceHierarchies(db, q, [{ productId: q.productId, uom: q.uom }])
  )[0];
}

/** Read the same hierarchy for a store's whole download, inside its snapshot transaction.
 * No process-wide cache: every request sees its own dated profile, conditions and VAT facts.
 * @param {any} db
 * @param {{organizationId:string,outletId?:string|null,at:number}} q
 * @param {{productId:string,uom:string}[]} items */
export async function priceHierarchies(db, q, items) {
  if (!items.length) return [];
  const [profile] = q.outletId
    ? await db`select p.* from customer_profiles p join outlets o on o.id=p.outlet_id
      where p.outlet_id=${q.outletId} and o.organization_id=${q.organizationId} and o.deleted_at is null and p.deleted_at is null`
    : [];
  const vatBasis =
    PRICE_HIERARCHY.vatProcedures[profile?.pricing_procedure_code];
  const reason = !profile
    ? "No customer pricing profile"
    : !vatBasis
      ? "The customer's pricing procedure is not Standard Inclusive Tax or Standard Exclusive Tax"
      : !profile.sales_org_code || !profile.distribution_channel_code
        ? "Customer sales organization or distribution channel is missing"
        : null;
  const rows = reason
    ? []
    : await db`select * from price_conditions where organization_id=${q.organizationId}
    and sales_org_code=${profile.sales_org_code} and distribution_channel_code=${profile.distribution_channel_code}
    and vat_basis=${vatBasis} and product_id in ${db([...new Set(items.map((i) => i.productId))])}
    and uom in ${db([...new Set(items.map((i) => i.uom))])} and deleted_at is null
    and effective_from<=${new Date(q.at)} and (effective_to is null or effective_to>${new Date(q.at)})
    and (combination='general' or (combination='customer' and outlet_id=${q.outletId})
      or (combination='price_list' and price_list_code=${profile.price_list_code ?? null})
      or (combination='plant' and plant_code=${profile.delivering_plant_code ?? null}))`;
  const products = rows.length
    ? await db`select id,vat_exempt from products where id in ${db([...new Set(rows.map((/** @type {any} */ r) => r.product_id))])}`
    : [];
  const exempt = new Set(
    products
      .filter((/** @type {any} */ p) => p.vat_exempt === true)
      .map((/** @type {any} */ p) => p.id),
  );
  // Group by the exact product/unit pair. A condition for another requested unit
  // must never enter this item's ambiguity check or precedence decision.
  /** @type {Map<string, any[]>} */
  const byItem = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.product_id, row.uom]);
    const group = byItem.get(key) ?? [];
    group.push(row);
    byItem.set(key, group);
  }
  return items.map((item) =>
    hierarchyResult(
      profile,
      vatBasis,
      reason,
      byItem.get(JSON.stringify([item.productId, item.uom])) ?? [],
      exempt.has(item.productId),
      q.at,
    ),
  );
}

/** Shared decision/trace logic for individual quotes and grouped download quotes.
 * @param {any} profile @param {string} vatBasis @param {string|null} reason
 * @param {any[]} rows @param {boolean} exempt @param {number} at */
function hierarchyResult(profile, vatBasis, reason, rows, exempt, at) {
  let selected = false;
  /** @type {any} */ let price = null;
  const attempts = PRICE_HIERARCHY.order.map((combination) => {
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
      const amount = Number(row.unit_price_minor);
      const tax = conditionTax({ amount, vatBasis, exempt, at });
      const sample = row.source === "sample" ? "Sample · " : "";
      // Older Field builds append "before VAT" to an exclusive label that lacks it, so every
      // exclusive label keeps that phrase while the amount shown is the gross.
      const vatText = exempt
        ? vatBasis === "exclusive"
          ? "before VAT, VAT exempt"
          : "VAT exempt"
        : vatBasis === "inclusive"
          ? "VAT inclusive"
          : tax.grossKnown
            ? `${php(amount)} before VAT + ${Number(tax.taxBasisPoints) / 100}% VAT`
            : "before VAT";
      price = {
        unitPriceCentavos: tax.unitPriceCentavos,
        priceListId: null,
        source: row.source === "sample" ? "hierarchy_sample" : "hierarchy",
        conditionId: row.id,
        combination,
        vatBasis,
        vatExempt: exempt,
        grossKnown: tax.grossKnown,
        // The selling amount is gross whenever it is known, like the SAP quote.
        taxInclusive: tax.grossKnown,
        sourceTaxInclusive: vatBasis === "inclusive",
        sourceUnitPriceCentavos: amount,
        unitVatCentavos: tax.unitVatCentavos,
        ...(tax.taxTreatment
          ? {
              taxTreatment: tax.taxTreatment,
              taxBasisPoints: tax.taxBasisPoints,
              taxCode: tax.taxCode,
            }
          : {}),
        sourceName: `${sample}${SOURCE_NAMES[combination]}`,
        sourceLabel: `${sample}${SOURCE_NAMES[combination]} · ${vatText}`,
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
    config: PRICE_HIERARCHY,
    vatBasis: vatBasis ?? null,
    pricingProcedure: profile?.pricing_procedure_code
      ? {
          code: profile.pricing_procedure_code,
          name:
            PRICE_HIERARCHY.procedureNames[profile.pricing_procedure_code] ??
            null,
        }
      : null,
    reason,
    attempts,
    price,
  };
}
