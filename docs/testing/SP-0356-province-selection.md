# SP-0356 — recurring Province refusals in Field enrollment

## Reproduced remaining path

SP-0332 removed new arbitrary geography answers from enrollment pickers but deliberately retained old saved text. A saved draft containing Province `Cebu` under the recognized Region `0700000000` still failed the current submission check with `invalid_option`, even with all other required answers valid. The new regression failed against the unchanged production code at the draft validation assertion, before applying this correction.

The supplied finding includes both `required` and `invalid`. Required means no Province was supplied. Aggregate telemetry does not contain these people's values or taps, so this reproduction does not attribute all ten events to old drafts or claim a measured reduction in production errors.

## Changes

- Show the selected Region's official provinces directly in the enrollment form, with descriptions/codes, a name/code filter, radio selection and a separate selected-answer summary. One tap saves the string code; filtering alone never chooses, replaces or clears it. There is no dialog confirmation or blank action beside search. Deliberate clearing is separately labelled for drafts.
- Recover older geography answers only from unique full official name/display-label matches under their selected parents. Apply the same resolution to form restoration, completeness/validation and payload creation. Region, Municipality and Barangay shared the old typed-answer behavior and use the same conservative recovery; an exact code is never padded, truncated or inferred.
- Preserve unknown, partial, ambiguous and wrong-parent answers for correction. Blank remains blank and cannot complete enrollment. Missing lists explain connecting/reopening Add customer or saving as draft. No client requirement is waived and telemetry remains unchanged.
- Re-evaluate missing barangay packs when the initial geography arrives after an already-saved Province. Keep the current nullable missing-province download key so successful downloads stop the request and a failed download does not create a retry loop. Recover old Province names before requesting their barangays, preserve the existing Municipality/Barangay recovery and changed-field error clearing, and retain a manually entered postal code. The combined regression reopens one saved draft with all three names, recovers the parents from the base pack and Barangay from a later pack, then verifies the same draft and immutable submission retain all official codes and the manual ZIP.
- Retain the permissive missing-list typed-place recovery in the separate Edit customer address controls.

## Small retest once an Android build includes the fix

1. Open More > Add customer. Without Region, check the Province guidance and absence of province choices. Choose the customer's Region; its provinces should be visible without opening another window. Nothing should be selected automatically, including a one-province list.
2. Search by name and full code, then tap the correct province. Check the circle and Selected summary. Filter for another/nonexistent province and confirm the saved answer stays unchanged; no typed-value submission should appear.
3. Choose Municipality and Barangay, save as draft and reopen it from Drafts. Confirm the same province and dependent choices remain. Finish the remaining information and submit.
4. Reopen an older draft whose Province was entered as a full name (for example Cebu) under its correct Region. With downloaded geography, check it becomes the official selection without discarding Municipality/Barangay. Unknown or ambiguous names must remain available to correct, not become a guessed province.
5. Clear Province using Clear province for draft. Confirm descendants clear and submission marks Province as required. Tap a listed province: its error should clear immediately. Changing Region must also retire the old selection/filter while preserving identity details.
6. With a missing province list, save unfinished work as a draft and reconnect/reopen Add customer. Verify choices become available rather than typing an invented place. The existing Edit customer missing-list typed-place recovery remains separate.

## Evidence boundaries

Executed JVM regressions cover the failing legacy-draft path, full canonical geography recovery, leading-zero draft/outbox roundtrips, blank/unknown/ambiguous/wrong-parent refusal and province filtering/selection state. The Android build and lint output and exact result counts are recorded in the lane report.

Compose regressions cover real-screen parent gating, immediate selection, filter independence, missing-list guidance, clearing, missing-error correction through submission, and legacy restoration. They are compiled only. No phone, emulator, adb, instrumentation execution, production write, publishing or client-acceptance proof is claimed. API, web and iOS code are unchanged.
