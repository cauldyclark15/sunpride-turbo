# Material price conditions (SP-0317)

## Sunpride's confirmed rules

Ms Suez (Sunpride, Viber "Sunpride<>CNC", 10 December 2026) confirmed every point below, and JC activated them the same day. They are client policy, not software defaults.

1. If a material has prices at more than one level, the first available one wins, in this order:
   1. Sales Org./Dist. Channel/Customer/Material
   2. Sales Org./Dist. Channel/Pricelist/Material
   3. Sales Org./Dist. Channel/Material (general material price)
   4. Sales Org./Dist. Channel/Plant/Material
2. Pricelist is the price-list code assigned to the customer (`customer_profiles.price_list_code`, validated against `price_lists.code`). It is not inferred from the store's legacy channel. The code is a condition key; the condition's own date interval governs it.
3. Plant is the customer's delivering plant (`customer_profiles.delivering_plant_code`, checked against the sales organization's delivering-plant references). It is not a truck, warehouse or inventory location.
4. VAT inclusive or exclusive follows the customer's pricing procedure. The codes were read from the live customer reference list (`customer_reference_values`, list `pricing_procedure`) on 10 December 2026: `1` = "Standard Exclusive Tax" → VAT exclusive, `2` = "Standard Inclusive Tax" → VAT inclusive. At that time 925 customers used `1`, 373 used `2` and 55 had none. A missing or other procedure skips the hierarchy and keeps the existing price-list/account/SAP resolution; Check a price explains that fallback.
5. VAT-exclusive prices on non-exempt materials add 12% VAT. VAT-exempt materials get no VAT amount and no VAT rate (Ms Suez: "For Vat-ex prices there will be no vat amount or rate for vat-exempt items"; "12% rate Sir.").

Customer means the store's `outlets.id` with its `customer_profiles` record. Sales organization and distribution channel mean `customer_profiles.sales_org_code` and `distribution_channel_code`; `outlets.channel` remains the separate legacy selling/list key.

`PRICE_HIERARCHY` in `apps/api/src/domains/orders/price-hierarchy.js` holds the order and the procedure mapping. The first active exact material/unit/VAT-basis match wins. There is no currency or unit conversion.

## Tax facts

- The 12% rate lives in one dated configuration, `VAT_POLICY` in `apps/api/src/domains/orders/vat-policy.js` (`rateBasisPoints: 1200`, effective from 1 February 2006, with a source reference to Ms Suez's confirmation). A future rate change is a new dated row, never an edit. `vatRateAt(at)` returns null for a date with no row.
- VAT-exempt marker: before this change no product/material master field, SAP material field or fiscal tax category marked a material as VAT exempt (the SAP condition replica carries its own `taxTreatment` per condition, and the customer master's `tax_classification` is a customer field, not a material one). Migration `0863_product_vat_exempt.sql` therefore adds the minimal office-maintained `products.vat_exempt boolean not null default false`. Every material is NOT exempt until national pricing staff mark it at Prices > Price conditions > VAT-exempt materials (`POST /api/v1/pricing/conditions/vat-exempt`, same national authority as price conditions, audited as `product.vat_exempt`). The column is outside the SAP read-only guard, so SAP replication never overwrites it. A change fences cached Field snapshots (day manifest).
- Exclusive, not exempt: per unit, VAT = round half-up(net × 12%) and the selling (gross) amount = net + VAT. This is the same per-unit rounding as the existing SAP exclusive quote; receipts split the line exactly as they already do for SAP exclusive prices (gross × net / selling, half-up).
- Exclusive, exempt: selling amount = net, treatment `exempt`, rate 0, VAT 0.
- Inclusive, not exempt: used as entered (gross); receipts derive the VAT portion 12/112 as they already do. Inclusive, exempt: as entered, treatment `exempt`.
- A condition result carries the same quote facts as an SAP condition: `unitPriceCentavos` (gross selling amount), `taxInclusive:true`, `sourceTaxInclusive`, `sourceUnitPriceCentavos` (the amount entered), `taxTreatment`, `taxBasisPoints`, `taxCode` (`VAT12` / `VAT-EXEMPT`), plus `conditionId`, `combination`, `vatBasis`, `vatExempt`, `grossKnown`, `unitVatCentavos`, `sourceName` and `sourceLabel` (`source='hierarchy'` or `'hierarchy_sample'`, `priceListId:null`).
- The safety refusal remains only where tax facts genuinely lack: if no dated VAT rate covers the price date, an exclusive non-exempt amount stays before VAT (`grossKnown:false`); the quote sets `requiresVatCalculation`, credit stays unknown, and Van skips that price.

## Orders and credit

Exclusive-price orders count their gross (net + 12%, or net for exempt materials) for credit-limit checks, approval totals and Field advisory credit. Existing saved orders are never rewritten: an order saved under the earlier before-VAT handling keeps `requiresVatCalculation` and its frozen amounts, and approval tells the office to create a corrected order. Queued phone orders are quantity-only and are repriced by the server when they arrive.

## Van selling

Selling lives in the Field app (the separate Van app is frozen). The Van trip projection includes office condition prices that have complete tax facts. The price line carries the gross amount, and its printed price-list name is the price source (for example "Sample · Material price", printed on the receipt as "Prices: …"). `policy.fiscal.taxQuotes` carries the same rows the SAP quotes use (treatment, rate, before-VAT amount, selling amount, and the condition id as `sourceKey`), so the unchanged phone fiscal code splits VATable / VAT / VAT-exempt exactly like the server. The sale writer records `priceSource`, `priceConditionId`, `priceCombination`, `priceVatBasis` and `priceSourceLabel` on each line, and the fiscal tax lines use the condition id as `sourceKey`, so the issued fiscal document keeps the price source. All of this is additive; old builds parse the same keys.

## Office maintenance

Prices > Price conditions states the rules above, lists maintained versions with filters, adds one material or imports up to 100 rows (`material code,unit,whole centavos`, no header; one bad row leaves all unchanged), and replaces / end-dates with history (no delete or in-place amount edit; overlaps refused by the writer and an exclusion constraint). VAT-exempt materials lists and maintains the exempt marker. Check a price shows the customer's pricing procedure, the four attempts and, for the applied price, the price before VAT, VAT (12% or none for exempt) and the selling price.

Customers > open a customer > Customer price list maintains or clears the assignment; the customer upload accepts an optional Price list code column (leading zeros preserved; older templates can omit it). All changes are audited. Reading needs national office scope; maintenance needs `masterdata.manage` plus national Admin/Operations (Super Admin allowed). Area-scoped editors cannot change nationwide prices.

## Field sync and Android compatibility

Field sync keeps the strict legacy `orderTerms.lines` shape (now carrying the gross amount). Metadata travels inside the optional `orderTerms.schemes.prices` objects, now also `grossKnown`, `vatExempt`, `netUnitCentavos` and `vatRateBasisPoints`. Field order screens show the server's source label. An exclusive price with `grossKnown:true` counts normally in totals and advisory credit; only an exclusive amount without a known gross (an older snapshot) still shows "before VAT · VAT not calculated" and leaves credit to the office. Older installed builds ignore the new keys; every exclusive label contains "before VAT", so they do not append it twice, although an older build still leaves advisory credit to the office for exclusive prices. Server review is authoritative either way.

The price-condition change sequence, manifest triggers (customer profile edits, VAT-exempt marker) and the active-date manifest fence invalidate stale price snapshots. Existing saved drafts, immutable quantity-only intents, receipts and queues are not rewritten.

## Price-condition file upload (SP-0351)

Prices > Price conditions now has a blank CSV template, a separate eight-row example download and a real file chooser. The shared contract is `packages/import-templates/src/price-conditions.js`. It accepts 1–100 rows / 256 KB, exact headings, text codes, `customer|price_list|material|plant`, `inclusive|exclusive`, peso prices with at most two decimal places, explicit `office|sample`, and YYYY-MM-DD Philippine-midnight dates (exclusive end; blank end is open). This is distinct from Imports > Prices, whose amount column remains whole centavos.

`POST /api/v1/pricing/conditions/upload-preview` uses the existing condition writer in nested savepoints, collects a result for every physical data row and rolls back prices, audit and sync rows. It checks maintained codes, customer keys, active materials, selling units, dates and overlaps, including earlier rows in the same file. `POST …/upload` rechecks everything under the pricing lock and saves all rows together or none. Invalid uploads return structured row results without recording a successful receipt. Successful-file identity is derived server-side from the exact CSV bytes and reauthorized before replay. Existing create/replace/end/import behavior is retained.

The office guide is Guides > For the office > Load products and prices (`/docs/sunpride-products-and-prices.pdf`); its markdown and real sample-screen captures are under `docs/guides/site/`. No production products or prices are seeded by this feature.

The real guide walkthrough also found Imports > Prices exceeding the command's 160-character request-key bound. Business imports now hash the complete file/settings identity with SHA-256 to a bounded key; the same correction applies to the sibling Sales targets path, without changing either payload or server replay validation.

## Data

No migration inserts prices, assigns customers or marks materials exempt. Verification data is labelled SAMPLE SP-0317 (`source='sample'`) in isolated test databases only.

iOS is on hold. Production landing, signed Field distribution (Drive plus both Play test tracks) and installed-device proof belong to the release owner.
