# SP-0423 shared tables: software and release proof

## Scope and verdict

Implementation is in place for the Orders, Products, Prices, Imports, Stock, Inventory, Modern trade and Store POS table adapters in this change. Acceptance against the current issue brief is PARTIAL: authenticated local sample-data checks cover representative tables, but the requested every-table before/after and every-heading/filter/action proof is incomplete. This is not a production deployment or Sunpride acceptance.

The earlier continuation report treated representative proof as sufficient and assigned the rest to SP-0426. The current brief does not waive this issue's own proof requirement, so that earlier DONE verdict is not carried forward. The source inventory has 55 RecordTable declaration sites, plus the direct Orders ListPage. Parameterized sites render more than one runtime table, so this is not a claim of exactly 56 runtime tables. Eleven distinct tables have laptop/phone-width pictures. The 45 adapter sites not individually pictured are explicitly listed below and remain part of this issue's acceptance checklist.

## Fixes completed in the continuation

- Preserved the interrupted work in a commit and backup branch, then rebased it. Kept main's stateKey/initialSort and legacy-export behavior while retaining the existing embedded table URL keys.
- Investigated the missing From tag. The tag existed with a human date, for example `Remove From: Jan 1, 2099`; the old browser script incorrectly expected an ISO date. A separate real defect was found: Products read `_creationTime`, while the actual catalog response supplies `createdAt`. Date display, sorting and both date filters now use the actual timestamp, with a legacy fallback.
- Finished shared tables for embedded count-review lines, captured phone orders needing review, recent decisions, register void/refund requests, deposits, reading journals and replenishments. Existing work actions and authorization checks remain. The recent-decision view retains its existing report window; its download explicitly does not claim the full decision history.
- Removed the remaining field-order review and register-detail display truncation. Preserved existing parent/register/period contexts and workflow guards.
- A fresh download receiving a genuine 401/403 now removes cached table rows, choices, selected rows and open details. A refused continuation creates no partial file.
- Count review keeps blind expected/difference/value facts out of table and download columns. Its final action stays above the phone navigation and horizontal controls; the last Review action is reachable.
- No native app source, iOS target, business policy or required field was added or changed by this issue.

## How to try it

1. Open Setup > Master lists > Master data > Products. Search a product, open Filters and use Status, Category, Unit, From and To. Check that the removable tags match, removing one leaves the others, and Clear all restores the full list. In particular, use the product's actual date in both From and To: matching products must remain.
2. Open Prices > Price lists and open a list. Click Price twice to reverse the order. Move between pages, tick a row on each page and open Download. Compare All records, Only filtered and Only selected with the list count in both Excel and CSV.
3. Open Orders and open an order. The line table has independent search, filters and pages. Opening a line shows its details inside the existing order window, not a second modal. Close the line and confirm the order and its filters remain.
4. Open Stock > Transfers and a transfer. Product lines and batches have independent controls. Open a row, close it and return to the same filtered result.
5. Open Stock > Counts > Review as a permitted reviewer. The summary remains above the shared line table. The counter must not receive the review facts. On a narrow screen, scroll to the actual end of the table and check Review and the approval footer clear the bottom controls.
6. For any list, open Download without selecting a row, then with filters and with selected rows. Files must include every permitted page in the selected scope, not only the visible page. Required report periods and parent records remain part of the scope.

## Real evidence

All paths below are local evidence files, not public downloads. They contain sample business records. Do not publish session-storage or private fixture files from their parent directory.

Evidence root: `/home/jc/.hermes/cache/scratch/sp423/`.

- `browser/proof-results.json`: retained successful before/after parent-page proofs for Orders, Products, stock on hand, stock card, expiry and price conditions. Each has 51 sample rows with 50/1 pages, search, representative sorting, row open/return, Clear all, and parsed All/Filtered/Selected CSV and Excel. Products/conditions also exercise Edit then Cancel. Before images use archived baseline `a96b6ddd4f7b435f6743778dbd5f399962e948a3` with the same sample data.
- `continued-browser/results.json`: seven passed continuation cases: positive/negative dates plus combined filters; list prices; order lines; transfer lines; transfer batches; count-review lines; genuine refused-access/continuation checks.
- Each additional embedded table has 51 rows and 50/1 pages, both directions of a representative heading, cross-page selection of two rows, search to one row, open/close preserving URL state, and real All 51 / Filtered 1 / Selected 2 CSV and XLSX files parsed and compared. Price sorting is independently compared with raw numeric API prices. CSV formula-prefix escaping is deliberately accounted for when comparing negative quantity/peso text with literal Excel strings.
- Products From and To exclusion checks each returned zero rows; both bounds on the actual Manila creation date kept the matching product. Search + category + status + both dates produced five independently removable tags and one matching row; Clear all restored 51.
- The real counter's count-review request returned 403. With an authorized list already in memory, withholding authentication from the next actual API request produced 401; no file, cached rows, selection or download choices remained. The continuation case had a genuine 200 first page then 401, and no partial file. These are transport fault-injection checks against the real API, not fabricated response bodies or a production permission change.
- `continued-browser/count-footer-proof.json`: actual viewport and element geometry at the real overflow-container bottom; the last Review action was unobscured, opened its drawer, and the approval footer cleared bottom controls.
- `continued-gate-results.json`: machine-parsed gate totals and source logs. API totals combine retained unchanged-file evidence with the latest changed-file results; they are not represented as a new full run.

### Individually pictured tables

| Table                      | Evidence prefix                                                  | Before and after | Laptop and phone width |
| -------------------------- | ---------------------------------------------------------------- | ---------------- | ---------------------- |
| Orders                     | `browser/*-orders-*`                                             | Yes              | Yes                    |
| Products                   | `browser/*-products-*`, `continued-browser/products-combined-*`  | Yes              | Yes                    |
| Stock on hand              | `browser/*-stock-*`                                              | Yes              | Yes                    |
| Stock card                 | `browser/*-stock-card-*`                                         | Yes              | Yes                    |
| Expiry                     | `browser/*-expiry-*`                                             | Yes              | Yes                    |
| Price conditions           | `browser/*-conditions-*`                                         | Yes              | Yes                    |
| Prices within a price list | `continued-browser/list-prices-*`                                | After only       | Yes                    |
| Order lines                | `continued-browser/order-lines-*`                                | After only       | Yes                    |
| Transfer product lines     | `continued-browser/transfer-lines-*`                             | After only       | Yes                    |
| Transfer batches           | `continued-browser/transfer-batches-*`                           | After only       | Yes                    |
| Count-review lines         | `continued-browser/count-review-lines-*`, `count-footer-phone-*` | After only       | Yes                    |

Phone width means Chromium at 390 × 844, not a physical-phone result. Laptop width is 1440 × 1000. Screenshots were inspected as images; counts and downloaded contents were checked separately.

## Individual pictures still required in SP-0426

Every entry below is implemented but not individually pictured. Paths are relative to `apps/web/src/components/`. A parameterized row denotes the named variants, not a single accepted runtime table.

| Table / variants                                             | Source                                  |
| ------------------------------------------------------------ | --------------------------------------- |
| Customer upload problems (parameterized helper)              | `customer-upload/upload-tables.tsx:49`  |
| Customer upload preview                                      | `customer-upload/upload-tables.tsx:117` |
| Customer upload history                                      | `customer-upload/upload-tables.tsx:228` |
| Customer upload saved results                                | `customer-upload/upload-tables.tsx:303` |
| Tax by day                                                   | `fiscal/tax-period-summary.tsx:133`     |
| Operational/product upload errors, each kind                 | `imports-workspace.tsx:172`             |
| Upload history                                               | `imports-workspace.tsx:729`             |
| Inventory overview stock                                     | `inventory-workspace.tsx:670`           |
| Inventory document queues: transfers, adjustments and counts | `inventory-workspace.tsx:1253`          |
| Inventory movement lines                                     | `inventory-workspace.tsx:1394`          |
| Modern trade deductions                                      | `modern-trade/deductions.tsx:200`       |
| Modern trade purchase-order intake                           | `modern-trade/intake.tsx:113`           |
| Modern trade mappings                                        | `modern-trade/settings-tables.tsx:73`   |
| Modern trade deduction types                                 | `modern-trade/settings-tables.tsx:142`  |
| Modern trade branch bindings                                 | `modern-trade/settings-tables.tsx:191`  |
| Modern trade portal access settings                          | `modern-trade/settings-tables.tsx:230`  |
| Modern trade terms                                           | `modern-trade/terms.tsx:345`            |
| My counts and counts to review                               | `ops/counts/my-counts.tsx:124`          |
| Decide waiting approvals                                     | `ops/decide/decide-inbox.tsx:355`       |
| Decide recent decisions                                      | `ops/decide/decide-inbox.tsx:459`       |
| Receipts                                                     | `ops/receipts/receipts-screen.tsx:63`   |
| Expected deliveries                                          | `ops/receive/receive-queue.tsx:186`     |
| Receiving: inbound transfers and van load-ins                | `ops/receive/receive-queue.tsx:218`     |
| Receiving history                                            | `ops/receive/receive-queue.tsx:262`     |
| Bad-order requests                                           | `ops/stock/bad-orders.tsx:139`          |
| Stock awaiting disposition                                   | `ops/stock/bad-orders.tsx:219`          |
| Transfer directory                                           | `ops/transfers/transfers-list.tsx:114`  |
| Captured phone-order review                                  | `orders/orders-workspace.tsx:294`       |
| Outside-call orders                                          | `outside-call-orders.tsx:155`           |
| Price-condition upload results                               | `pricing/condition-file-upload.tsx:46`  |
| VAT-exempt products                                          | `pricing/price-conditions.tsx:787`      |
| Price-list directory                                         | `pricing/pricing-workspace.tsx:716`     |
| Prices by product / matrix                                   | `pricing/pricing-workspace.tsx:851`     |
| Promotions                                                   | `pricing/pricing-workspace.tsx:918`     |
| Cash movements                                               | `storepos/cash-movements.tsx:76`        |
| Store void/refund requests                                   | `storepos/operations-tables.tsx:36`     |
| Store deposits                                               | `storepos/operations-tables.tsx:116`    |
| Store X/Z reading journals                                   | `storepos/operations-tables.tsx:239`    |
| Store replenishments                                         | `storepos/operations-tables.tsx:318`    |
| Supervisor approvals                                         | `storepos/overrides-review.tsx:37`      |
| Z-reading history                                            | `storepos/reading-sheet.tsx:79`         |
| Store POS directory / reporting                              | `storepos/retail-workspace.tsx:386`     |
| Till builds / legacy Z records                               | `storepos/till-builds-table.tsx:15`     |
| Registers and till days                                      | `storepos/till-days.tsx:95`             |
| Cashier sessions                                             | `storepos/till-days.tsx:223`            |

The machine-readable companion is `table-checklist.json` in the evidence root. Editable capture forms, paper receipt layouts and chronological narrative audit events retain their existing workflow/print controls; they are not presented as separately verified directory tables by this checklist.

## Recovery after the rejected website checks

The landing attempt at 18:34 on 23 December failed seven website tests and did not publish. This recovery keeps both existing commits and fixes the causes: count and stock status words use the shared formatter, the training guide names Download > Excel/CSV, the return-navigation checks do not depend on HTML attribute order, and private identifiers remain forbidden in all text and attributes except the table's non-displayed row-identity attribute. No test, assertion about visible/private labels, or behavioral guarantee was dropped.

The stock summary now says Stock rows shown rather than Products/Batches shown: the same product can have separate rows in two places. Its count continues to match the table rather than falsely implying distinct products.

Fresh proof uses only the assigned API 5020 and web 5021, with the production web build and the actual isolated sample API. The earlier 51-row fixtures grew when embedded-document proof added an order and a transfer: Orders now has 52 records, stock has 102 rows and the stock card has 52 movements. The final probe reads those totals from the corresponding API responses; it does not remove sample records to fit an old assertion. Stock's three pages are 50/50/2. Other retained tables still have 51 records.

New evidence roots under the existing evidence root:

- `final-main-browser/proof-results.json`: six main tables passed, combining the three unchanged successful cases with the targeted rerun after correcting old fixture-count assertions. All/filtered/selected CSV and Excel are reparsed; the earlier failed assertions are retained in `recovery-main-browser.log`.
- `recovery-browser/results.json`: six successful date/embedded cases and the preserved failed network-interception attempt. That failure was in the probe: production service-worker requests bypassed its route handler, so no denial was injected.
- `recovery-browser/denial-diagnostic.json`: the actual denial probe passes with service workers blocked for interception. Clearing only the proof browser's cookie gives genuine 200/200/401 reads; a genuine successful cursor followed by an unauthenticated cursor gives 200/401. No retained rows, choices, selection or partial file remain. No API body was fabricated.
- `final-walkthrough/result.json`: successful recorded Products flow with 51/1/2 scopes in both formats, page transitions, combined filters, tag removal, row open/return and phone-width Edit/Cancel. The 18.96-second playable recording and four visually reviewed screenshots were copied to the required proof directory. The manifest is `/home/jc/cnc/_plans/sunpride-lanes/sp-423-proof.json`; it explicitly describes only this verified subset and was not posted.

The complete website suite passed 2,169 tests with one existing optional plan/actual integration-proof skip. TypeScript, ESLint, production build, formatting, secret audit and the failed-file regression checks also passed; exact provenance is in the lane report. The required per-table before/after and exhaustive interaction coverage is still incomplete, so acceptance remains PARTIAL.

## Physical-phone gap

A new bounded 45-second attempt through the required `phone.sh` wrapper also timed out without acquiring a phone during recovery. Neither phone nor another session was interrupted. The earlier bounded 75-second attempt likewise did not acquire a free phone. No emulator, native install, beta app reset or phone security change was attempted.

Still unproved on both Redmi and H10: actual-device browser sign-in to this local version, card/control ergonomics, keyboard interaction with date/search, selected-row downloads and opening the saved files, and final-action clearance with their actual navigation bars. The corresponding desktop-browser phone-width behavior is proved above. No native code changed, so native build/instrumentation is not asserted or needed for this web change.

## Client sources and differences

The retained source review and the continuation search covered Loren's flowcharts, the Phase 1 delivery approach, the 18 December alignment, 21 December checkpoint, and 22 December sprint-planning notes/transcript plus review. The 22 December transcript at 00:40:34 and 00:42:44 calls for complete/separate-column exports and click-to-open rows; 00:44:29 asks for screen evidence and internal testing.

The newer meetings prioritize route sales without a plan; no approved-plan prerequisite is introduced from the older flowchart. Screen evidence and internal sample testing do not replace the client's restart from step 1 after publication. The unresolved pricing-policy discussion is not treated as a rule.
