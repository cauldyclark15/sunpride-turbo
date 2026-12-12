# SP-0339 — saved store-location attempt lifecycle

## What the finding establishes

The issue reports five `location_tag` starts without a completed, failed or abandoned result within 24 hours, across three people on beta.98/beta.99. This is not proof that those people deliberately stopped, that customer details were lost, or that GPS never produced a reading. No phone or production-event investigation was performed in this restricted worktree.

Inspection identified paths that can leave this exact Start-without-result shape:

- Manual tagging and saving a new customer both replace the single saved GPS session. Previously neither path settled the replaced session. Its eventual outcome could no longer be reported.
- Startup scheduled only sessions still inside their 15-minute window. An expired session left by an interrupted app/service was skipped rather than settled. The service also returned early on recording-access expiry before reporting an outcome.
- Rechecking the same active customer reported another Start, while different attempts for one customer shared a correlation key. This made retry boundaries ambiguous in the nightly process collector.
- Window reports and upload scheduling were invoked inside the transaction, before its final authorization check/commit. A rolled-back change could therefore publish an outcome that was not durable.

These are reproducible software-policy gaps, not an attribution of the five historical occurrences. The nightly collector and historical events are unchanged.

## Correction

`StoreLocationAttempts` owns the saved-session transitions used by the manual tagging, automatic customer-save and service-update paths. Its reports are returned to the caller and published only after the authorized Room transaction succeeds.

- Settle the previous session before replacing it. A genuine reading already kept is a completed acquisition; otherwise an active replacement is `failed/replaced`, not an invented reading or a claim that the person abandoned the task. Already queued location/customer operations are retained unchanged.
- Settle expired saved sessions during normal startup, even when GPS is not restarted or the recording lease has expired. No-reading expiry stays `failed/no_fix` and the existing retry guidance remains available. An active attempt whose recording access expires stops without accepting a new reading.
- Persist a random attempt identifier for each fresh attempt; reuse it, its deadline and its best reading on Check GPS again. New starts and outcomes use that same identifier, hashed by the existing telemetry facade. Legacy persisted sessions retain their original capture/store correlation when settled. A prior attempt's outcome cannot close a new retry in the collector.
- Start the automatically saved follow-up attempt through the same lifecycle, after the customer-save transaction succeeds. Its initial reading still comes from the immutable queued customer bytes.
- End an immediately refused GPS-service start once, with the correct attempt identity. A late refusal for an old attempt cannot stop its replacement.
- Retain the existing genuine GPS, freshness, accuracy, movement, mock-location, partition, authorization, held-work and office-pin rules. There is still only one active GPS target; tagging another store cannot keep recording for the previous store.

A permanently killed app cannot upload an outcome while it is not running. Normal signed-in startup settles its retained expired attempt when it is next opened; held/signed-out partitions are not reopened or reauthorized by this change. The short best-effort telemetry handoff after commit is not an exactly-once telemetry delivery guarantee.

## Automated evidence

JDK 17 and the existing Android SDK were used. No clean, install, connected test, emulator, phone or adb command was run. No API/web/iOS source changed, and no lane database initialization or data change was needed.

1. `./gradlew testDevDebugUnitTest --tests 'com.sunpride.field.census.StoreLocationAttemptsTest' --tests 'com.sunpride.field.census.StoreLocationTagTest' --tests 'com.sunpride.field.sync.VisitSyncTest' --no-parallel --max-workers=2 --console=plain`

   Passed: 56 tests, zero failures/errors/skips. This includes 12 new lifecycle cases, 12 existing GPS policy cases and 32 existing sync cases. Lifecycle tests execute production transition code with an in-memory FieldStore boundary and synthetic readings; they do not execute Android GPS or Room.

   Cases cover repeated checks, manual and automatic-save replacement, expired serialized reopen, preserved queued reading bytes, completion with a kept reading after lease expiry, fresh retry identity/dependency, both legacy target types, immediate and stale service-start refusal, expired recording access, held partitions, and independent persistence/enqueue failures.

2. `./gradlew assembleDevDebug testDevDebugUnitTest lintDevDebug compileDevDebugAndroidTestKotlin --no-parallel --max-workers=2 --console=plain`

   BUILD SUCCESSFUL. Parsed JUnit XML: 264 suites, 1,664 tests, 1,662 passed, two assumption skips, zero failures/errors. Skips: `SapMasterWireTest.F004_nativeDecoderAcceptsTheActualSapMasterProjectionPacket` and `ManualDiscountTest.actualApiCertificateVerifiesExactUnicodeFactsAndRefusesChangedExpiredOrPreviouslyDeniedCart`. These fixture-dependent unrelated tests were not counted as passes.

   Lint: zero errors, 117 warnings and 24 hints. Android test sources, including the new Room replacement/rollback/reopen case in `CensusStoreTest`, compiled successfully but were NOT executed.

3. The focused run used explicit lane configuration. The combined gate ran with the host's default dev endpoint configuration because exports in a background shell did not carry into the next command. The final APK was then rebuilt successfully with explicit `SP_LANE=sp339`, the lane URL consumed without printing, the specified JDK/SDK, `PORT=5000`, dev API `http://127.0.0.1:5000` and dev web `http://127.0.0.1:5001`. This was an endpoint-only APK rebuild, not another full gate. Generated endpoint constants were checked against those exact values. No live service was started or contacted as part of the lifecycle proof.

4. `git diff --check` passed.

## Follow-up checks for the authorized delivery owner

After distributing the accepted Android build:

1. At a store, open Customers > choose a customer > Store location > Tag location now. Leave the screen and reopen it. Check GPS again must retain the same deadline and any already kept reading.
2. Let a no-reading attempt expire, close/reopen the app, then retry while still at that store. The customer stays saved; no reading must not be reported as successful. A fresh attempt must have its own start/result pair.
3. Start tagging one customer, then start tagging another (also exercise saving a new customer). The first attempt's outcome must be recorded without deleting customer/location outbox entries or attaching the new store's fix to the old store.
4. Check permission/Location-off behaviour, actual service continuity, OEM process interruption, encrypted Room rollback/reopen, and real GPS acquisition. Reconnect and confirm the office receives only accepted genuine readings and retains final pin authority.
5. Compare a matured cohort from the distributed build with earlier builds. The added automatic-save starts and per-attempt retry identities change the denominator; do not claim a lower field failure rate merely because starts now have terminal failure results. Historical missing outcomes are not reconstructed.

Publication, physical UI/GPS/service behaviour, live uploads and improvement in the five reported users' experience remain unverified by this lane.
