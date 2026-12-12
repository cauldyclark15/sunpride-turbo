# Customer visit requirements (SP-0223, SP-0327)

## Period and visit count (SP-0327)

Customers > Edit > Required visits offers Weekly, Bi-Weekly and Monthly with a required visit count, initially 1. Bi-Weekly means every two weeks, not twice each week. Set 2 with Weekly for two visits per week, with Bi-Weekly for two visits per two weeks, or with Monthly for two visits in the month. Admin and Sales Operations use their existing office permissions; Sales Head access is retained. Sales/read-only accounts cannot change the setting.

The existing single-customer and bulk save both accept `visitFrequency: { period: "weekly" | "biweekly" | "monthly", visits: 1 }`; omitted `visits` defaults to 1. Labels such as `2 visits per week`, `2 visits every 2 weeks` and `2 visits per month` round-trip through the same parser, including customer-file uploads. Counts must be whole numbers 1–31; blank, zero, fractional and malformed values are refused. Omitting the whole setting preserves it. Existing settings are not converted on upgrade or unrelated edits.

Migration `0864_store_visit_period_count.sql` adds nullable `outlets.visit_frequency_period` and `visit_frequency_count`. These two columns are authoritative for explicit period/count requirements; existing day and monthly columns remain compatibility projections for old readers. Customer detail/list responses additionally return `visitFrequencyPeriod` and `visitFrequencyCount`; labels, exports and the legacy outlet editor show the configured count and period.

Monthly Coverage Plan preparation calculates the actual month length, not a fixed four-week approximation. Planning periods start on day 1: Weekly uses days 1–7, 8–14, 15–21, 22–28 and the remaining days; Bi-Weekly uses days 1–14, 15–28 and the remaining days; Monthly covers the entire calendar month. This month-local anchor is an application planning convention, not a client-confirmed business calendar. A final shortened weekly/two-week period requires up to one visit per remaining day (for example Weekly × 2 requires 8 visits in a 28-day month, 9 in a 29-day month and 10 in a 30/31-day month). Monthly counts remain exact. The customer editor explains the convention.

The planner displays the required monthly count and configured visits per period. Client and transactional validation enforce each period, not only the total: visits cannot be clustered in one week to satisfy another week's requirement. Adjacent visits are allowed when that period requires multiple visits; the old single-visit day interval is not incorrectly imposed. Existing legacy day-based settings keep their previous spacing behavior. Imports and previous-month adoption use the same validation; signed retained revision visits count in their original periods. Approved plans freeze their original requirements and visits.

Generated journey plans use an explicitly configured store period/count in preference to the class cadence, while retaining class service durations/objectives, capacity scoring and distinct selling days. An insufficient number of selling days is reported instead of silently dropping required visits. Stores without explicit period/count setup keep the existing class-policy generator. The complete customer projection already participates in the simulation hash, so a changed frequency invalidates an old simulation before publication.

The sample-only kickoff helper uses these same requirements and monthly validation in its read-only readiness check and when preparing visits. It schedules only the configured count, not a daily repeat of every selected store, and refuses a window that cannot satisfy the complete assigned roster, period counts, legacy spacing or the pre-month submission deadline. It never changes a store's frequency to make a sample work. Its tests explicitly configure five sample stores, approve before the month and then activate at the effective date; this is not permission to change a client's customer setup.

Automated evidence uses tiny clearly named SAMPLE fixtures, real PostgreSQL migrations/authenticated HTTP and React callback rendering. It is not production, phone or client acceptance evidence.

## Earlier compatible setup

Source: 20 November 2026 client review, 16:35–17:48. The office / Sales Head sets the customer's requirement; the example is four required visits in a month. Monthly coverage-plan shortfall warnings are a separate card.

## Office use

- Customers > Edit beside a customer > Required visits > choose a frequency > Save visit frequency. Sales Head users can open this editor without gaining permission to change other customer details.
- Customers > tick customers > Set visit frequency > choose a frequency > Save visit frequency. Changes apply to the selected customers together; an inaccessible or inactive customer refuses the whole group.
- Customers > Upload customers > download the current template. The appended Visit frequency column accepts Weekly, Every 2 weeks, Monthly, or a number such as `4 times a month` (whole numbers 1–31). Existing client columns and their order are unchanged. Older files without the added column remain accepted. Blank frequency cells preserve an existing customer's requirement.
- Admin, operations and super-admin office users, and managers (Sales Head), can set the requirement within their existing customer scope. Sales and read-only users cannot change it. Managers do not gain general customer editing rights.
- An unset requirement is shown as Not set, never filled with an invented default. Add a new customer first, then set its visit frequency on its customer screen (or include it in the upload).

## Storage and contract

`outlets` is the customer authority. Migration `0835_customer_visit_frequency.sql` adds nullable `visit_frequency_per_month`; it does not rewrite old customers.

| Choice          |  visit_frequency_days | visit_frequency_per_month |
| --------------- | --------------------: | ------------------------: |
| Weekly          |                     7 |                      NULL |
| Every 2 weeks   |                    14 |                      NULL |
| Monthly         |                    30 |                      NULL |
| N times a month | max(1, floor(30 / N)) |                         N |

The days column remains a compatibility interval for existing cycle/dormancy readers. It is NOT the authority for an exact monthly target. Four times a month and Weekly both project to seven days but remain distinct because the former retains the exact count. The database checks the count range and projection together. Legacy day intervals remain readable, without rounding or rewriting them.

The customer list and detail return `visitFrequency` (plain label), `visitFrequencyDays`, and `visitFrequencyPerMonth`. Legacy Monthly shows one visit per month, an exact count shows N visits/month, Weekly shows 4–5 visits/month, and Every 2 weeks shows 2–3 visits/month. These legacy settings remain distinct from the explicit period/count settings above; the planner calculates them from the covered month's actual length rather than treating the displayed range as a fixed target.

`POST /api/v1/customers/visit-frequency` takes `{ customerIds: [...], visitFrequency: "4 times a month" }`, with 1–100 distinct customer IDs. It rechecks the persisted actor and every customer's current scope in one transaction, records before/after audit entries, then publishes customer-reference changes. Setting one customer uses this same path. Canonical customer create/update and upload accept optional `customer.visitFrequency` through the same writer. Omitting it preserves the current requirement; native field capture never changes this office-owned setting. Legacy explicit day edits switch back to a day cadence and clear the exact monthly marker; other legacy edits preserve it. The old day-count web input now links to the customer frequency editor so unrelated edits cannot accidentally change the requirement.

## Original SP-0223 proof boundary

The original SP-0223 checks used disposable lane-scoped PostgreSQL databases, real authenticated HTTP requests and a small invented customer fixture, plus real workbook read/write and React render/callback tests. Those checks did not include monthly-plan or phone work and were not live-site or client acceptance proof. The additional SP-0327 scope/proof is described above.
