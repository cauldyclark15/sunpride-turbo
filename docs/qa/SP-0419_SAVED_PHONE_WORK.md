# SP-0419 saved phone work: blocked prototype

Status: BLOCKED. Do not publish this branch as a completed fix or present its private-company checks as Sunpride acceptance.

## Implemented preparation

- Office phone pause/removal and person deactivation record a frozen upload-only actor/device interval.
- The candidate uses the original bound phone key and fresh ordinary request proofs; it never issues a login, renews a session, downloads data or unholds recording access.
- The candidate reuses ordinary business handlers, dependencies, immutable replay hashes and transaction receipts; successful recovery adds office-visible provenance in the same transaction.
- Android preserves the existing encrypted queue reference before an office withdrawal ends its session. A separate sender can run while signed out.
- Setup > People > Phones has plain received-work labels for these records.
- No saved-work retention duration was added.

## Why it is not enabled

The real H10 proof accepted a second stock request that was captured only after the office had paused the phone. The unchanged assertion expected that request to remain refused, but its encrypted outbox state was `done`. The earlier request did arrive. This is a failed acceptance criterion, not a passing phone proof.

The candidate compares the phone-reported recording time with the office cutoff. The retained diagnostic shows the later capture's phone timestamp preceding the office cutoff. A fresh valid device signature does not independently establish when an older operation was saved. Private API checks with aligned clocks cannot settle this distinction on their own.

`SP419_RECOVERY_PROOF_ONLY=1` now permits the experiment only in the exact SP-0419 lane or its disposable test databases. The default service refuses the restricted recovery route; even setting the flag against another database cannot enable it. This is a safety fence around unfinished code, not a business deadline or a new user requirement. Ordinary access checks remain unchanged.

## Verified and prepared proof

The API regression uses an invented private company and a 45-day-old stock request. Inside the explicitly enabled private experiment it covers office pause, removal and person deactivation, bearer-free signed delivery, concurrent duplicate delivery, changed replay refusal, business validation and office provenance. It also checks that removing the proof-only setting denies recovery without another business receipt.

The physical opt-in test uses real Keystore signing, real HTTP and real encrypted Room storage. Its preference/database namespace and scheduler are isolated from existing DEV work; queue capture is programmatic, not a salesman tap-through journey. It saves before the office action, waits for the normal office command, saves again, and requires the second request to be refused. Keep this assertion unchanged.

The host runner is `scripts/saved-phone-work-proof.js`. Run only under the shared USB phone helper, with the SP-0419 lane and port 5040. It installs DEV only and retains diagnostic logs and beta package metadata. A compatible DEV app and test APK can be signed on the owner's Mac Studio using its existing debug keystore, without exporting the private key; compare every non-signature APK entry with the Ubuntu build. Never uninstall or clear existing DEV/beta work to solve a certificate mismatch.

## Retained-record boundary

The existing `IntentRow` stores the immutable operation and the phone's `createdAt`. `DomainOutbox.intent` sets both `deviceTime` and that timestamp from `System.currentTimeMillis()`. The selling `OutboxRow` similarly retains operation bytes and `createdAt`. Neither schema binds each saved operation to an office-time/monotonic-clock observation and boot identity at capture. A last-sync timestamp or a new challenge at resend is not a measurement of the clock offset at an earlier save.

Two distinct cases therefore need separate treatment:

- Future captures: establishing and persisting an adequate time basis is unfinished engineering, not a reason to ask Sunpride for data. Test clock disagreement, reboot, delayed delivery and a save immediately around withdrawal; never rewrite an operation already sent or add an age deadline.
- Existing unanchored records: automatically posting all of them could accept after-withdrawal work; refusing all of them loses legitimate earlier work. Choosing a receive-for-review workflow without posting sales, stock or cash changes the requested behavior and requires JC's decision. No such workflow is implemented or implied by the existing refused-work list.

The prototype must remain disabled while these cases are unresolved. Default-mode HTTP checks now try an unprocessed earlier and later request for each of the three controls, read back zero receipts/business records/provenance markers, then explicitly opt into the private aligned-clock experiment. Separate unit checks cover the exact opt-in and database-name fence. These prove containment of unfinished recovery, not recovery acceptance.

## Retest after correction

1. Save a stock request on the DEV phone without sending it.
2. On the office website open Setup > People > Phones, select the phone, and pause it.
3. Save another request before the phone learns of the pause, then reconnect.
4. Confirm the earlier request arrives once, the later one is not accepted, and ordinary work/download access stays disabled.
5. Check Received from this phone for the switched-off-phone label.
6. Repeat with phone removal and making the person inactive, then include retained selling, cash and photo-dependent work.

## Remaining

- Establish a reliable recording-time basis without rewriting previously sent operation bytes or adding an offline age limit; do not infer old physical capture times from the phone's current clock.
- Agree the treatment of retained older work whose recording time has no independently established basis before introducing an office-review rule.
- Finish saved media delivery. Photo-dependent selling work is deliberately retained rather than falsely marked uploaded; the ordinary photo uploader still requires active access.
- Verify historical cutoffs for phones already disabled before the migration; do not invent a historical authorization snapshot.
- Complete all three physical cases and retained-work types, office visual proof and the separate SP-0377 multi-date route-sales acceptance.
- No live publication, Play/Drive update or client approval is claimed.
