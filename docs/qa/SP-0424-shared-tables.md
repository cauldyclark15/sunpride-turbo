# SP-0424 shared-table checklist and evidence

Status: PARTIAL. The main lists and the additional detail tables below use SP-0421's existing ListPage. This does not claim that every list in the requested group is finished or that the work is published.

## Implementation and preserved workflows

RecordsTable is a typed adapter around ListPage, not a second renderer. It supplies independent URL-backed search, filters, sorting and paging; removable filter tags; complete-result selection; fresh authorized CSV/Excel reads; and click-to-open details. Legacy root query keys remain where the page already used them. Restoring a sort works in the initial render, and an old page link cannot produce an impossible range after the result shrinks.

Stock request quantities, approved quantities, loaded quantities and salesman confirmation remain separate. Approved quantities keep their emphasis; decimal units, zero, unknown approval, signed cash and frozen remittance names from SP-0427 are retained. SP-0383's Loading, Store visits and Count and cash steps and all existing writes remain. Count edits remain keyed to products across pagination. A changed audit basis or a newly closed week refuses exporting unsaved count edits.

Distributor order histories walk all existing cursor pages, including empty continuing pages. Documents no longer silently stop at 200 documents or 501 read receipts. The existing audience and grant checks remain: private office uploads stay private, a partner sees its own unpublished upload, partner readers do not see other people's receipts, and another distributor remains refused.

No iOS or Android source was changed. No new business field, permission grant, stock writer, SAP wait, offline limit or required field was added.

## Browser checklist: implemented table adapters

Each evidence key has 125 explicitly marked sample records, pages of 50 / 50 / 25, separate fact columns, both directions of every sortable heading, search, one representative value for each choice filter and both date bounds, removable tags/Clear all, all/filtered/cross-page-selected CSV and Excel parsed and compared with screen counts and contents, row open/close, sticky first desktop column, right-edge scroll and phone cards.

These are isolated production adapters with sample readers and sample Edit callbacks. They are not signed-in workflow or business-action proof. The matching parent-component pictures described below are a separate, narrower comparison.

| Group        | Table / evidence key                         | Implementation                   |
| ------------ | -------------------------------------------- | -------------------------------- |
| Vans         | Stock requests / stock-requests              | van/stock-requests.tsx           |
| Vans         | Van week / van-week                          | van/week-table.tsx               |
| Vans         | Loading overview / loading                   | van/stock-loading.tsx            |
| Vans         | Trips / van-trips                            | van/trips-workspace.tsx          |
| Vans         | Van day / van-day                            | ops/vanday/table.tsx             |
| Vans         | Stock and cash / vans-cash                   | cockpit/pages/finance-tables.tsx |
| Vans         | Trip stock / trip-stock                      | van/detail-tables.tsx            |
| Vans         | Trip receipts / trip-receipts                | van/detail-tables.tsx            |
| Vans         | Week store visits / week-visits              | van/office-tables.tsx            |
| Vans         | Weekly count/audit / week-audit              | van/office-tables.tsx            |
| Vans         | Request products / request-products          | van/request-tables.tsx           |
| Vans         | Carried stock / carried-stock                | van/request-tables.tsx           |
| Vans         | Loading products / loading-products          | van/request-tables.tsx           |
| Approvals    | Damage pending/history / damage              | van-damage-approvals.tsx         |
| Money        | Remittances / remittances                    | remittances/remittances.tsx      |
| Money        | Accounts / money                             | cockpit/pages/finance-tables.tsx |
| Money        | Invoice collection / collection-invoices     | collections-plan-panel.tsx       |
| Money        | Collector stops / collection-routes          | collections-plan-panel.tsx       |
| Money        | Collection actions / collection-actions      | collections-plan-panel.tsx       |
| Distributors | Directory / distributors                     | distributors/workspace.tsx       |
| Distributors | Claims / partner-claims                      | distributors/finance.tsx         |
| Distributors | Statement / partner-statement                | distributors/finance.tsx         |
| Distributors | Remittances / partner-remittances            | distributors/finance.tsx         |
| Distributors | Order history / partner-orders               | distributors/detail-tables.tsx   |
| Distributors | Stock health / partner-stock-health          | distributors/detail-tables.tsx   |
| Distributors | Documents / partner-documents                | distributors/detail-tables.tsx   |
| Distributors | Document readers / partner-document-receipts | distributors/detail-tables.tsx   |
| Promotions   | Campaigns / campaigns                        | tpm/tpm-workspace.tsx            |
| Promotions   | Claims / claims                              | tpm/tpm-workspace.tsx            |
| Promotions   | Liabilities / liabilities                    | tpm/tpm-workspace.tsx            |
| Promotions   | Deductions / deductions                      | tpm/tpm-workspace.tsx            |
| Promotions   | Incentive statements / incentives            | tpm/tpm-workspace.tsx            |
| Promotions   | ROI results / promotion-roi                  | tpm/detail-tables.tsx            |
| Promotions   | ROI groups / promotion-roi-groups            | tpm/detail-tables.tsx            |
| Promotions   | Margin sources / promotion-margin-sources    | tpm/detail-tables.tsx            |

Verified aggregate: 35 adapters, 361 columns sorted in both directions (722 heading checks), 170 representative filter/bound checks, 210 actual downloaded files parsed and counted, and 140 adapter screenshots.

## Matching before / after parent-component pictures

Baseline source was extracted from 15a16d6d without changing the main checkout or another branch. Both versions receive the same 125 sample records. Laptop width is 1440 px; phone width is 390 px.

| Actual parent component                | Before laptop + phone           | After laptop + phone           |
| -------------------------------------- | ------------------------------- | ------------------------------ |
| Stock request, including carried stock | parent-request-before-*.png     | parent-request-after-*.png     |
| Loading form                           | parent-loading-before-*.png     | parent-loading-after-*.png     |
| Van-week store visits                  | parent-visits-before-*.png      | parent-visits-after-*.png      |
| Office count and cash                  | parent-audit-before-*.png       | parent-audit-after-*.png       |
| Remittances                            | parent-remittances-before-*.png | parent-remittances-after-*.png |

This adds 20 matching comparison pictures, not full signed-in page proof for every table. The count-form browser check edits product 51 on page two, pages away/back, and verifies that the actual form request contains all 125 counts and converts 0.29 KG to 290 base units. That check substitutes only the HTTP success response; it does not certify an accepted business write. Authenticated API regression tests separately exercise the existing office workflow.

## Implemented, not independently browser-checklisted

- Stock-request approval product editor (shared table, exact decimal-unit conversion, unchanged decision writer).
- Collection promises and cheques; nested trip receipt lines.
- Distributor stock batches inside the product drawer.

## Remaining implementation checklist

- WeeklyAudit's retained signed-product and linked-remittance tables in van/weekly-audit.tsx; its amendment history.
- Route-operation observations, pickup-return detail lines, container lists and load-difference details in van/route-operations.tsx and van/load-differences.tsx.
- Distributor daily trend table, editable order catalog and quote preview in distributors/commercial.tsx.
- Distributor ingest runs, secondary invoice lines and reconciliation in distributors/secondary.tsx, including complete reads for their currently bounded auxiliary lists.
- Distributor user-grant and capability-audit tables in distributors/setup.tsx, including their bounded history readers.
- Incentive result lines/adjustments and claim event/settlement/evidence histories. Saved campaign/claim/finance main lists and the ROI lists above are not the whole module.
- Collector suggested-stop chooser and complete source-read reconciliation beyond the existing collection report bounds.
- Cash/refund/void/stock code approvals are existing single-record forms, not paginated queues. Their forms remain; a full inventory and proof of the related approval histories/receipt summaries is still required. Damage list proof does not cover them.

## Remaining acceptance checklist

- Matching before/after laptop/phone pictures for every table, not only the five parent components above.
- Signed-in lane-stack open/return navigation with non-default filters, page and sort for each actual menu path.
- Real work actions, enclosing role grants and refreshed-download permission withdrawal in those signed-in screens. Sample callbacks are not approval proof.
- Fill only genuinely available authority fields. Remittance expected/difference and collection-salesman facts are not invented when the authority does not provide them.
- No live-site publication or client acceptance is claimed; iPhone/iPad stays on hold.

## Gates and artifacts

Current complete website run: 263 files passed; 2,154 tests passed, 1 skipped, 0 failed. TypeScript and ESLint pass. Initial narrower failures are retained in the evidence logs; they exposed obsolete combined-cell markup assertions and a test-hook callback returning a mock as an unintended cleanup. Assertions were updated to the separate cells; source checks, units, zero/unknown semantics and permissions remain covered.

Current API runs: see gate-summary.json for deduplicated per-file totals. Both isolated runs exited 0. The document regression reads 205 published sample documents and 615 distinct reader receipts through authenticated HTTP, then checks private-upload visibility, missing grants and cross-distributor refusal.

Evidence index: /home/jc/cnc/_plans/sunpride-lanes/sp424-evidence/index.html
Matching parent pictures: /home/jc/cnc/_plans/sunpride-lanes/sp424-evidence/parent-comparisons.html
Machine-readable: verified-manifest.json, parent-comparison-proof.json and gate-summary.json.

The original full browser rerun completed 34 adapters before a navigation timeout on the final adapter; collection-actions then passed unchanged on its targeted retry. The index verifies all 35 proof files and reparses all 210 downloads. No root build, Android build, physical-phone or live-site proof is claimed.
