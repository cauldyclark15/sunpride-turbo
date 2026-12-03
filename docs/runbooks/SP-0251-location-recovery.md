# SP-0251: recover kept store locations without changing the phone

## Confirmed cause

A successful customer edit or repeat save has its own immutable `census.capture` request ID, but it does not create another enrolment. The old `store.location` lookup searched only enrolments and legacy census captures. It could therefore answer “Saved store not found” even though the capture receipt identified the existing customer.

The correction also resolves the accepted capture receipt, bound to the same person and device, then applies the store's current scope/status checks. It does not infer ownership from a mutable draft ID or relax GPS validation.

## Release-owner procedure

1. Land and run the corrected API before recovering any kept entries. No phone publication is required for this correction. Do not uninstall, clear phone storage, recreate the customer or ask the salesman to recapture the work.
2. Read the exact `op_refusals` entries and the referenced `census.capture` receipt. Confirm the saved operation is `store.location` from `field-android`, its capture was applied by the same subject/device, and its receipt points to the intended existing customer. The screenshot's owner is not established by this lookup.
3. Supply the intended database connection through `DATABASE_URL` without printing it. From `apps/api`, explicitly name the kept refusal IDs:

   `bun scripts/recover-store-locations.js --apply <refusal UUID> [<refusal UUID> ...]`

   The tool accepts at most 20 IDs, never scans or automatically retries all refused work, starts no listener or scheduler, and returns nonzero for any refusal it cannot recover.

4. Read back each exact refusal, its operation receipt, store-location evidence and pending pin. Confirm the original customer and enrolment are unchanged. Repeat the command: it must return `duplicate` with the same acknowledgement and must not add evidence or pins.

## Safety and limits

- Recovery uses the original stored operation bytes, request ID and timestamps. It runs the ordinary sync transaction, including current active account/profile, role/scope, phone ownership/binding/custody/integrity, capture ownership, dependencies, GPS provider, non-mock flag, accuracy and fix freshness guards.
- The original seven-day upload limit remains in force. Do not alter timestamps or coordinates to force acceptance. A transferred store, disabled account, suspended/revoked/rebound phone or invalid GPS reading remains refused.
- Marking the kept entry resolved, its acknowledgement and business writes are atomic. The refusal payload is retained; no customer or local phone work is deleted. Repeating or overlapping recovery and a phone resend uses the same receipt/idempotency protection.
- A better phone reading can replace a pending field pin, but never a pin confirmed by the office. Existing GPS evidence can also be better than a recovered reading, in which case acceptance does not move the pin.
- Recovery fixes the website's copy of the work. Existing “not accepted” history on beta.86 may remain on the phone; do not promise that history disappears or clear it. Confirm the customer's pin in Customers > New customers > Store locations.
- Lane proofs use disposable fixtures. They do not prove recovery was applied to production or identify the screenshot's owner. The release owner performs and verifies production recovery separately.
- iPhone/iPad remains on hold; no iOS changes are part of this correction.
