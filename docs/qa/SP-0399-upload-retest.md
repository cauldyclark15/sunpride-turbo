# Product and price upload retest — SP-0399

## Scope and evidence

This is a software retest using clearly marked, invented sample records. It is not proof
that Ms Suez's original file now works, and it is not a change to Sunpride's pricing policy.
No original failed file or expected price example was attached to SP-0399.

Read before the change:

- Loren's 18 December 2026 process flow and Phase 1 delivery approach: F-015 is the
  product/pack/unit master; F-016 is the price/condition master, both in Wave 0.
- The 18 December meeting notes, transcript excerpts and screens-review notes keep
  products/pricing in Wave 0 and route-sales execution in Wave 1.
- The 22 December sprint-planning notes and transcript at 00:32:54–00:37:04 report
  old text units and price-template/customer-price-list upload problems. They do not
  specify the failed rows or authorize a new conversion or pricing rule.

## Products

Where: Imports > Products.

1. Download Template. Use the same product code as the existing product.
2. Enter an active unit code or its full saved name in the base-unit column. Full names
   match without letter-case or outer-space differences; a name shared by multiple
   units needs its code. Selling units use the same matching, separated by semicolons.
3. Choose the file and select Preview file. A rejected row shows its row number,
   unit column, entered unit and available active codes/names. Correct the file and
   choose it again.
4. Select Load rows once there are no errors. The original product identity is kept.
   A matching old text unit is linked to the saved unit; its quantity scale and posted
   stock history are not converted or rewritten.
5. If the old stock unit is unknown or disagrees with stored stock facts, do not guess
   a replacement or delete/recreate the product. Ask the office to confirm the unit.

Sample proof covered an old `Piece` product becoming linked to `PC (Piece)` while
retaining its original identity and movement line. Unknown/hidden/ambiguous units and
incompatible unit/tracking changes were refused. A legacy quantity scale of 100 was
preserved even when the saved unit has three decimal places; no stock was rescaled.

## Price lists

Where: Imports > Prices.

1. Download this page's Template. It is different from the price-conditions template.
2. Enter the intended price-list code, channel and effective date. Use the exact selling
   unit code; load/fix the products first.
3. Amounts in this template are whole centavos, not pesos. Use Sunpride's own approved
   amounts, not the invented values in the automated tests.
4. Preview file, then Load rows. Rejected price-row numbers point back to the uploaded
   sheet, including its header and blank rows.

Sample proof uploaded one invented 1,250-centavo price, safely replayed it, then added
an invented later 1,350-centavo price. Both versions remained stored. A bad unit refused
the upload without altering either price.

## Price conditions and customer prices

Where: Prices > Price conditions > Upload price conditions.

1. Download price conditions template from this page, not Imports > Prices.
2. Use the existing customer/product/sales-organization/channel/price-list codes and
   approved price facts. This template's amount is in pesos, not centavos.
3. Check file does not save prices. Correct every marked row before Upload checked prices.
4. Existing price periods are not silently overwritten. Use the existing Replace/end-date
   actions for an intended dated correction; do not invent a new pricing interpretation.

Sample proof uploaded customer-level and price-list-level conditions with source `sample`,
read them back, and replayed the exact file without duplication. Existing regression tests
also checked all four supported levels, both VAT bases, bad rows, overlaps and stale previews.
No policy, amount, conversion, hierarchy or tax configuration was changed by SP-0399.

## What Sunpride needs to supply if the original pricing upload still fails

Please attach each failed file, the message shown on screen, and one row with its expected
result. For a price example, identify the customer, product, selling unit and effective date.
This is our diagnostic request, not a data-delivery obligation stated in the Phase 1 deck.

## Verification boundaries

- Real local HTTP and PostgreSQL with persisted sample users; no pricing/identity mocks in
  the SP-0399 integration suite.
- Actual local browser file selection, preview and upload for products, price lists and
  customer/price-list conditions, backed by readback of the same product and stock history.
- Web component tests use mocked network responses to check displayed row numbers and guidance.
- No production records, phone installation, Android emulator, iOS work or live-site publication.
