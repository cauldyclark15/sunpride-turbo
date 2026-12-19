# Stock requests (SP-0373)

## Try it

- Field Android: More > Truck stock > Add request. Choose the truck and quantities. Save as draft keeps unfinished entries on the phone, including across a restart. Submit request queues the immutable request in the existing encrypted outbox.
- Website: Decide > Stock request > Open, or Work > Stock requests > Open. Adjust Approved per product and choose Approve. To reject, enter Reason if rejected, then Reject.
- Field Android: Sync. The decision appears in Truck stock with a new-decision badge. Android also shows a notification if notification permission is granted; tapping it opens that request. Open a rejected request, change its quantities and Resubmit.

## Boundaries

- Any day, including Sunday and midweek. Several requests may belong to the same Monday-start week. No approved coverage plan or trip is required to request stock.
- Salesmen see only their own requests. A CDM uses the manager role and the current organizational subtree of both the stored request and the salesman. The maker, submitter and salesman cannot approve or reject their own request.
- Draft/revised saves, submission and decisions write transactional audit rows. Outbox replay, request revisions and office command receipts prevent duplicate or stale decisions.
- Phone requests extend the existing truck-week record and lines. Requested, approved, actually served and counted quantities remain distinct. The office can add trip membership to that same approved request when preparing its load. Loading uses adjusted approved quantities; physical stock still changes only through the existing loading/postMovement flow.
- SRQ identifies the phone request. Approval issues the existing STR stock-transfer request number once; the existing encoder, SAP SO reference and A4 print workflow remain available. Neither approval nor requesting stock posts an inventory balance.
- Local notifications and read markers use the encrypted account/device/scope partition. No paid push service or FCM is required. Denying notification permission leaves the in-app badge and request available. Decisions arrive on the next successful stock projection refresh; background scheduling is best effort.
- Only apps/field-android changes (published beta ID com.sunpride.field.beta). Its embedded sell/ route-sales implementation is the shipped Field code. apps/van-sales-android is the separate POS application and is unchanged. iOS is unchanged.

## Verification

The signed API regression exercises real PostgreSQL and HTTP push/pull, rejection, revision, adjusted approval, scope withdrawal, audit/replay, multiple requests and the handoff to the existing loading record, without a coverage plan. JVM tests cover the outbox payload and notification/badge rules. Web tests cover both review surfaces and line adjustments.

The opt-in StockRequestLiveEmulatorTest uses the real Field backend and encrypted store, creates through the Compose request screen, and pauses for CDM website decisions. It requires an owned emulator, private sample fixture file and host-controlled offline/online steps. Removing adb reverse alone is not an offline proof: an existing pooled HTTP connection may remain open. Verify connection refusal and unchanged office rows before continuing.

See the issue report for executed checks and the separate acceptance verdict. A built instrumentation APK or a signed API test is not a completed emulator loop. No publication or physical-phone acceptance is implied.
