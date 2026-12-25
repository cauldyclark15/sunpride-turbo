# SP-0425 — Shared report tables: delivery checklist

## Status: PARTIAL

## Download files correction, 25 December 2026

- Call sheet files keep the sheet heading (store name, address, buyer, contacts, distributor, FOC, account pricing), one per column. Unrecorded week cells are blank.
- Daily sales customer files keep position, area, SI numbers, day and month sale, target and percent, balance to sell and call counts. Category and program files carry date and salesman; programs include Not applicable.
- `report-downloads.test.tsx` presses Download then CSV on Call sheet, Daily sales, Plan vs visits and the coverage schedule and reads the bytes back.

## Second update, 25 December 2026

- Download (All records / Only filtered / Only selected, Excel and CSV) replaces the old CSV buttons on Daily sales, Plan vs visits, Call sheets, the coverage schedule, the Issues board and project lists, and Sprint review.
- One Filters button on Daily sales, Plan vs visits, Call sheets, coverage export, Activity reports, Supervision and the Issues views.
- Daily sales, Call sheets and Sprint review lists use the shared table; printed sheets keep their paper layout.
- Activity submissions add employee code, filed, late, missing and next step; Productivity adds channel and next step.

The sections below describe earlier states.

## Update, 25 December 2026

Most lists named below moved to the shared table under SP-0426 (see `SP-0426-shared-tables.md`), so the table further down describes the 23 December state. This pass added:

- Products & stock: On hand sorts by cases, then loose pieces.
- Daily sales, Whole team: date, visits, productive visits, orders, sales, target, percent and change from the prior month to date.
- Plan vs visits, By salesman: planned, completed, percent, percent before and change.
- Issues list: one search box; the page's filters are the only filters.

Still different: Sprint review and project sprint/backlog lists keep their own layout; some report pages keep their own period controls and whole-report CSV button; the full before/after picture matrix has not been made.

This is a working first group, not completion of SP-0425. The shared SP-0421 renderer is wired into eight lists. The remaining module lists, full detail-column crosswalk, consolidated page/date filters, and complete before/after acceptance package are still unfinished. SP-0420 issue-history code is untouched.

Evidence directory: `/home/jc/cnc/_plans/sunpride-lanes/sp425-evidence/`.

`ui-proof.json` records actual browser checks and reparsed downloads. Its PASS value means the listed controlled table checks passed, not that the whole issue or the real integration passed. Browser responses come from an explicitly labelled 56-row UI fixture outside this repository. They are not live company data, a live permission proof, or client acceptance. The separate Coverage API suite exercises the real SQL implementation and authorization.

## Implemented renderer group

| List                                      | Implementation             | Details now separated                                                                                                                                                        | Browser control proof                                                                                                                                                | Record proof                                                                                                               |
| ----------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Coverage > Plans                          | `coverage-summary.tsx`     | Salesman, code, month, branch, stores, visits planned, visits done, status, copy, approver, deadline, next step; real work remains last                                      | Two pages; name sort both ways; search; branch, salesman and status filters; removable tags/Clear all; 56 all / 28 filtered / 2 cross-page selected in Excel and CSV | Plan opening preserves list URL fields in `coverage-workspace.tsx`; full editor round-trip not exercised by the UI fixture |
| Coverage > Deadlines                      | `coverage-deadlines.tsx`   | Plan columns plus approval type, submitted late, supervisor, submit-by and approve-by dates                                                                                  | Same two-page/download checks; branch, status, deadline and salesman filters                                                                                         | Real review links retained; destination not exercised by the UI fixture                                                    |
| Today > People in the field               | `cockpit/pages/today.tsx`  | Person, territory, status, last seen, visits planned, visits done, productive calls, sales                                                                                   | Same checks; territory and status filters                                                                                                                            | Agent-day links retained; destination not exercised                                                                        |
| Sales & targets > Performance             | `cockpit/pages/sales.tsx`  | Group, actual sales, target, attainment, prior-period change, orders, average order, buying stores, status                                                                   | Same checks; status filter                                                                                                                                           | Aggregate drawer opens and closes with search retained; real drill destinations not exercised                              |
| Customers > Performance                   | `cockpit/pages/stores.tsx` | Store, code, channel, territory, status, sales, prior-period change and existing operational figures                                                                         | Same checks; channel, territory and status filters                                                                                                                   | Existing customer links retained; destination not exercised                                                                |
| Products & stock > Every product          | `cockpit/pages/stock.tsx`  | Product, code, category, quantities, cost/selling values, rate, cover and distribution measures, status                                                                      | Same checks; category and status filters                                                                                                                             | Aggregate drawer opens and closes with search retained                                                                     |
| Vans & cash > Van trips                   | `cockpit/pages/vans.tsx`   | Truck, salesman, status, closed time, loaded/sold/returned cases, exact customer-return quantities, stock variance, sales, cash expected/remitted/variance, voids, discounts | Same checks; salesman and status filters                                                                                                                             | Existing trip links retained; destination not exercised                                                                    |
| Money > Overview > Receivables by account | `cockpit/pages/money.tsx`  | Account, code, channel, salesman, balance, separate ageing buckets, limit, last paid, status                                                                                 | Same checks; channel, salesman and status filters                                                                                                                    | Aggregate drawer opens and closes with search retained                                                                     |

The browser proof verifies every filter control present in this group with one non-empty choice, including removing its tag. It does not verify every possible option or every report period. Name-heading sorting is verified in both directions; numeric/date whole-result sorting is separately unit-tested. A per-column, per-page sort matrix remains required for full acceptance.

The shared Download control freshly re-reads the authorized report at preparation and actual download. Search/filter projection and current sorting are applied to the complete returned report. Selection retains rows across the two pages; refusal, duplicate/missing identities and explicitly truncated reads fail without a file. Stock uses fresh valuation and stock reads, not a captured visible page. Existing report-period/organizational authorization boundaries are unchanged.

## Visual evidence and its limits

- After pictures: `after-<list>-1440.png`, `after-<list>-390.png`, phone-card pictures and bottom-of-card pictures. The dedicated screenshot pass scrolls the real UI rather than hiding the fixed navigation.
- Before pictures were captured before editing on the development fixture routes for Sales, Today, Coverage & people, Customers, Stock, Vans and Money. Some show the page header/charts rather than the table. Money's old default route did not show Overview.
- There is no matching pre-change 56-row picture set for each implemented table, and no pre-change Coverage Plans/Deadlines pair. These gaps must not be described as complete before/after acceptance.
- The sample fixture deliberately implements only this table group. Other panels may report unavailable data; this does not establish their live status either way.
- Phone width means a browser at 390 pixels, not an Android physical-device test.

## Remaining requested pages and tables

Every row below still needs its own shared-table adapter, complete authorized read, meaningful columns and counts, real row destination, applicable filters, both download formats/scopes, and the full before/after laptop/phone checklist. Existing charts and workflow actions must remain. This is a scope/entry-point checklist, not a claim that every nested table has already been inventoried.

| Requested area                    | Entry points and outstanding lists                                                                                                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coverage planner                  | `coverage-planner.tsx`, `coverage-grid.tsx`: outlet roster, plotting grid, slot/detail lists and nested pickers                                                                                   |
| Coverage routes                   | `coverage-route-view.tsx`, `monthly-plan-routes.tsx`: route groups/outlets, monthly route summary and daily routes                                                                                |
| Coverage adherence                | `pjp-adherence.tsx`, coverage adherence readers/views; retain current date/role rules                                                                                                             |
| Coverage ancillary lists          | `coverage-calendar-view.tsx`, `coverage-map-view.tsx`, `coverage-workload-view.tsx`, `coverage-exceptions.tsx`, `cockpit/pages/coverage.tsx`: calendar/map/workload/exception and dashboard lists |
| Call sheets                       | `call-sheets/call-sheets-workspace.tsx`: call-sheet grid and its list/picker surfaces                                                                                                             |
| Daily sales                       | `daily-sales/daily-sales-workspace.tsx`: three tabular render sites; the requested per-salesman date/visits/productive/orders/sales/target/percent crosswalk is outstanding                       |
| Activity reports                  | `activity-reports/activity-reports-workspace.tsx`: Work-With sessions, route/store calls, report/submission list                                                                                  |
| Plan vs actual                    | `plan-actual/workspace.tsx`: three tabular render sites; keep target, actual, percent and prior-period change together                                                                            |
| Sales and targets ancillary lists | `cockpit/pages/targets-editor.tsx`, `target-cascade-panel.tsx`, `cockpit/pages/tower.tsx`: target editing/allocations, primary/secondary sales and demand lists                                   |
| Today ancillary lists             | `cockpit/pages/today.tsx`: follow-ups, van summaries and other non-table operational lists are not migrated by the People table change                                                            |
| Store detail lists                | `cockpit/pages/stores.tsx`: products bought, must-sell gaps, visits and nested detail lists still use their existing renderer                                                                     |
| Stock ancillary lists             | Location cards and any nested inventory drill lists; complete per-record branch/person/date/next-action availability is not established                                                           |
| Vans ancillary lists              | Trip drill-down lists and existing van workflow tables; only the main dashboard trip table is migrated here                                                                                       |
| Money ancillary lists             | `collections-plan-panel.tsx` and fiscal/remittance nested lists retain their existing controls; only Overview receivables is migrated here                                                        |
| Availability                      | `availability/coverage.tsx`, `availability/editor.tsx`: territory coverage, product/store availability and nested assignment/editor lists                                                         |
| Supervision — Work-With           | `supervision/work-with.tsx`: three DataTable render sites and related session lists                                                                                                               |
| Supervision — productivity        | `supervision/productivity.tsx`: productivity table and relevant detail lists                                                                                                                      |
| Supervision — team                | `supervision/team-execution.tsx`, `supervision/report-depth.tsx`: team execution, priorities and depth reports                                                                                    |
| Supervision — per diem            | `supervision/per-diem.tsx`: three DataTable render sites; keep existing approval separation                                                                                                       |
| Supervision — talk sheet          | `supervision/talk-sheet.tsx`: chains, items and main talk-sheet table                                                                                                                             |
| Sign-ins                          | `supervision/sign-ins.tsx`: signed-in and not-signed-in lists                                                                                                                                     |
| Training                          | `training/trainer-forms.tsx`: four DataTable render sites and other session/assignment lists                                                                                                      |
| Live map                          | `live-map/live-map-workspace.tsx`: people/store/exception lists alongside the map; the map itself stays                                                                                           |
| Integration                       | `integration/integration-workspace.tsx`: three table render sites and relevant operational queues                                                                                                 |
| Change logs                       | `change-logs/change-logs-page.tsx`: searchable history/list view; retain dated entries and readable detail                                                                                        |
| Issues lists                      | `issues/issues-list.tsx`, `issues/projects-page.tsx`: board/list, backlog and sprint lists; preserve SP-0420 history, attribution and rollover facts                                              |
| Sprint review                     | `issues/sprint-review.tsx`: reviewable issue list and carried/retained sections; retain Pass/Fail/evidence controls and history                                                                   |

## Remaining common acceptance

- Reconcile the full requested important-column contract for each table; not every source currently supplies person/code/branch/date/next-action facts. Do not fabricate them.
- Finish separating older combined details (for example store last-order/last-visit presentation) and standardizing absolute dates/money across all reports.
- Consolidate report-period/area controls with the table's Filters control; parent dashboard filters are still separate in this first group.
- Complete all requested report comparisons, not just the existing Sales target/actual/attainment/prior columns and Coverage readiness overview.
- Prove every real record open/return, each individual sort column, all applicable filters, and authoritative all/filtered/selected downloads at more than one page through the actual lane stack.
- Supply matching before/after pictures for every table and examine them at 1440 and 390 pixels.
- No client decision or missing client data is claimed as a blocker. The remaining implementation and proof are our work.

## Client source precedence

The indexed 16 December walkthrough describes plan status/month and salesman plan-versus-actual reports; its presenter guide leaves export formats open. The 22 December meeting asks for separate detail columns, whole-list/selected exports, clickable rows and retained issue history. JC's 23 December issue explicitly supplies the Excel/CSV and shared-table scope used here. The newer meeting's unplanned Wave 0/1 route-sales decision is not changed or gated by this table work.
