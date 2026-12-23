# SP-0428: physical customer-typing proof

## What this checks

Customers > Add customer must retain fast text entry while automatic draft saves run, with and without a connection. The baseline already includes SP-0409's demonstrated customer-screen restore-race correction: a delayed restore may hydrate the screen only while its captured draft is still the holder's current snapshot. That does not establish the cause of the particular historical SP-0350 misspelling, and no shared Material text-box defect has been established.

`CustomerTypingPhoneTest` is an opt-in physical test of the production CensusScreen, LiveFieldBackend, Android Keystore and SQLCipher draft book. It uses invented accounts against the isolated SP-0428 service, not production customer data. Compose semantics navigate and read the screen; actual input comes from touchscreen events on the installed keyboard, not whole-string text replacement. A short pause during each burst lets automatic retention checkpoint an unfinished answer. The only semantic clearing is preparation of an already-tested field before its second trial.

The test inventories the screen's editable controls, covers the ordinary and ADP text answers, inline search boxes and reachable search dialogs, compares displayed text with the intended text, and compares the full in-memory form with the encrypted checkpoint. It then uses Save as draft and opens that encrypted book with a fresh holder before repeating without a connection. Search text is not a saved customer answer. Existing blur capitalization is allowed; missing/reordered letters are not.

## Safe execution

Use JDK 17 and the existing SDK. Run Android builds only under `flock /tmp/sp-gradle.lock`; never clean. Build the DEV flavor only and supply the explicit lane origin. Install using the signing identity already on the test phone: a different debug certificate must be corrected by signing, never by uninstalling the existing app.

Start the ordinary service with SP_LANE=sp428, the lane URL consumed from its private file, HOST=127.0.0.1, PORT=5023, API_ORIGIN=http://127.0.0.1:5023 and WEB_ORIGIN=http://127.0.0.1:5024. Use the documented database migrations and geography seed only on sunpride_lane_sp428.

Wrap the entire device reservation in:

    /home/jc/.hermes/scripts/sunpride-ops/phone.sh bash -c '...'

Inside it, every device command must use `/work/android-sdk/platform-tools/adb -s "$PHONE"`. Do not launch an emulator. Preserve the existing DEV APK, test APK and private data before testing. Do not install over, clear or uninstall `com.sunpride.field.beta`.

The private `files/sp428-proof.json` input contains an invented account's email/password and origin `http://127.0.0.1:5023`. Never commit or print it. Use a separate account for each phone. The instrumentation entry point is:

    am instrument -w -r \
      -e class com.sunpride.field.census.CustomerTypingPhoneTest \
      -e sp428UsbProof SP-0428 \
      com.sunpride.field.dev.test/androidx.test.runner.AndroidJUnitRunner

Use `-e sp428Probe true` only to calibrate the actual keyboard and collect its exposed key bounds. A probe pass is not a typing pass. Wait for the keyboard's own layout to settle as well as Compose: the H10's accessibility tree briefly reported a number key below the physical screen while changing keyboard types. Reject out-of-screen bounds and tiny long-press number hints, and switch to the actual number/symbol keyboard instead of tapping those hints. These are test-tool calibration controls, not evidence about the cause of the historical SP-0350 name.

When `files/sp428/offline-ready` contains exactly `ready`, remove only the lane's reverse, close the task-owned API including pooled connections, turn off Wi-Fi/mobile data, and acknowledge by creating `files/sp428/offline-go`. Restart only that API before the next phone's online setup. Removing a reverse alone can leave an existing pooled connection usable; keep the API shutdown and first-offline-keystroke ordering in the evidence. The test also checks a refused fresh connection before continuing. Use private internal files for these markers: run-as on newer phones can receive Permission denied for external-storage paths. Never mistake shell error output for a ready marker.

Collect `files/sp428/` before restoring original work. Keep typed values, measured elapsed times, keyboard calibration, form readbacks, screenshots and the instrumentation result together. Restore the original connection state and prior DEV artifacts/data, hash-check the original private files, and read back the unchanged beta identity before releasing the phone. Preserve new test files separately rather than deleting data.

## Evidence interpretation

A physical test using a local sample service is not proof of production publication or client acceptance. A fresh screen/holder read proves encrypted draft reopening; it is not by itself a full process-death/relaunch test. The historical SP-0350 picture does not contain an input-event trace, so its misspelled name alone cannot establish whether the app, keyboard or test tool caused it. Do not blame the tool without a discriminating recorded comparison.

The inherited SP-0409 before/after proof distinguishes its demonstrated restore race from this historical uncertainty. Do not change field requirements, normalization or keyboard settings to make a typing check pass, and do not add a typing-rate restriction.

## Client-source reconciliation

Read Loren's customer guide and draft-completion slides with their reviews, the 18 December SFA flowcharts and Phase 1 approach, the 18 December Gemini/Misha records and the newer 21/22 December reviews. The sources describe customer entry, saved unfinished work and internal evidence before client retesting; they do not prescribe a typing-rate limit. The newer split-name and Save as draft / Submit for approval layout supersedes the older single-name/Save customer pictures. No validation or workflow change belongs to this typing investigation.

## Recorded proof and remaining checks

The retained H10 proof passed 42 input trials per connection state: 34 editable customer answers and 8 reachable search boxes, 84 trials altogether. Automatic encrypted checkpoints and explicit Save as draft followed by a fresh-holder reopen matched every customer answer in both states. Its four screenshots show the correctly entered invented name. The customer screen, draft holder and shared text-box sources are unchanged after rebasing, so this completed phone check was not repeated.

The resumed Redmi attempt installed the DEV artifacts and reached the real sample service, but its USB debugging transport disappeared after the test started and before any verified typing result was recorded. Do not count it as a pass or as an application typing failure. Connected typing, automatic checkpoints, explicit save/reopen, and the entire no-signal phase on the Redmi remain unproved. Retain its interrupted result separately from the completed H10 proof.

The software is ready for QA; the incomplete Redmi matrix is disclosed, not hidden behind a software-blocked verdict. The historical SP-0350 misspelling remains unattributed, so no test-tool diagnosis or completed replacement SP-0350 acceptance pictures are claimed. Evidence and preservation records are under `/home/jc/cnc/_plans/sunpride-lanes/sp-428-evidence/`.
