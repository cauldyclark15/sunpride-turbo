/** SP-0317: the one governed, dated VAT rate for office price conditions.
 * Sunpride (Ms Suez, Viber 10 Dec 2026): VAT-exclusive prices on non-exempt items add 12%;
 * VAT-exempt items carry no VAT amount and no VAT rate. VAT-inclusive prices stay as entered.
 * Add a new dated row for a future rate change; never edit a past row. */
export const VAT_POLICY = Object.freeze({
  taxCode: "VAT12",
  exemptTaxCode: "VAT-EXEMPT",
  rates: Object.freeze([
    Object.freeze({
      rateBasisPoints: 1200,
      effectiveFrom: Date.parse("2006-02-01T00:00:00+08:00"),
      effectiveTo: /** @type {number|null} */ (null),
      sourceRef:
        "Philippine 12% VAT; confirmed by Sunpride (Ms Suez) 10 Dec 2026",
    }),
  ]),
});

/** Rate in basis points on a date, or null when no governed rate covers it. @param {number} at */
export function vatRateAt(at) {
  const row = VAT_POLICY.rates.find(
    (r) =>
      r.effectiveFrom <= at && (r.effectiveTo === null || at < r.effectiveTo),
  );
  return row ? row.rateBasisPoints : null;
}

/** Per-unit VAT on a before-VAT amount, rounded half-up to the centavo exactly as the
 * existing SAP exclusive quote and receipt split do. @param {number} netCentavos @param {number} bps */
export function vatOnNet(netCentavos, bps) {
  return Number((BigInt(netCentavos) * BigInt(bps) + 5000n) / 10000n);
}
