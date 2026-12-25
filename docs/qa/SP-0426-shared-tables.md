# SP-0426 one table everywhere: walk-through

Scripted browser walk on a local copy with sample records, 24 December 2026, signed in as office
admin, manager, supervisor and van seller. There is no cashier role; the van seller stood in.
Before (main) and after pictures of 44 pages with rows, at laptop and phone width, are in
`_plans/sunpride-lanes/sp426-evidence/` on the Mac mini.

For each list with rows: every column heading clicked, search, the choice filters, paging, Download
(CSV row count compared with the screen; Excel file produced), Only filtered, Only selected, and
opening the first row and coming back.

Second round (24 December): date filters were filled in on lists with rows (52 date boxes on 59
lists), each count checked against the downloaded file or an impossible date, and clearing restored
it. Orders dates were checked with Apply (2,744 orders, 79 for one day, 668 for five days). A
searched list inside a closed section now opens its section when the page is reached again.

One detail per column: Team priorities (Work-With done and required, open and overdue actions),
Work-With cadence, Team today, Productivity, Talk Sheet partners, Coverage plan completion and
stocking by product and store now show each number in its own column, on screen and in files.
Claims and incentives date columns are now "Period start" and "Period end".

| Page                             | List                                                    | Records          | Headings | Filters | Paged | Download | Filtered | Selected | Row opens         |
| -------------------------------- | ------------------------------------------------------- | ---------------- | -------- | ------- | ----- | -------- | -------- | -------- | ----------------- |
| /today                           | report-people-in-the-field                              | 72 records       | 8        | 2       | yes   | yes      | yes      | yes      | page              |
| /sales                           | report-sales-by-territory                               | 4 records        | 9        | 1       | -     | yes      | yes      | yes      | page              |
| /sales                           | report-primary-and-secondary-by-distributor-and-product | 16 records       | 12       | 1       | -     | yes      | yes      | yes      | panel             |
| /sales                           | report-channel-and-account-contribution                 | 12 records       | 5        | 0       | -     | yes      | yes      | yes      | panel             |
| /sales                           | report-demand-signal-inputs                             | 16 records       | 7        | 0       | -     | yes      | yes      | yes      | panel             |
| /coverage-people                 | report-plan-completion                                  | 73 records       | 14       | 1       | yes   | yes      | yes      | yes      | page              |
| /coverage-people                 | journey-adherence                                       | 864 call days    | 7        | 3       | yes   | yes      | yes      | yes      | page              |
| /coverage-people                 | report-outlet-coverage-and-availability                 | 50 records       | 8        | 1       | -     | yes      | yes      | yes      | page              |
| /coverage-people                 | report-stocking-distribution                            | 4 records        | 6        | 0       | -     | yes      | yes      | yes      | panel             |
| /customers                       | customers                                               | 302 customers    | 25       | 10      | yes   | yes      | yes      | yes      | row does not open |
| /stock                           | report-stock-by-product                                 | 40 records       | 14       | 2       | -     | yes      | yes      | yes      | panel             |
| /vans                            | van-cash                                                | 42 trips         | 17       | 3       | -     | yes      | yes      | yes      | page              |
| /decide                          | report-integrity-findings-for-review                    | 17 records       | 7        | 2       | -     | yes      | yes      | yes      | page              |
| /operations/stock                | stock                                                   | 81 stock rows    | 18       | 6       | yes   | yes      | yes      | yes      | page              |
| /operations/van-day              | van-day                                                 | 2 vans           | 16       | 6       | -     | yes      | yes      | yes      | page              |
| /supervision                     | team-priorities                                         | 78 people        | 16       | 3       | yes   | yes      | yes      | yes      | page              |
| /supervision                     | team-day                                                | 72 people        | 11       | 3       | yes   | yes      | yes      | yes      | panel             |
| /supervision?tab=workwith        | work-with-cadence                                       | 9 trainers       | 6        | 1       | -     | yes      | yes      | yes      | panel             |
| /supervision?tab=workwith        | work-with-sessions                                      | 11 sessions      | 6        | 5       | -     | yes      | yes      | yes      | stays             |
| /supervision?tab=productivity    | productivity                                            | 72 people        | 11       | 2       | yes   | yes      | yes      | yes      | panel             |
| /supervision?tab=perdiem         | per-diem-people                                         | 72 people        | 4        | 2       | yes   | yes      | yes      | yes      | stays             |
| /supervision?tab=talk            | talk-partners                                           | 12 partners      | 7        | 2       | -     | yes      | yes      | yes      | stays             |
| /supervision?tab=talk            | talk-items                                              | 12 items         | 7        | 2       | -     | yes      | yes      | yes      | panel             |
| /supervision?tab=signins         | signed-in                                               | 4 people         | 7        | 3       | -     | yes      | yes      | yes      | panel             |
| /supervision?tab=signins         | not-signed-in                                           | 71 people        | 4        | 2       | yes   | yes      | yes      | yes      | panel             |
| /reports                         | plan-salesmen                                           | 12 salesmen      | 8        | 0       | -     | yes      | yes      | yes      | panel             |
| /reports                         | plan-days                                               | 252 days         | 9        | 1       | yes   | yes      | yes      | yes      | stays             |
| /orders                          | orders                                                  | 2,744 orders     | 14       | 5       | yes   | yes      | yes      | yes      | panel             |
| /finance-claims                  | claims                                                  | 3 claims         | 10       | 4       | -     | yes      | yes      | yes      | stays             |
| /sales-force                     | coverage-plans-2026-12                                  | 16 plans         | 12       | 3       | -     | yes      | yes      | yes      | page              |
| /pricing                         | price-lists                                             | 5 price lists    | 8        | 3       | -     | yes      | yes      | yes      | page              |
| /master-data                     | products                                                | 40 products      | 9        | 4       | -     | yes      | yes      | yes      | panel             |
| /trade-promotions                | campaigns                                               | 3 campaigns      | 10       | 3       | -     | yes      | yes      | yes      | panel             |
| /inventory                       | inventory-stock                                         | 200 stock rows   | 14       | 1       | yes   | yes      | -        | -        | -                 |
| /admin?section=people            | people                                                  | 78 people        | 13       | 7       | yes   | yes      | yes      | yes      | panel             |
| /admin?section=teams             | teams                                                   | 9 teams          | 8        | 3       | -     | yes      | yes      | yes      | stays             |
| /admin?section=organization      | organization                                            | 6 entries        | 8        | 3       | -     | yes      | yes      | yes      | panel             |
| /admin?section=territories       | territories                                             | 4 territories    | 11       | 5       | -     | yes      | yes      | yes      | stays             |
| /admin?section=territory-reasons | territory-reasons                                       | 3 reasons        | 4        | 1       | -     | yes      | yes      | yes      | panel             |
| /admin?section=customer-groups   | group-stores                                            | 303 stores       | 9        | 6       | yes   | yes      | yes      | yes      | panel             |
| /admin?section=routes            | routes                                                  | 12 routes        | 10       | 4       | -     | yes      | yes      | yes      | stays             |
| /admin?section=assignments       | assignments                                             | 303 stores       | 8        | 4       | yes   | yes      | yes      | yes      | stays             |
| /admin?section=callflow          | call-flows                                              | 6 call flows     | 9        | 2       | -     | yes      | yes      | yes      | panel             |
| /admin?section=callflow          | call-flow-bindings                                      | 1 channel choice | 8        | 4       | -     | yes      | yes      | yes      | panel             |
| /admin?section=callflow          | call-flow-policies                                      | 5 policies       | 11       | 3       | -     | yes      | yes      | yes      | panel             |
| /admin?section=callflow          | call-flow-reasons                                       | 5 reasons        | 6        | 1       | -     | yes      | yes      | yes      | panel             |
| /admin?section=selection-lists   | choices-unit                                            | 2 choices        | 7        | 2       | -     | yes      | yes      | yes      | panel             |
| /admin?section=availability      | marketing-products                                      | 40 products      | 6        | 2       | -     | yes      | yes      | yes      | panel             |
| /admin?section=availability      | marketing-stores                                        | 302 stores       | 9        | 6       | yes   | yes      | yes      | yes      | panel             |
| /admin?section=record-data       | records-outlets                                         | 303 records      | 6        | 2       | yes   | yes      | yes      | yes      | panel             |
| /admin?section=fleet             | fleet-assets                                            | 15 assets        | 10       | 5       | -     | yes      | yes      | yes      | panel             |
| /sales-force?tab=deadlines       | coverage-deadlines                                      | 16 records       | 17       | 4       | -     | yes      | yes      | yes      | panel             |
| /pricing?tab=products            | product-prices                                          | 160 prices       | 7        | 3       | yes   | yes      | yes      | yes      | panel             |
| /pricing?tab=promotions          | promotions                                              | 6 promotions     | 8        | 3       | -     | yes      | yes      | yes      | panel             |
| /trade-promotions?tab=spend      | promotion-roi-groups                                    | 9 groups         | 7        | 2       | -     | yes      | yes      | yes      | panel             |
| /trade-promotions?tab=spend      | promotion-roi                                           | 3 results        | 12       | 4       | -     | yes      | yes      | yes      | panel             |
| /finance-claims?tab=liability    | liabilities                                             | 3 liabilities    | 10       | 3       | -     | yes      | yes      | yes      | panel             |
| /finance-claims?tab=deductions   | deductions                                              | 3 deductions     | 10       | 3       | -     | yes      | yes      | yes      | panel             |
| /finance-claims?tab=incentives   | incentives                                              | 1 statement      | 7        | 3       | -     | yes      | yes      | yes      | panel             |
| /van-trips                       | trips                                                   | 2 trips          | 14       | 6       | -     | yes      | yes      | yes      | page              |
| /supervision?tab=talk            | my-talk-sheets                                          | 6 talk sheets    | 4        | 1       | -     | yes      | yes      | yes      | stays             |

Orders filters and the Customers open-and-return were checked separately: each Orders choice changed
the count, and Customers kept the search after coming back. Only admin can download Customers.

## Empty in the sample records (toolbar and empty state only)

report-sku-depth, promises, decide, store-reversals, store-deposits, fiscal-overrides, expected-deliveries, receive-inboundTransfers, receive-vanLoadIns, transfers, counts-mine, counts-toReview, registers, till-days, stock-requests, distributors, remittances, trade-orders, day-work-with, day-stops, outside-orders, agencies, waiting-phones, phones, saved-work, phone-saves, customer-groups, enrollment-questions, store-activities, store-routines, non-visit, marketing-weights, marketing-lists, fiscal-registrations, fiscal-tender-rules, fiscal-series, fiscal-allocations, fiscal-documents, fiscal-authority, fleet-phones, vat-exempt, conditions, promotion-margin-sources, cheques, van-weeks, damage

## Kept as they are (not record lists)

Call sheet and target entry sheets, coverage calendar grid, daily sales report, weekly van audit,
discount switch, territory before/after comparison, printed coverage sheet.
`apps/web/src/components/list-page/one-table.test.ts` fails when a page adds a new table of its own.

## Third round (25 December)

Fixed: two links on Decide and one each on Orders and Van day opened no page; "Open" on a shared item
in Messages led nowhere; returned and partly voided orders read "Needs review"; the Issues list had two
search boxes and two sets of filters; closing a store opened from Setup or Master data now returns
there. A link crawl from the main pages found no dead link for admin (137), manager (119), supervisor
(119) and van seller (67). `apps/web/src/config/page-links.test.ts` fails when a written link has no
page.

## Still different

- Project issue lists (backlog, sprint, waves) keep their own layout with drag and drop.
- Orders and some report pages keep their own filter or period controls; Orders dates need Apply.
- Whole-report downloads (daily sales, call sheets, coverage export, plan vs actual, project issues)
  keep their own button.
- 46 lists have no sample rows, so only their toolbar and empty message were seen.
- Columns were not all reviewed against "name, status, who, area, amount, date, next step".
- SAP source records show the first 50 only (the Integration page is hidden in beta).
