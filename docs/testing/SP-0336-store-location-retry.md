# SP-0336 — deferred store-location progress and retry

## Finding

The `location_tag/window/abandoned/no_fix` event is emitted automatically when a bounded GPS attempt ends without a usable reading. It does not record a person cancelling tagging. A timeout can happen in the background, so the attached Home or Customers screen is not proof that anyone gave up there. The reported four events do establish missing readings; they do not establish their physical cause.

The Tag location control previously displayed a fixed "Trying GPS" message after a tap and never read the persisted result. Reopening always displayed "Location not tagged yet", even if the current attempt was running or had kept a reading. Repeated taps also replaced the same customer's attempt, resetting its deadline and dropping its local best-reading selector (already queued readings were retained).

## Correction

- Show the current customer's account-scoped, encrypted attempt as waiting, improving, kept, timed out or stopped. Poll only while that customer's attempt is active, and restore the status when reopened without connectivity.
- Explain that a no-reading timeout does not remove the saved customer. Offer another attempt at the same store, including on the next visit. Do not create a second customer or attach a stale reading.
- Rechecking an active attempt preserves its original deadline and best reading. A later attempt after expiry starts a fresh bounded window for the same capture/store identifier.
- Explain Location-off separately from mobile signal, offer the phone's Location settings, and retain the precise-permission request. An immediately refused foreground-service start is reported as a start failure, not a successful start; its retained attempt is stopped and retryable.
- Emit the automatic no-reading window result once as `failed/no_fix`, not `abandoned/no_fix`. Keep genuine missing-GPS failures observable; do not report a no-reading timeout as successful. Existing recorded events are unchanged.

The save transaction, immutable customer bytes, separate dependent location operation, GPS-only selection, mock rejection, freshness/accuracy/departure limits, authorization checks and office pin authority remain unchanged. Only one current follow-up attempt is retained, as before; starting another customer's attempt replaces it without removing already queued readings.

## Automated proof

In `apps/field-android`, using the lane's JDK 17 and SDK with the dev origin on port 5020 and web URL on 5021:

1. `./gradlew testDevDebugUnitTest --tests 'com.sunpride.field.census.StoreLocationTagTest' --tests 'com.sunpride.field.sync.VisitSyncTest' --no-parallel --max-workers=2`
2. `./gradlew compileDevDebugAndroidTestKotlin --no-parallel --max-workers=2`
3. `./gradlew assembleDevDebug testDevDebugUnitTest lintDevDebug --no-parallel --max-workers=2`

JVM cases execute timeout → serialized reopen → next-visit retry → genuine synthetic GPS → dependent upload and retry without changing the saved customer or duplicating its upload. Upload uses the real sync engine with an in-memory store and fake signed transport, not a live connection. Additional cases retain weak/best readings across rechecks, reject mock/network/stale/late readings, stop on departure, isolate another customer's status and report each window only once.

`StoreLocationProgressTest` is Compose coverage for timeout/retry/kept text and the disabled starting button. In this lane it is compiled only, not executed: phones and adb are excluded. Compilation is not screen, GPS, permission-dialog or service-scheduling proof.

## Android field check for the release owner

1. In Customers, open a customer without a pin and choose Tag location now while at that store. With mobile data and Wi-Fi off but precise Location on, confirm progress can be reopened without losing the attempt. Check GPS again must not restart the 15-minute clock.
2. Where no GPS reading can be obtained, let the attempt expire. Confirm the customer remains saved, the message explains retrying outside/on the next visit, and another attempt still targets that same customer.
3. At the same store with clear sky, retry. Confirm the kept-reading message appears, then reconnect and check sync status; the customer must not be duplicated. Have the office verify the pin.
4. With phone Location off, confirm the guidance and Open location settings action. Return after enabling Location and try again. Denying precise permission must leave the customer intact and show permission guidance.
5. Navigate away/background during an active attempt, then return. Confirm actual Android service continuity and stop limits. Confirm office-corrected pins are never moved silently.

Physical satellite reception, OEM background behaviour, permission/settings interaction, production uploads, published app delivery and a reduction in event rates are not established by this lane's automated proof. No production data or historical telemetry is rewritten.
