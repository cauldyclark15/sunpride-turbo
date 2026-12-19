# Signed weekly audit (SP-0376)

## Office and phone flow

1. Setup > People: assign the Checker app role to the person who counts stock at the depot. It grants scoped checking, not selling or approval.
2. Van trips > Weekly truck stock: prepare the weekly loaded-stock record and link its trips. Coverage planning is not required for this request.
3. Field Android > More > Truck stock: the salesman records and signs the remaining count. The count and signature use the existing encrypted outbox.
4. Receive the unload through the existing warehouse receipt flow. Stock still moves only through the inventory posting authority. A signed weekly report never zeroes stock.
5. Checker’s Field Android > More > Truck stock: choose the salesman, count Unsold, Damaged, Expired, Customer pickups, Empties and Left on van, explain differences, then draw a signature. Save uses the same signed sync/outbox protocol.
6. Office > Decide > Weekly settlement > Open the week, or Van trips > Weekly truck stock > Open: read the variance and print it.
7. Field Android > More > Remit cash: record the remittance channel, reference and receipt. Finance confirms it through the existing Cash remittances workflow. A next-day deposit may be linked to the preceding week.
8. In the weekly report, a different warehouse manager links confirmed remittances, draws a signature (mouse, pen or finger in the browser) and selects Sign and lock.

## Meaning of the report

Loaded (including reloads) − net sold − returned to depot − left on van = variance, separately for each product and its frozen unit/scale. Net sold is the existing sale/void/credited-return projection. Custody-only customer pickups and empties are counted separately; they are not subtracted from loaded stock a second time. A zero variance does not erase a disagreement between the salesman and checker: their independent counts and explanation remain on the report.

The checker’s unsold + damaged + expired count is compared with the posted warehouse receipt; disagreements are retained with a reason, never forced to match the books. A nonzero variance, stock left on the van or disagreement between counters needs a reason. Neither salesman nor checker can approve that count, including after their role is changed. Late sales, counts, cash or reload changes invalidate the checker’s source fingerprint before locking. An actually loaded week requires a salesman signature from its first count, and an unsigned upload cannot erase an existing signature. Those weeks cannot use the older unsigned office-close action; historic weeks without the loading workflow retain their legacy review path.

## Signed record and SAP

Locking freezes names, units, source quantities, three pen signatures and remittance details. Database triggers protect the signed report, its lines and links. Add correction records a new immutable note and audit event; it does not replace signed quantities. Physical corrections still use the existing inventory correction/approval workflow and their own audited movements.

“Approved - SAP pending” remains until every linked trip’s existing SAP settlement request has both acknowledged status and acknowledgement evidence. The weekly audit does not create a second SAP posting authority or acknowledge transport itself. A sample acknowledgement in a test is not real SAP certification.

## Checker and encoder coexistence

Checker and Sales encoder are additive app roles. The role constraints on profiles, invitations and assignment history retain both, whether the signed-audit or encoder work is installed first. The convergence migration also repairs an already-installed schema. The audit regression replays each role-only migration with both roles already stored; an empty-schema test alone would miss this upgrade failure.

## Proof limits and release

`truckweek-audit.test.js` covers independent counts, role upgrades, signed HTTP pull/push, duplicate replay, changed-role refusal, variance, remittance linking, immutable lock and correction. Its sale, warehouse receipt and confirmed remittance remain labelled source fixtures. The separate `truckweek-journey.test.js` runs the weekly request → independent loading approval → actual depot-to-van posting → signed Field-app sale → stock/cash count → unload → warehouse receipt → supervisor approval → salesman/checker signatures → photo remittance and Finance confirmation → weekly lock. Those business records are written by the real public workflows, not inserted as fixtures. It creates no coverage plan. Its final acknowledgement travels through the real integration outbox to the labelled local SAP mock, not Sunpride's SAP.

Web approval input is reset when the selected week, checker count or lock state changes, so a signature from another count cannot be silently reused. The locked web report keeps the signed cash amount, channel and reference visible from its frozen facts; later unlinked remittance choices cannot replace them. Older signed records without remittance details show them as unrecorded rather than inventing an amount.

The Field Android sample emulator checks separately exercise the real salesman/checker screens, finger-style touch strokes, blank-signature refusal and retained SQLCipher Room/outbox bytes after reopening. They use scripted download/auth adapters, not live accounts or a full-week authenticated upload. Signing clears stale validation feedback; opening a different week requires a fresh salesman signature. Only apps/field-android (com.sunpride.field.beta) changes; the separate van-sales-android app remains unchanged. Phone publication belongs to the weekly Sunday release; no publication is performed by this lane. Emulator setup uses an isolated read-only AVD and its serial console, without physical phones or adb commands/transport.
