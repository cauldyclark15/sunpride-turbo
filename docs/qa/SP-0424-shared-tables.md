# SP-0424 shared-table coverage and evidence

Status: PARTIAL. This is not a claim that every list in the issue is finished.

## Shared implementation

`apps/web/src/components/list-page/records-table.tsx` adapts the existing SP-0421 ListPage; it does not create another renderer. It owns URL-backed search/filter/page state, complete-result filtering, fresh authorized reads for CSV/Excel, cross-page selection, and a default record drawer. Each consumer supplies its existing authorized reader and its real columns. The first desktop data column stays in place; mobile cards use the same facts.

Existing charts and totals above the migrated tables remain. Business forms keep their existing writers, permissions and validation. This change does not introduce a new stock writer, SAP wait, phone limit or required business field.

## Implemented adapters with isolated Chromium proof

Each row below has 125 clearly marked sample records and pages of 50, 50 and 25. The browser checks the actual production columns, both directions of every heading sort, every declared filter option/bound, search, paging, search + record drawer close, CSV and Excel for all/filtered/cross-page selected rows, sticky first column, rightmost columns, and 1440/390 px layout.

These checks deliberately substitute sample read callbacks and sample Edit callbacks. They do not prove the enclosing signed-in page, business mutation or role grant. The requested before pictures are not present.

| Table | Production implementation | Evidence key |
| --- | --- | --- |
| Stock requests queue | van/stock-requests.tsx, van/table-columns.ts | stock-requests |
| Van week overview | van/week-table.tsx | van-week |
| Loading overview | van/stock-loading.tsx, van/week-table.tsx | loading |
| Van trips | van/trips-workspace.tsx, van/table-columns.ts | van-trips |
| Remittances | remittances/remittances.tsx | remittances |
| Promotion campaigns | tpm/tpm-workspace.tsx, tpm/table-columns.ts | campaigns |
| Claims | tpm/tpm-workspace.tsx, tpm/table-columns.ts | claims |
| Promotion liabilities | tpm/tpm-workspace.tsx, tpm/table-columns.ts | liabilities |
| Deductions | tpm/tpm-workspace.tsx, tpm/table-columns.ts | deductions |
| Incentive statements | tpm/tpm-workspace.tsx, tpm/table-columns.ts | incentives |
| Distributor claims | distributors/finance.tsx, distributors/table-columns.ts | partner-claims |
| Distributor invoices | distributors/finance.tsx, distributors/table-columns.ts | partner-statement |
| Distributor remittances | distributors/finance.tsx, distributors/table-columns.ts | partner-remittances |
| Distributor directory | distributors/workspace.tsx, distributors/table-columns.ts | distributors |
| Damage approvals, pending/history | van-damage-approvals.tsx | damage |
| Money accounts | cockpit/pages/finance-tables.tsx | money |
| Vans and cash | cockpit/pages/finance-tables.tsx | vans-cash |
| Van day | ops/vanday/table.tsx | van-day |
| Trip stock | van/detail-tables.tsx | trip-stock |
| Trip receipts | van/detail-tables.tsx | trip-receipts |
| Week store visits | van/office-tables.tsx | week-visits |
| Weekly count/audit facts | van/office-tables.tsx | week-audit |
| Collection invoices | collections-plan-panel.tsx | collection-invoices |

Additional migrated lists covered by component/unit tests but not their own complete browser checklist: collection promises and cheques; nested trip receipt lines; trip return summaries.

## Retained SP-0383 behavior

The web/API/database parts of SP-0383 were reconciled from 39340d3e rather than reverting the office workflow. The combined office week still has Loading, Store visits and Count and cash. Requested, approved, loaded and salesman-confirmed stock remain separate. Checker and salesman counts, expected count, cashier receipt and closure remain distinct. The canonical stock-confirmation writer and optional typed SAP reference remain. No Android or iOS files were changed here.

## Remaining implementation and acceptance

- Stock-request product and carried-over-stock detail tables still use their earlier markup; the editable loading/count grids also have not been reconciled into a complete shared-table design.
- Distributor commercial order history, stock-health lists and documents/read-receipt tables remain legacy. Complete cursor reads and download authorization must be finished there, not merely the visual wrapper.
- Promotion plan/scheme/budget/activity and spend/ROI detail tables remain legacy; the current campaign/claim/liability/deduction/statement migration is not the whole module.
- Cash, refund, void and stock-code approval forms retain their existing workflows; a complete shared-list inventory and proof for all those approval histories/queues has not been supplied.
- Collection route/action sublists and source-read completeness beyond the existing report bounds still need reconciliation. Collection invoice salesman attribution is unknown when the authority does not supply it; this work does not invent a person.
- Other missing authority fields, such as expected/difference on a remittance with no authoritative expectation, are not fabricated.
- Capture the requested before pictures and full parent-page before/after laptop and phone evidence for every table, including genuine open/return navigation with non-default sort/page/filter state.
- Exercise actual record actions and fresh-download permission withdrawal on the signed-in lane stack. Isolated callback counters and existing API tests are not a replacement for that proof.
- No live-site publication, Android build, physical-phone proof or client acceptance is claimed. iPhone/iPad remains on hold.

## Evidence and gates

Evidence: `/home/jc/cnc/_plans/sunpride-lanes/sp424-evidence/index.html`.
Machine-readable files: `verified-manifest.json`, `gate-summary.json`, one `proof-<key>.json` per browser case, and the original CSV/XLSX/PNG files.

Verified aggregate: 23 production adapters; 271 columns sorted in both directions (542 checks); 130 filter checks; 138 real downloaded files reparsed and counted; 92 after screenshots. Six contact sheets cover all 23 initial phone screenshots; the rightmost desktop and scrolled phone captures remain alongside each case.

Website checks: 2,127 passed, 1 skipped, 0 remaining failures after replacing the initially failing 34-test cockpit file with its passing targeted rerun. The initial full-consumer log is retained, not relabeled as an originally passing run. TypeScript and ESLint pass. Final drawer and adapter-extraction checks also pass.

API: 79 passed, 0 failed, 0 skipped across 10 affected files after the capabilities-matrix targeted rerun; TypeScript passes. The matrix was reconciled with SP-0383's existing checker load-record grant, not with a new invented grant.

No full root build, Android gate or live workflow is claimed for this web/API partial delivery.
