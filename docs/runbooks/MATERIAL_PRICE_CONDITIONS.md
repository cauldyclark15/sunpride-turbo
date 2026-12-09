# Material price conditions (SP-0317)

## Source and software defaults

Ms Suez's 9 December 2026 image supplies the same ordered combinations under “Price Vat Inclusive” and “Price Vat Exclusive”. It supplies no rate or amount. The implementation retains that order:

1. Sales Org./Dist. Channel/Customer/Material
2. Sales Org./Dist. Channel/Pricelist/Material
3. Sales Org./Dist. Channel/Material
4. Sales Org./Dist. Channel/Plant/Material

`DEFAULT_PRICE_HIERARCHY` in `apps/api/src/domains/orders/price-hierarchy.js` is the one exported configuration of resolution order and VAT procedure mapping. Its label, also displayed in Prices, is “Default, awaiting Sunpride confirmation”. The first active exact material/unit/VAT-basis match wins. General material prices intentionally win before Plant. There is no currency or unit conversion in price resolution.

These interpretations are software defaults, NOT confirmed Sunpride policy:

- Customer means the store's `outlets.id`, with its `customer_profiles` record (not a shared accounting-customer link).
- Sales organization and distribution channel mean `customer_profiles.sales_org_code` and `distribution_channel_code`, checked against the existing parent-scoped `customer_reference_values`. `outlets.channel` remains the separate legacy selling/list key, unchanged.
- Pricelist means the new nullable `customer_profiles.price_list_code`, validated against `price_lists.code`. It is an explicit assignment, not inferred from the store's legacy channel, and is empty for existing customers. The code is a condition key; the condition's own date interval governs it, not the legacy list's line dates.
- Plant means `customer_profiles.delivering_plant_code`, checked against the customer's sales organization's delivering-plant references. It is not a truck, warehouse or inventory location.
- Pricing procedure `1` (“Standard Exclusive Tax”) selects exclusive; `2` (“Standard Inclusive Tax”) selects inclusive. Other/missing procedures skip this hierarchy and preserve existing account/SAP resolution. The office checker explains that fallback.

No migration inserts prices or assigns real customers. Do not enter real condition amounts until JC confirms these interpretations. Verification data is labelled SAMPLE SP-0317 and conditions have `source='sample'`, in the isolated test databases only.

## Office maintenance

Prices > Price conditions lists the maintained versions and filters VAT basis, combination, sales organization, channel, material and active date. Add a single material or import up to 100 rows for the selected keys: `material code,unit,whole centavos` (no header). Imports are transactional: one bad row leaves all rows unchanged.

Replace / end-date preserves the old amount and starting instant. Replacement shortens the old interval and inserts a new version with identical keys, unit, source and VAT basis. Replacement must lie inside the old interval. End dates are exclusive. Overlapping versions are refused both by the writer and a PostgreSQL exclusion constraint. No delete or in-place amount-edit endpoint exists.

Customers > open a customer > Customer price list maintains or clears the optional assignment. The customer-upload template accepts an optional Price list code column (text, leading zeros preserved). Older templates can omit it; blank update cells keep the current assignment. Existing phone captures omit or ignore this office-only field and preserve it. All assignment changes are audited.

Check a price takes customer, material, selling unit and Manila date, explains all four attempts and displays the selected source/amount/VAT basis or the unchanged legacy fallback. Ordinary national readers can inspect; maintenance requires `masterdata.manage` plus national Admin/Operations (Super Admin is allowed). Because the general office scope helper now admits cross-scope office roles, the new condition authority explicitly checks the current national root to honor this feature's narrower scope contract. Area-scoped editors cannot change nationwide prices. Existing price-list authority is not changed.

## Tax and credit safety

Inclusive amounts remain exactly as entered, `taxInclusive:true`; exclusive amounts remain exactly as entered, `taxInclusive:false`. Neither has a tax code, rate or computed tax breakdown. Exclusive labels say “before VAT”, never imply an assumed percentage or a payable gross amount.

Any quote containing exclusive lines has `requiresVatCalculation:true` and unknown credit. It can be captured for office review, but cannot be approved/posted as a gross amount until a VAT rule and gross amount are supported. This prevents a net subtotal or partial total from certifying credit. Existing orders keep their frozen pricing snapshots and line amounts.

## Shared resolution and compatibility

`resolvePrice(db,q)` keeps its call signature and existing fields. It tries the hierarchy for an explicitly identified outlet before account/SAP resolution, adding only `conditionId`, `combination`, `vatBasis` and `sourceLabel` to a condition result (`source='hierarchy'` or `'hierarchy_sample'`, `priceListId:null`). With no match, existing resolution remains unchanged. Field order acceptance still independently prices the quantity-only work at the original service instant.

Field sync retains the strict legacy `orderTerms.lines` shape. Its synthetic list is named Price conditions. Metadata travels inside the already optional `orderTerms.schemes.prices` objects; the existing `OrderTermsCodec` validates the unchanged outer keys and stores schemes JSON, and the unchanged `NativeSchemeQuote` explicitly selects known price keys rather than rejecting unknown ones. Old builds without scheme negotiation receive the original line DTO, not unknown properties. Field Android now shows the optional source label on draft/review lines, says “before VAT” on exclusive amounts and marks mixed/exclusive totals as not tax-calculated. Its advisory credit display stays unknown if this order or another submitted same-customer/day order contains exclusive amounts. With no metadata, labels and existing credit behavior remain unchanged. New Field display support is separately built; a server projection test is not an installed-phone proof. Old clients cannot show the new per-line labels; the list name and server review remain the compatibility boundary.

The price-condition change sequence, transactional manifest triggers (including customer profile assignment edits), and active-date manifest fence invalidate stale price snapshots. A scheduled condition becoming active/expired is detected even without a new write. Existing saved drafts, immutable quantity-only intents, receipts and queues are not rewritten.

Van projection and Van Android remain unchanged: the existing projection skips prices with no `priceListId`, so hierarchy-only amounts do not become fiscal/receipt price quotes. Van cannot use these new conditions until VAT breakdown rules are supplied; do not substitute an old list or invent a rate. iOS is held.

## Needs JC (not a release blocker for these documented defaults)

- Confirm first-available fallback 1→4, with Plant last.
- Confirm Pricelist is a customer assignment, or identify the actual SAP field.
- Confirm Plant is the customer's delivering plant.
- Confirm VAT basis follows pricing procedure 1 exclusive / 2 inclusive.
- Obtain the VAT rule/rate needed for exclusive gross credit and Van receipts before those uses.

Production landing, signed Field distribution to Drive plus both Play test tracks, per-track status readback and installed-device proof belong to the release owner. A lane commit is not evidence of those steps.
