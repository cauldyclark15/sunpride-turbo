# Monday loading (SP-0375)

Current software flow (invented sample data was used for verification):

1. Vans & cash > Load stock opens Van trips > Load stock. An office user prepares a weekly request with the van, issuing depot, linked trip and requested quantities.
2. A manager/approver opens that request and chooses Approve load. The chosen trip and requested quantities are frozen as the approved loading snapshot. The requester and salesman cannot approve it themselves. No coverage plan is needed.
3. Warehouse staff use the same page on a phone browser. Enter actual loaded quantities and optionally take a photo for each line. Save load records only entered lines. Blank means not counted, while an explicit 0 means none loaded.
4. Each save posts positive actual quantities from that depot into the van using the canonical movement writer, with its normal lot allocation, source-stock checks, inventory ledger, audit and SAP outbox. A failed line rolls the whole save back. A zero-only save creates no stock movement or SAP goods event.
5. Saved lines cannot be edited or posted twice. Unentered lines remain open; the request closes after every approved line has an actual quantity. Less or more than approved remains visible, including explicit zero. Closing loading is separate from Saturday reconciliation.
6. The Field app's existing Selling sync reads that van location's stock. The trip becomes ready to start after loading closes. Existing local sales are still reconciled by the normal phone snapshot machinery; no new phone build is needed for this website workflow.

This change does not retroactively post historical served figures, unload stock, settle cash or certify a real SAP connection. Historical quantity-only reports retain their warning. Actual loaded quantities are immutable: corrections use existing inventory controls, not another save over the same line.

Integration note: this baseline did not yet contain the separate phone stock-request approval work (SP-0373) or encoder/series work (SP-0374). Loading uses an additive `truck_week_loading` snapshot beside the existing `truck_weeks` and their Saturday state, not a new independent balance authority. Reconcile the request approval action and document-number presentation when integrating those lanes; preserve the loading snapshot/line posting transaction and approved quantity semantics.

Route-sales implementations exist in both `apps/field-android/.../sell` and `apps/van-sales-android`. The Play Field application is `com.sunpride.field.beta` (`apps/field-android/app/build.gradle.kts`, beta flavor). Neither Android tree is changed here. Native releases remain on the requested Sunday schedule; no physical phone or adb was used.
