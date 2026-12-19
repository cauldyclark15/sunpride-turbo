# Wave 1 offline acceptance (SP-0377)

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
Only opt-in Android instrumentation is added; no production Android behavior, separate Van app source or iOS source is changed by SP-0377.

## 20 December USB sample result

The latest locked H10 Field DEV run passed all four instrumentation phases with no skips: real online sign-in/download, disconnected capture, fresh-process offline reopen, and ordinary reconnect. It retained 38 original operations and received exactly 38 applied receipts; all matched the shared audit index. The buying-store order was C → A → B, with one controlled zero-sale call at D and no coverage plan. Three simulated receipt prints and cash-at-sale payments, one retained damaged return, stock/cash counts, unload capture and local settlement submission were exercised. This is one service date, not a disconnected week, and GPS/paper remain explicit adapters.

After that reconnect, the separate SAMPLE manager used the real office screen to receive six sellable units and one damaged return, record the 600-centavo cash hand-in, and approve settlement version 1. Read-back showed truck physical stock zero, status `closed`, and `approved_pending_sap`; those ordinary online handovers are not claimed as offline or as the missing weekly checker/signature workflow. Web and phone screenshots were checked with vision. The production audit inspection still shows the UPDATE/DELETE guard, while this branch's shared-index/TRUNCATE additions remain unapplied there.

The complete acceptance remains blocked: the SP-0373 phone request and SP-0376 signed weekly audit are absent from this candidate, the current downloaded authority does not permit seven disconnected days, and remote office approval needs a stated synchronization boundary. The phone's pre-handover "Closed on this phone and at the office" label must not be used as evidence of office approval: the actual pre-handover status was `closing` / `pending_supervisor`. See the external SP-0377 report and timestamped evidence; earlier failed attempts remain retained.

## Automated preparation

Use only a migrated, private lane database. Set `SP_LANE`, `DATABASE_URL` from its private key file,
`PORT` and `SP_TEST_PORT` explicitly. SP-0377 owns 5040..5049 (API 5040; web 5041).
Do not print connection values. If using a prepared test template, it must be this lane's database,
with schema only and no mutable browser-proof data.

From the worktree:

    bun scripts/wave1-acceptance.js --server-proof --output <private-evidence-directory>

The script runs three exact files in separate processes, serially:

- `apps/api/test/w0w1-audit.test.js`: missing-audit regression, safe before/after, attribution,
  all five override kinds, replay, rollback and UPDATE/DELETE/TRUNCATE refusal.
- `apps/api/test/fiscal.test.js`: real sample Postgres fiscal/override writers and signed collections.
- `apps/api/test/vanops.test.js`: existing signed route replay, canonical `postMovement`, exact lots,
  unload, cash/stock count, settlement, office approval and retry. Each accepted route operation now
  checks its corresponding `audit_logs` entry.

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

Build Field dev and its instrumentation APK against API 5040 using the installed Linux JDK 17 and `/work/android-sdk` (the Mac paths in older briefs are not usable on this host). Hold `flock /tmp/sp-gradle.lock` for the complete Gradle command; never clean. Then run:

    SP_LANE=sp377 /home/jc/.hermes/scripts/sunpride-ops/phone.sh bash -c 'python3 scripts/wave1-phone-run.py <private-evidence-directory>'

The runner requires the wrapper's inherited phone lock before its first adb command. It addresses only `adb -s "$PHONE"`, and executes `Wave1OfflineAcceptanceTest` as four separate process launches: `prepareOnline`, `captureOffline`, `reopenOffline`, `syncAfterReconnect`. A final positional phase name retries only that phase while preserving earlier logs, but refuses a different phone from the prepared one. Each invocation reinstalls both exact DEV APKs without clearing data, because another worker may have used DEV after the previous lock was released. Prefer all four phases in one wrapper session. It removes only the lane reverse tunnel, enables flight mode and disables Wi-Fi/data for both offline phases; the instrumentation independently checks actual HTTP unreachability. It preserves pending operation bytes, compares the reopened encrypted journal, and uses only the ordinary sender after reconnect. A skip, missing pass code, nonzero exit or failed assertion is a failure, not a pass. On success or failure it stops DEV, restores and verifies the original flight-mode/Wi-Fi/data settings, and compares the installed beta version/update facts before and after. No app data is cleared.

The current SP-0377 reservation is 5040..5049. Earlier evidence from 5010/5011 is historical; do not reuse those ports. Before updating DEV, compare the installed APK's public signing certificate with the build. If they differ, use the original authorized debug key for both DEV APKs rather than clearing the app; never replace a machine-wide key or sign DEV with the production key.

The scripted offline sample attempts C → A → B sales/collections, frozen receipt formatting to an explicitly simulated printer, a retained return and evidence, a fourth store with a controlled zero-sale reason, unloading, stock/cash counts and local close. It mounts the real selling views for screenshots. GPS coordinates and paper are explicit adapters; this does not prove physical paper, real GPS integrity, independent weekly signatures, office remittance or a full week. The seven-day check must respect the existing grant rather than extending it in a fixture. Every device phase remains NOT RUN until its actual instrumentation log proves otherwise.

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
   This needs a pre-trip synchronization boundary; JC must clarify the literal network-off-from-request
   requirement versus the required remote approval. Do not silently restore connectivity and call it
   a whole-trip-offline run. Save both additional-stock and carry-over values.
4. Once the authorized boundary is agreed, disconnect for the whole loaded trip. Prove the API is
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
   one-day route is not a week. Respect the actual lease/day-boundary behavior and report refusal.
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
and avoids attributing an unlabelled later edit or deletion to a previous editor. It does not copy arbitrary van details, credentials, raw photos,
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
