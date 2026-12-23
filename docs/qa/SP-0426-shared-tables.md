# SP-0426 one table everywhere: walk-through

Checked on a sample copy of the website at laptop width, signed in as office admin.
Manager, supervisor and van seller accounts opened the same pages for errors only.
There is no separate cashier role; the van seller sample account stood in.

## Lists checked (sort, search, filters, paging, CSV of all records)

| Page | List | Records | CSV matched the count |
| --- | --- | --- | --- |
| Orders | orders | 2,744 | yes |
| Customers | customers | 302 | yes |
| Inventory | stock | 200 | yes |
| Reports | plan days / by salesman | 252 / 12 | yes |
| Coverage and people | plan completion | 73 | yes |
| Operations > Stock | stock | 81 | yes |
| Field team | team today, team priorities | 72, 78 | yes |
| Field team | productivity, per diem | 72 | yes |
| Field team > Sign-ins | signed in, not signed in | 4, 71 | yes |
| Field team > Work-With | trainers, sessions | 9, 11 | yes |
| Sales | three tables | 16, 12, 16 | yes |
| Others with sample rows | products 40, coverage plans 16, price lists 5, claims 3, campaigns 3, vans 2, findings 17 | | yes |

Today (people in the field) and Vans and cash were filtered, sorted and paged; their CSV was not compared.

Empty in the sample data (only their toolbar and empty state were seen): promises, approvals,
reversals, deposits, overrides, receiving, transfers, counts, till days, stock requests,
distributors, remittances, purchase orders, agencies, activity report lists, van weeks, damage.

Inside closed sections and not exercised: coverage SKU depth, journey adherence, outlet coverage,
stocking distribution, trips and damage lists.

## Kept as they are (not record lists)

Call sheet and target entry sheets, coverage calendar grid, daily sales report, weekly van audit,
discount switch, territory before/after comparison, printed coverage sheet.
`apps/web/src/components/list-page/one-table.test.ts` fails when a page adds a new table of its own.

## Still different

- Project issue lists (backlog, sprint, waves) keep their own layout with drag and drop.
- Some pages keep their own period, area or status controls above the shared Filters button.
- Whole-report downloads (daily sales, call sheets, coverage export, plan vs actual, project issues)
  keep their own button.
