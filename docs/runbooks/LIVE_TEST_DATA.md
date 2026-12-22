# Live and test data (SP-0400)

## Office use

Customers shows a Live data, Test data or Not marked label beside each record. Open Filters > Data label to show just one kind. An administrator can use the Test data checkbox on a row, or select several rows and choose Mark as live / Mark as test. Unchecking Test data marks that record live.

Customers > Add customer starts as Live data. Check Test data before saving a practice customer. The choice is saved with the new customer, including Save as draft.

Setup > Live & test data is the common review list for customers, accounting and retail customers, products, price lists, individual prices, price conditions, people, orders, van sales/returns/payments, store sales, collections, stock movements and cash remittances. Choose Records, search, filter by Data label, then use a checkbox or select rows. Each page has its own selection. Prices, People, Orders and Master data also link directly to this review screen. This screen uses the existing administrator permission; read-only and field users cannot mark office records.

Existing records are Not marked. The software never guesses that a name, an account, a sample source or a linked customer makes an existing record real or dummy. Review the Not marked filter and choose deliberately.

New supported records start as live, including those arriving through uploads and phone sync. The office can change them to test afterwards. This delivery does not add controls to Android or to every product/price/person creation form; those records are marked in the common office review list.

## What the label does not do

- No records are deleted, transferred, archived, disabled or hidden from normal work.
- Marking a person does not change their login, role or password.
- Prices, amounts, receipts, stock balances, order status and history do not change.
- Daily reports are not automatically recalculated to omit test data. Only the explicit review/list filter changes what is shown.
- Related records keep their own labels. A test customer does not automatically make its orders, linked accounting customer, prices or users test data.
- No migration/cleanup/export for the future on-premise installation is performed. A future transfer must reconcile related records and their labels rather than copying only labelled parents.

## Implementation and proof boundaries

Migration `0875_sp0400_record_data_labels.sql` adds separate label metadata, change events and an office review view. Insert-only triggers suggest live for new supported records. There is no existing-record backfill. Mark changes write only the metadata/event tables, not the business rows, so marking cannot change their modification times or accounting facts.

The customer reader includes the mark and applies it before paging/counting, using the same filter for CSV/Excel export. The common review list filters and counts before paging, including totals for an empty later page. Bulk writes validate all selected identities before any change, reauthorize the administrator in the transaction, and record who changed each label.

Automated PostgreSQL/HTTP checks use disposable databases with SP-0400 sample identities. Browser evidence uses the isolated SP-0400 website and owned sample records. Neither is evidence of a change to the public website or client acceptance.

## Source decisions

The 22 December 2026 sprint notes/transcript (customer data discussion at 00:29:45–00:32:54) introduce live/test indicators, suggest live for new entities and retain the cloud site for testing. The SP-0400 issue explicitly extends the mark to products, prices, people and applicable transactions and forbids guessing existing dummy records. The older delivery approach and 18 December flowcharts do not define this classification. This delivery is marking only, not an on-premise transfer or a cleanup.
