# Stock requests (SP-0373)

## Office question

Which stock requests are waiting for my decision, and how much should I approve?

## Try it

- Field Android: More > Truck stock > Add request. Choose the truck and quantities. Save as draft to keep unfinished entries, or Submit request to queue it. The same menu reopens the saved new draft. The outbox sends the immutable submitted request on the next sync.
- Website: Decide > Stock request > Open, or Operations > Van day > Trips > Stock requests. Adjust Approved per product and Approve, or give a reason and Reject.
- Field Android: Sync. The decision appears in Truck stock with a new-decision badge; Android also shows a notification when notification permission is granted. Tap it to open that request. A rejected request can be edited and resubmitted.

## Boundaries

- Any day of the week, including Sunday and midweek. Multiple requests may refer to the same Monday-start stock week. No coverage plan or trip is required.
- Salesmen read their own requests only. CDM uses the manager app role and the seller's current organizational subtree. This is intentionally narrower than the other office screens' company-wide manager grant. Own approval is refused, including for a manager or owner using the phone.
- Draft/revised edits and submit/approve/reject changes have transactional audit rows. Replay and expected revisions protect double taps and stale decisions.
- SRQ numbers use the shared document counter. The provisional scope is company-wide SUNPRIDE; changing the final printed request form/encoder workflow belongs to its own issue.
- Requested and approved quantities are not physical stock. Approval never writes an inventory balance or posts a movement. Served/count fields are separate and initially 0 / not counted; the existing weekly truck count remains available under Truck count. Linking picking/receiving and counts to each request is follow-on stock-in work, not permission to invent served quantities from an approval.
- Notification and seen markers use the existing encrypted account/device/scope partition. No paid push service or FCM was introduced. Permission denial leaves the in-app decision and badge available. A decision reaches the phone on its next successful stock projection refresh; Android background scheduling is best effort.
- Only apps/field-android (beta application ID com.sunpride.field.beta) changes. apps/van-sales-android is a separate POS app and is not changed.

## Verification boundary

The signed API regression exercises PostgreSQL and actual HTTP push/pull with invented data and no plan. JVM tests cover the outbox payload, revision and unread decision rules. These are not a live phone or emulator acceptance proof. See the issue report for executed gates and the no-adb restriction.
