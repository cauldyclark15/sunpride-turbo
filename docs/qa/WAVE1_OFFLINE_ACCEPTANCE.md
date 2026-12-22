# Wave 1 offline acceptance (SP-0377)

## Configuration audit continuation (23 December 2026, Manila)

The rebase onto `b09b29bf` kept all earlier SP-0377 commits. A fresh public-command counterexample found that `no_order_reasons` had no row capture into the shared audit index, while fleet replacement retired a prior version without reliably retaining the current command author. `integrity_policy_versions` also lacked all-event capture. The existing fiscal captures on the other route configuration tables are replaced, not duplicated, by `0878_sp377_route_configuration_audit.sql`.

The new `w0w1-config-audit.test.js` checks route/fleet configuration coverage, both rows changed by a replacement, safe facts, current attribution, rollback and an unlabelled later edit. It failed before the correction and passed afterward against disposable PostgreSQL data. Integrity office commands and both call-flow publication paths now set their transaction-local author. Only allowlisted display, state, geometry-policy thresholds and version references enter the shared index; no raw settings, sign-in trust endpoints, peripheral lists, notes or credentials are copied. No existing history is backfilled or attributed to a guessed author.

A fresh read-only production catalog check confirms the enabled `fiscal_audit_logs_immutable` UPDATE/DELETE guard and its function body. None of this branch's SP-0377 migrations is recorded there yet, so the new shared index and TRUNCATE protections must not be described as live. The repeatable server packet still returns FAILED: pausing/removing a phone or withdrawing a person's access leaves the pre-control 45-day-old request refused with HTTP 401, without an accepted receipt or saved request. This correction does not implement that recovery path or complete the linked signed phone week. Do not restart passed one-day device checks and call them a full-week result.

## 22 December checkpoint follow-through

Report the complete journey in the two agreed groups: Sprint 1 covers requesting/loading, selling and collections; Sprint 2 covers stock out, independent signed counts, cash-remittance recording and audit/settlement. Reconnection verifies both groups. This changes the delivery order, not the full-week acceptance requirement.

After JC confirms the updates are available, Sunpride restarts from step 1. Each completed test needs the exact steps followed and a screenshot or screen recording. Developer sample checks, a saved screenshot from an earlier build and a source-code inspection are not client acceptance. `result.json` therefore keeps client retest and the added screen-review checks separate and `not_run` until their own evidence exists.

The repeatable packet now includes the three files that stopped the last landing (`van-handover-close`, `van-load-difference`, `van-manifest-audit`), plus the office-selection/live-test marking regressions. It records actual pass/fail/skip counts, refuses missing summaries and nonzero exits even after passing assertions, and labels skipped suites incomplete. No timeout, product assertion or office control is weakened.

The rebased audit sweep found four newer authorities outside the previous capture list: `product_categories`, `form_choice_values`, `record_data_labels` and `record_data_label_events`. `0877_sp377_metadata_audit.sql` indexes their changes with stable keys and allowlisted facts; independently authored marking history also refuses UPDATE/DELETE/TRUNCATE. The marking writer supplies its transaction-local current author, including repeated changes by the same person. Existing data is not backfilled or relabelled, and this document does not claim that the new migration is live.

The full same-request signed phone week and pre-disable retained-work acceptance remain separate, unfinished requirements. The current result must say so even when all regression suites pass.

## Current lane rules — 21 December 2026

The current lane uses API 5000 and web 5001, within 5000..5009 only. Earlier port reservations and results below are historical. Do not start an emulator on Ubuntu; use the locked USB DEV workflow and leave the installed beta app untouched.

JC has approved synchronization before departure and again after return. Request upload, office approval and loading downloads belong before departure; checker-basis downloads, independent office review and settlement synchronization belong after return. The loaded selling trip must stay disconnected. This is settled, not a question for JC or Sunpride.

No elapsed-time offline limit applies. A clock-jump retention check is narrower than a multi-date route week, and passing ordinary tests cannot override a failed pre-disable upload. Read the current report and fresh `result.json` before using the historical results below.

## Current result and scope

This packet includes a server preflight, an additive live-lane sample fixture, and opt-in Field device instrumentation. It is not a passed full-week acceptance.
Run it again on the combined candidate after SP-0373 (stock requests), SP-0374 (request form/number),
SP-0375 (loading) and SP-0376 (checker/count/signature/settlement) land.
Never call skipped, not-built or not-run steps a pass. The earlier 20 December attempt reached real online office request approval and vision-checked web/print views, but its emulator crashed before device execution. JC's current 20 December rule prohibits starting emulators on this host and authorizes the locked USB DEV workflow below instead.

The target is Field Android: `apps/field-android/app/build.gradle.kts` sets
`applicationId = "com.sunpride.field"` and beta adds `.beta`.
Its selling code is `apps/field-android/app/src/main/java/com/sunpride/field/sell/`.
The separate `apps/van-sales-android` also implements selling; it is not a substitute for proving
`com.sunpride.field.beta`. DEV is the separate test flavor of that Field source, not the Play release artifact.
The 20 December continuation changes Field Android's offline authorization, retained references and session renewal as well as opt-in instrumentation. The separate Van app source and all iOS targets remain unchanged. The shared native-catalogue grant reader has an additive cached-filter argument, with existing default behavior preserved.

## Release-check correction (22 December 2026)

The attempted landing failed in the database-package checks, not in a new phone journey. The correction keeps the independent settlement and replay assertions, but now asserts that approval is complete and creates no SAP posting request. The small coverage-demo helper uses the exact same start/end interval for preflight and public commands, and resolves configured, verified SAMPLE store work and its channel before claiming readiness. Missing sample configuration is reported without creating a master or touching real data. This helper is for coverage demos; it adds no Wave 1 coverage-plan or channel gate.

The dependent signed check-in sample now supplies a complete five-store SAMPLE roster and explicit work masters. The same two real signed check-in/replay checks pass; no authorization or production validation was relaxed. Current proof and final package totals are in `sp-377-report.md` and the private `rectify-1222/` evidence. No Android source or device phase changed in this correction, and the pre-disable/full-week failures below remain open.

## Multi-date USB continuation (22 December 2026, Manila)

Executed outcome: online preparation, three disconnected capture processes and offline reopen passed, but ordinary reconnect failed. Of 32 retained route operations, 21 were applied and 11 were refused; the separate phone stock request was submitted once. The first two sample dates (12 and 17 December) precede the downloaded route-visit definition, first published on 20 December and replaced on 21 December. This was an invalid historical configuration fixture, not a passed old-route-work proof. Its dependent sales/count/close refusals remain preserved, and no queue or configuration history was repaired. The phone clock/radios were restored and the installed beta identity was unchanged. All 22 persisted trip audit events were indexed exactly once. See `continuation-1222/quote-fix/persisted-readback.json` in the private evidence directory.

The fixture now refuses historical setup before adding sample rows when its downloaded definition or policy does not cover the entire proposed interval. This is a proof-prerequisite check, not an offline business deadline. Do not backdate immutable configuration or accept refused operations to manufacture success; the separate ten-day retention check remains available. The full same-request signed week and all three office-disable recovery cases remain unfinished.

The first attempt also found a real Field checkout/order-review deadline hidden in the shared promotion quote adapter. Field now retains the downloaded quote without its age cutoff; actual promotion offer dates, matching store/prices and discount authority still apply. The separate Van app keeps the shared adapter's existing default. Ninety-day Field checkout/order-review regressions pass, but they do not turn the failed multi-date reconnect into a pass.

The fresh current-date control passed all four locked USB phases, including a real ten-day forward clock jump before offline reopen and restoration before ordinary reconnect. Exactly 32 route operations plus the independent stock request were accepted once; all 35 trip audit events had one matching shared-index row, the three sales kept their captured times, four calls closed with one no-sale reason, and the van's physical stock ended at zero. The sample trip is closed. Phone and office journals were read back rather than inferred from the End day screenshot. This remains current-date capture plus ten-day retention, not a signed multi-date week; see `continuation-1222/valid-control/persisted-readback.json`. Both failed historical attempts remain separate and unchanged.

The optional `SP_WAVE1_MULTI_DATE=1` fixture and the ordinary locked phone runner now capture new work on three actual phone dates, five days apart (ten days from first to last), with a fresh process each time. The initial historical trip row is explicitly SAMPLE setup because the normal planner does not create past trips. Loading confirmation, sales, cash payments, return, no-sale, unload/count/close and reconnect still use their production writers. The runner moves the phone clock only after isolating transport, reads every change back and restores the original clock plus elapsed time before reconnect and in failure cleanup. It refuses future capture dates and incompatible phase/retention-only options.

Run the fixture with `SP_WAVE1_MULTI_DATE=1` and then run `wave1-phone-run.py` normally under `phone.sh`, without `SP_WAVE1_CLOCK_FORWARD_DAYS`. The fixture supplies only historical capture dates; it never patches captured operations or acknowledgements. Read each phase's own timestamped `deviceEvidence`, compare every original byte and persisted capture timestamp, and keep a failed intermediate capture as a failure. This is an accelerated multi-date sample, not ten elapsed days in the field.

This runner still does not connect the independently queued phone request to the prepared load or perform the independent signed weekly checker/remittance stages. Its verdict therefore remains `INCOMPLETE`, even when all six phases pass. The three office-disable recovery counterexamples must also pass before the overall acceptance can be called complete. See the report for the executed outcome, not these preparation instructions.

## Recovery acceptance continuation (21 December 2026, Manila)

The repeatable `scripts/wave1-recovery-proof.js` now checks three ordinary office actions independently: pause the phone, remove the phone, and withdraw the person's access. Each uses a separate disposable, fully migrated sample company, real sign-in/binding/signatures and real office commands. A 45-day-old request succeeds while active. A second request and a valid signed upload are frozen before the office action; afterward the exact upload, fresh challenge, ordinary read, accepted receipt and persisted request are checked. No permission or signature check is bypassed to manufacture recovery.

All three current cases fail the required old-work acceptance: HTTP 401, no accepted receipt and no saved request, with the original operation unchanged. The current checker is a failing acceptance probe, not an implemented recovery path or a passing security test. New-work-after-disable, recovery concurrency, revoked-session renewal, and the full phone week remain unproved. The probe also caught an audit-target error: withdrawing an invitation previously recorded the operator's profile as the changed item. The owning command now records the withdrawn invitation, with a regression for disabled access and exact replay.

`--server-proof` runs this recovery probe before the ordinary suites. For a focused rerun, use `bun scripts/wave1-acceptance.js --recovery-proof --output <private-evidence-directory>` with the same explicit lane environment. That mode leaves the ordinary suites and every device trip step `not_run`; it does not turn them into passes. Failed recovery produces `FAILED` and exit 1 in the acceptance summary. The standalone recovery probe uses exit 2 for a completed counterexample and exit 1 for a setup/runtime error. Evidence parsing rejects stale, incomplete, repeated-control and internally inconsistent results. No schedule was created or restarted.

## Rebased continuation (21 December 2026, Manila)

The candidate is rebased onto `a93b29bd`, so SP-0373 phone stock requests are now present. Earlier statements below that phone requesting is absent describe historical candidates, not this one. The merged form reader preserves SP-0373's serialized stock readers, unread markers and notification behavior while retaining other authorized forms across day changes without expiry. The opt-in USB packet now queues an independent stock request offline, keeps its bytes and downloaded form through a physical ten-day clock jump, and sends it through the ordinary Field sender after reconnect. That request is separate from the pre-prepared route load; remote approval is never fabricated while transport is off.

The complete acceptance remains unproved. Remote request approval needs the office to receive the request, and the checker currently signs a server-derived basis that changes when retained sales/counts arrive (`truckweek/audit.js:captureCheck`). The current sender still refuses work queued before an office suspension; a real signed sample request captured 45 days earlier succeeds while active but receives HTTP 401 and no receipt after the ordinary office Suspend phone action. Preserving its bytes is not acceptance. See the lane report for the actual current phone phases and exact limitations rather than treating this packet as a full-week verdict.

The 20 December decisions override earlier SAP/PTU statements below: no SAP connection or acknowledgement and no PTU approval is a Wave 1 prerequisite. A printer is optional; no connected printer must not prevent completing a sale. The weekly report now says Approved once signed and locked, regardless of absent, pending or acknowledged legacy SAP records; the signed facts remain unchanged. Added meeting-screen checks (one two-part request, batch return with optional photo/store signature and disposal/warehouse choices, receipt reprint/cancellation, and nonblocking location observations) must each be reported as run, not built or not run; this packet does not silently mark them passed.

## Historical combined-candidate result (20 December)

Rebased onto `994fde19`, preserving the earlier commits and evidence. The current brief reserves only 5010..5019; no emulator was started. A fresh locked H10 DEV run passed the online, disconnected-capture, fresh-process offline-reopen and ordinary-reconnect phases with no skips. It retained 38 operation byte strings and received exactly 38 applied receipts; all 41 trip audit events had exactly one shared-index row. Buying order was C → A → B, with one returned unit and a fourth Store closed visit, and persisted coverage-plan count was zero. GPS, receipt paper and the return photo remain explicit sample adapters. The original failed attempt used a retired no-sale code; the final instrumentation selects Store closed from the actual downloaded controlled list and still proves that omitting the reason is refused. No queue was erased; the failed sample and its work remain retained separately.

The separate public-workflow server sample now proves the linked weekly loading → sale → unload/warehouse receipt → signed salesman/checker counts → confirmed remittance → manager lock → labelled SAP-mock acknowledgement. Acceptance caught and fixed an integration regression that sent weekly Field trips through the simple automatic close. Weekly-linked version-1 trips now retain warehouse receipt and supervisor settlement; ordinary planless route days still use their existing simple close. A Sunday request is accepted within its seven-day stock week, while a next-week trip is refused without request/audit writes.

This remains one device service date plus a server sample, not a fully disconnected week from phone request through remote approval and remittance. SP-0373 phone requesting is still absent. JC's later 20 December decision removes every elapsed-time offline deadline; the continuation implements non-expiring downloaded grants and accepts old captured work. Do not use the earlier finite-grant result below as current policy. Production catalog inspection confirms the enabled UPDATE/DELETE audit guard; the shared-index/TRUNCATE additions and new weekly capture remain pending production integration. No publication is claimed.

## Earlier one-day USB sample

The earlier locked H10 Field DEV run passed all four instrumentation phases with no skips: real online sign-in/download, disconnected capture, fresh-process offline reopen, and ordinary reconnect. It retained 38 original operations and received exactly 38 applied receipts; all matched the shared audit index. The buying-store order was C → A → B, with one controlled zero-sale call at D and no coverage plan. Three simulated receipt prints and cash-at-sale payments, one retained damaged return, stock/cash counts, unload capture and local settlement submission were exercised. This is one service date, not a disconnected week, and GPS/paper remain explicit adapters.

After that reconnect, the separate SAMPLE manager used the real office screen to receive six sellable units and one damaged return, record the 600-centavo cash hand-in, and approve settlement version 1. Read-back showed truck physical stock zero, status `closed`, and `approved_pending_sap`; those ordinary online handovers are not claimed as offline or as the missing weekly checker/signature workflow. Web and phone screenshots were checked with vision. The production audit inspection still shows the UPDATE/DELETE guard, while this branch's shared-index/TRUNCATE additions remain unapplied there.

The complete acceptance remains blocked. After rebasing onto `994fde19`, SP-0376 signed weekly checking is present and included in the server sample; SP-0373 phone requesting (`truckweek.request`) is still absent. The downloaded authority does not permit seven disconnected days, and remote office approval needs a stated synchronization boundary. The earlier phone's pre-handover "Closed on this phone and at the office" label was not evidence of office approval: the actual status was `closing` / `pending_supervisor`. Retain the original evidence rather than converting that one-day result into weekly acceptance.

## Automated preparation

Use only a migrated, private lane database. Set `SP_LANE`, `DATABASE_URL` from its private key file,
`PORT` and `SP_TEST_PORT` explicitly. SP-0377 owns 5000..5009 (API 5000; web 5001).
Do not print connection values. If using a prepared test template, it must be this lane's database,
with schema only and no mutable browser-proof data.

From the worktree:

    bun scripts/wave1-acceptance.js --server-proof --output <private-evidence-directory>

The script first runs the three-case recovery probe above, then the following exact files in separate processes, serially:

- `apps/api/test/w0w1-audit.test.js`: missing-audit regression, safe before/after, attribution,
  all five override kinds, replay, rollback and UPDATE/DELETE/TRUNCATE refusal.
- `apps/api/test/w0w1-config-audit.test.js`: route configuration/fleet row capture, replacement-version retirement, current command author, safe facts and rollback. Its failed-before/passed-after public-command checks remain distinct from device acceptance.
- `apps/api/test/org-invitation-audit.test.js`: withdrawing a person's invitation records the changed invitation rather than the operator, disables access and replays without another audit.
- `apps/api/test/selection-lists.test.js` and `record-data.test.js`: new office choices, hidden-choice compatibility, unchanged business facts and current live/test marking through the real authorized writers.
- `apps/api/test/van-handover-close.test.js`, `van-load-difference.test.js` and `van-manifest-audit.test.js`: the exact files that timed out during the previous landing; preserve handover authorization, load differences and full manifest/idempotency assertions.
- `apps/api/test/fiscal.test.js`: real sample Postgres fiscal/override writers and signed collections.
- `apps/api/test/vanops.test.js`: existing signed route replay, canonical `postMovement`, exact lots,
  unload, cash/stock count, settlement, office approval and retry. Each accepted route operation now
  checks its corresponding `audit_logs` entry.
- `apps/api/test/stock-requests.test.js`: request submission, independent approval, encoder/reference and numbering behavior.
- `apps/api/test/phone-stock-requests.test.js`: signed phone capture, rejection/revision, adjusted CDM approval, retained old requests, no coverage plan and linking the same request into actual loading. Command audits and row-change audits are asserted independently and exactly.
- `apps/api/test/truckweek-journey.test.js`: retained sample public loading → sale → unload → signed salesman/checker counts → confirmed remittance → manager lock, with no external acknowledgement. It checks the loading, signed-count, lock, remittance-link and amendment rows in the shared safe audit index. Its capture dates are more than 30 days old; this is server workflow coverage, not a week on a phone.
- `apps/api/test/auth-refresh.test.js`: bound Android sessions after ninety days, silent renewal and retained explicit office controls.
- `apps/api/test/fieldsync.test.js`: forty-five-day captured locations retain their timestamp, deduplicate and never rewind the live head; non-expiring downloaded grants.
- `apps/api/test/remittances.test.js`: forty-five-day captured remittances retain their timestamp and are posted/audited once.
- `apps/api/test/visits.test.js`: forty-five-day planless visit, note, collection and checkout preserve actual captured times and exact replay.
- `apps/api/test/orders.test.js`: a forty-five-day outside PO retains its date under the office-order path's existing commercial-plan prerequisite; this is not planless Field-route evidence.
- `apps/api/test/finish-native-jointcall.test.js`: current and forty-five-day retained coaching forms, including current office edits and scope reauthorization before replay.

Exit 1 means a proof failed. Exit 2 means INCOMPLETE (including green server tests): emulator and
full-week acceptance are still not performed by this script. It never issues a DONE verdict.
`result.json` inventories every trip step separately and saves each suite's actual output.
Source findings locate remaining approved-plan checks, missing phone request operations and missing independent weekly checking;
absence of those strings is NOT positive workflow proof. Office submit/approve already exists in `truckweek/requests.js`.
Re-inspect changed code after dependencies land.

The existing route sample uses `van-android`, one store and an approved-plan fixture. It is useful
regression coverage, but does NOT prove Field Android, three unplanned stores, disabled networking,
a week of durable local data, printing hardware, SAP or client acceptance.

## Authorized USB DEV preparation and opt-in phases

Do not start an emulator on this Ubuntu host. The older emulator runner is historical and must not be used here. JC's 20 December lane rule authorizes the two designated USB phones only, with the entire device session inside `/home/jc/.hermes/scripts/sunpride-ops/phone.sh`. The wrapper waits for a free phone and exports `PHONE`. Install only `com.sunpride.field.dev` and its test package; never clear, replace or uninstall `com.sunpride.field.beta`.

Set the documented lane environment, then run:

    bun scripts/wave1-emulator-fixture.js <private-evidence-directory>

The historical fixture filename is retained. It starts the real service on the explicit lane port with no scheduler. It adds one clearly marked sample product, 12 depot units through `postMovement`, one seller, a separate office user and approver, a van, a route, four stores, governed sample prices and fiscal settings. It creates no coverage plan and reads the persisted zero-plan count back. It prepares a same-day load through ordinary office commands; this is not the missing phone-origin stock request. Keep its random private credentials at mode 0600 and never print or commit them.

Build Field dev and its instrumentation APK against API 5000 using the installed Linux JDK 17 and `/work/android-sdk` (the Mac paths in older briefs are not usable on this host). Hold `flock /tmp/sp-gradle.lock` for the complete Gradle command; never clean. Then run:

    SP_LANE=sp377 /home/jc/.hermes/scripts/sunpride-ops/phone.sh bash -c 'python3 scripts/wave1-phone-run.py <private-evidence-directory>'

The runner requires the wrapper's inherited phone lock before its first adb command. It addresses only `adb -s "$PHONE"`, and executes `Wave1OfflineAcceptanceTest` as four separate process launches: `prepareOnline`, `captureOffline`, `reopenOffline`, `syncAfterReconnect`. Each phase records its own timestamped `deviceEvidence` directory. Read that exact directory: repeatedly pulling into the same existing directory can leave an older root copy beside the fresh nested copy. A final positional phase name retries only that phase while preserving earlier logs, but refuses a different phone from the prepared one. Each invocation reinstalls both exact DEV APKs without clearing data, because another worker may have used DEV after the previous lock was released. Prefer all four phases in one wrapper session. It removes only the lane reverse tunnel, enables flight mode and disables Wi-Fi/data for both offline phases; the instrumentation independently checks actual HTTP unreachability. It preserves pending operation bytes, compares the reopened encrypted journal, and uses only the ordinary sender after reconnect. A skip, missing pass code, nonzero exit or failed assertion is a failure, not a pass. On success or failure it stops DEV, restores and verifies the original flight-mode/Wi-Fi/data settings, and compares the installed beta version/update facts before and after. No app data is cleared.

The current SP-0377 reservation is 5000..5009. Evidence collected under the previous 5010/5011 or 5040/5041 reservations is historical; do not reuse those ports. Before updating DEV, compare the installed APK's public signing certificate with the build. If they differ, use the original authorized debug key for both DEV APKs rather than clearing the app; never replace a machine-wide key or sign DEV with the production key.

The scripted offline sample attempts C → A → B sales/collections, frozen receipt formatting to an explicitly simulated printer, a retained return and evidence, a fourth store with a controlled zero-sale reason, unloading, stock/cash counts and local close. It mounts the real selling views for screenshots. GPS coordinates and paper are explicit adapters; this does not prove physical paper, real GPS integrity, independent weekly signatures, office remittance or a full week. Every device phase remains NOT RUN until its actual instrumentation log proves otherwise.

For the physical clock-retention regression, set `SP_WAVE1_CLOCK_FORWARD_DAYS=10` on the complete four-phase runner invocation. Under the same USB lock it captures the real offline journal, advances the actual phone clock by ten days before a fresh-process reopen, reads back that change, checks that reference data and every original byte remain available, restores the original clock plus elapsed time before reconnecting, and verifies restoration of automatic time and network preferences. It also restores the clock on failure. This proves retention and reference access across a physical clock jump, NOT sales captured on ten distinct dates, an expired real session, signed weekly checking or remittance. It deliberately does not send future-dated sales to an unshifted office clock; separate historical API tests exercise genuinely old captured times.

For the Wed/Sat run, use `SP_LANE=precheck`, API 5080 and the same phone wrapper, never a running emulator. The runner accepts only the matching precheck origin. Do not treat four phase names, mocked runner unit tests or a compiled APK as completed acceptance. The phone wrapper releases its lock after a run: a later phase must acquire it again.

## Full-week checklist after the prerequisite features land

Use one clearly marked sample depot, one van inventory location, a salesman, a separate approver,
a checker, one product with two lots, three buying stores plus one zero-sale store. No approved
coverage plan may be created or seeded. Keep sample quantities small and all stock writes through
`postMovement`. Never replace a failed business step with SQL edits or direct balance writes.

Address the current lane's authorized DEV target, not the Play package. Record the source revision, package/build, wrapper-selected USB ID, fixture IDs, Manila dates,
network transitions, screenshots, operation IDs, acknowledgements and before/after quantities.
Store passwords/cookies only in private temporary files, not in the evidence ledger.

1. Online setup: sign in, bind/approve the Field DEV device and download masters, prices, stock,
   receipt series and permissions. Prove that no approved coverage plan exists.
2. Request: turn the DEV device network off and prepare/submit the stock request in Field > Sell > Stock.
   Reopen it after killing the app. Office approval cannot reach an entirely disconnected device:
   record the pending state, not an invented approved state.
3. Approval/loading: the office rejects once, the salesman revises, the office approves, the encoder
   adds the sample SAP reference and prints the form, and the checker records actual loaded stock.
   This uses JC's approved pre-trip synchronization boundary; it does not count as disconnected selling. Save both additional-stock and pull-out values, or report an unbuilt section explicitly.
4. Disconnect before departure for the whole loaded trip. Prove the API is
   unreachable from the device (airplane mode alone does not cut an adb reverse tunnel).
   Do not stop the API if the office must still use it; isolate only the test device transport instead.
5. Visit stores in an order different from their displayed route order (for example C, A, B).
   At all three, sell, inspect/print the frozen receipt, and collect payment. Record exact product,
   lot, quantity, receipt, VAT and payment references. Kill/reopen the app between two stores.
6. At the fourth store, end without a sale using a controlled zero-sale reason. Confirm the saved
   reason survives reopening. Do not introduce Wave 2 activity-list/coverage-plan requirements.
7. Capture one customer return and retained evidence/acknowledgement; verify the original receipt
   is unchanged. Reprint it after a downloaded master rename when connectivity is later restored.
8. Continue the same sample week with retained offline work. Record every tested date; a single
   one-day route is not a week. There is no offline time limit: cached authority remains until the next sync replaces it. Record any remaining refusal as a defect, not an invented daily-renewal requirement. Preserve actual capture times on reconnect.
9. Unload into unsold, customer returns, damaged/expired and empties. Checker and salesman counts
   remain distinct; collect the required signatures. Check the read-only variance equation, zero
   ending balance or explained variance, then settle and record remittance with its receipt.
10. Restore connectivity once. Allow ordinary synchronization only: no manual row edits, force-acks,
    queue deletion, artificial approval or recapture. Read back each original operation/acknowledgement,
    ledger movement, store total, return, count, settlement and remittance. Retry the same outbox and
    assert no duplicate receipts, payments or stock movements. Every change must have `audit_logs`.
11. Open the receiving office pages and capture the exact request, load, receipt, count, settlement
    and remittance. Review screenshots with vision. Keep real-printer and real SAP/PTU acceptance
    separate from an emulator preview or a labelled SAP mock.

When a prerequisite is missing, skip only that step and its true dependants, record its issue and
file evidence, and continue independent checks. Preserve every failure and partial result.

## Audit coverage change

`0430_fiscal.sql` already protects `audit_logs` against UPDATE and DELETE in production.
Its explicit owned-sample reset exception is not permission to edit real history.
The production check is read-only catalog inspection, not a production tampering test.

The gap was a missing shared index: `fiscal_capture_change` wrote `fiscal_audit_events`;
`van/facts.js:audit` wrote `van_audit_events`. Neither guaranteed `audit_logs`.
`0863_sp377_audit_logs.sql` bridges new specialized entries into `audit_logs` in the same transaction,
adds primary-keyed capture to later W0/W1 master/request/count/settlement authorities, and guards
TRUNCATE on the three histories. `0863_sp377_audit_route_masters.sql` completes loading-policy capture
and safe quantity/state fields; `0863_sp377_audit_subjects.sql` resolves recorded request/decision authors
and avoids attributing an unlabelled later edit or deletion to a previous editor. `0871_sp377_weekly_audit_index.sql` adds the eight newer weekly loading/count/lock/remittance-link and setup authorities, preserving compound keys and safe before/after quantities. Office weekly/request/lock commands set transaction-local actor context; recorded INSERT authors are used only for inserts. None of these bridges copies signature strokes, full signed facts or amendment free text into the generic index. It does not copy arbitrary van details, credentials, raw photos,
coordinates or override authorization codes. Existing history is not backfilled or re-attributed.

Master commands and signed sync operations set transaction-local actor context after authorization.
External writers without that context or recorded author remain explicitly `system:unattributed`;
never infer an author from the last person who read the row. New master tables need an explicit
coverage-list addition and a regression check; this list is not an all-future-tables promise.

## Eleven corrected programme entries

Implemented means code exists, not that Sunpride has accepted it. Unproven device/client work stays
in `next`, and F-020/F-021/F-113/F-114/F-115/F-121 remain partly built.

| Feature | File evidence                                                          | Correction                                                                       |
| ------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| F-012   | `masters/duplicates.js`, `masters/outlets.js`                          | Duplicate candidates and reviewed merge exist.                                   |
| F-013   | `masters/taxonomy.js`, `masters/census.js`                             | Controlled channel/sub-channel selection exists.                                 |
| F-014   | `masters/definitions.js:potentialClass`, `masters/outlets.js:classify` | Revenue-potential bands and decisions exist.                                     |
| F-017   | `availability/masters.js`, `masters/definitions.js:mslFrameworkRows`   | Versioned MSL resolution exists.                                                 |
| F-020   | `packages/db/migrations/0430_fiscal.sql`, `0863_sp377_audit_logs.sql`  | Audit is not editable; shared-index coverage still needs production application. |
| F-021   | `integrity/index.js:setFleet`                                          | Fleet register exists; operational rollout remains.                              |
| F-113   | `van/return-evidence.js`, Field `sell/ui/ReturnScreens.kt`             | Photo and customer acknowledgement exist; older invoices/device proof remain.    |
| F-114   | `van/container-custody.js`, Field `sell/data/VanRepository.kt`         | Container custody exists; final balance proof remains.                           |
| F-115   | `van/operations.js`, `van/route-policy.js`                             | Temperature and excursion/checkpoint checks exist; full device proof remains.    |
| F-121   | `van/reloads.js`, Field `sell/data/VanRepository.kt`                   | Reload approval/dispatch/receipt exists; offline proof remains.                  |
| F-124   | `fiscal/authority.js:OVERRIDE_KINDS`                                   | All five override kinds exist, including price.                                  |

API file paths in this table are relative to `apps/api/src/domains/` unless stated otherwise.
