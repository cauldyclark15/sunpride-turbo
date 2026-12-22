# SP-0407 — retry saved store tagging after a refused GPS start

## Finding

The recurrence `location_tag / window / failed / gps_unavailable` is produced by `LiveFieldBackend.startStoreLocationService`, not by satellite acquisition or the later upload. `StoreLocationService.start` returned the same `false` for missing precise permission, disabled phone Location, an Android foreground-start refusal, and provider exceptions. The controller then stopped the saved attempt and discarded its active selector on retry. Exceptions during the service's own foreground/listener registration were silently stopped, leaving the screen saying GPS was running.

The nightly count does not identify which of those conditions affected either person. This change does not establish the physical cause of the 21 historical events or rewrite them.

## Changed behavior

- Keep the saved customer and immutable queued operations. Persist the specific start refusal with the encrypted attempt and show the appropriate next step when reopened without connectivity.
- A refused start pauses collection. Startup/scheduling checks do not repeatedly relaunch it. Only an explicit retry while at that store clears the pause. Within the existing 15-minute window, reuse the same attempt ID, original deadline and best reading; after expiry a fresh attempt still targets the same customer.
- Offer app settings for precise permission and Location settings when Location is off. Refresh the display when returning from settings. Keep a retry action for Android start restrictions and unexpected provider failures.
- Carry the persisted attempt reference through the service request, later readings and service-side failures. A late callback for a replaced target cannot stop or tag the next customer.
- Record actual start failures with specific reasons. A no-reading timeout remains failed, never a fake completion or user abandonment. Service registration failures also persist their reason instead of disappearing silently. Reports are returned after the local transaction commits.

No visit-location rule, office pin decision, customer requirement, time limit, network requirement, permission, authentication rule or upload payload is added or relaxed. The 15-minute acquisition window and all existing GPS validation/movement checks are unchanged. This supersedes the immediate-stop behavior documented for SP-0336.

## Source reconciliation

- Loren's 18 December flowcharts describe the store-visit flow; the same day's meeting notes/transcript (00:04:51, 00:26:52–00:29:49) establish phone-first saving, later sending, unplanned visits and store-coordinate geofencing.
- The Phase 1 approach PDF describes F-006 offline-first operation, F-011 outlet census/geocoding and F-024 location integrity (Wave 0, pages 17–18). It does not require a GPS reading before saving customer details or prescribe a deferred-tagging policy.
- The 21 December checkpoint transcript at 21:28 reaffirms continued use under weak/no signal and sending when signal returns.
- The 22 December sprint-planning notes/review require internal checks with steps and screen evidence. They keep customer mapping and master data in focus. The Samsung-location mention is an example, not a new acquisition rule.

The older flowchart says planned activity; the newer meetings say unplanned visits. No plan or GPS gate is introduced. Deferring the tag is the issue's requested recovery behavior, not a claimed verbatim client policy.

## Small retest

1. Field > Add customer: enter a clearly marked sample customer and save without a location. Do not uninstall or clear phone data.
2. Open the saved customer's Tag location control. If precise location is denied, confirm the customer remains saved and Open app settings is available. If phone Location is off, confirm Open location settings is available instead.
3. While physically at that store, allow precise location/turn Location on, return to Sunpride and tap Tag location now. Rechecking within the original window must retain the same attempt and best reading rather than extending the deadline.
4. Keep Sunpride open if Android refused its earlier background start. Confirm the next attempt can show waiting, a kept reading or an honest no-reading timeout. With no reading, retry outside or on the next visit; do not create another customer.
5. Reconnect and check sending separately. The customer's details must remain unchanged and a later accepted location must depend on the original saved customer. Office review of the pin is still separate.

## Proof boundaries

`StoreLocationStartTest` injects permission/provider/start outcomes through the production policy. `StoreLocationAttemptsTest` exercises persisted pause/retry, deadline/best-reading retention, failure reporting, expiry, held work, write failure and obsolete callbacks with an in-memory store. Existing `VisitSyncTest` covers immutable dependent upload through a fake transport.

Physical-device instrumentation exercises the real controller and encrypted Room in `StoreLocationBackendTest` with isolated sample storage and injected permission/start boundaries; it never changes the phone's live account, Location setting or permissions. `CensusStoreTest` checks encrypted close/reopen and dependent location creation with a synthetic reading. `StoreLocationProgressTest` exercises Compose instructions and retry controls. These are physical-device fixture checks, not real satellite reception, an outdoor field retest, a live upload or proof of reduced failure rates. Publication and client acceptance remain separate.
