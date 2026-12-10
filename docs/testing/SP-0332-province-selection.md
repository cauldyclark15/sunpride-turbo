# SP-0332 — Province selection in Field enrollment

## What the finding means

The supplied health finding contains only `required` for `customer_enrollment.province_code`. This proves a missing selection at a submission attempt, not rejection of a supplied valid province code. The individual people's form values and taps were not inspected.

The previous enrollment location controls allowed arbitrary typed answers, offered name-only geography searches even though the search prompt said name or number, and let child pickers open before a recognized parent was chosen. These are reproducible affordance/validation mismatches; the change does not claim they explain every reported event.

## Changes

- Enrollment Region, Province, Municipality and Barangay use searchable official selections, including short lists. Search checks both the displayed place name and its stored code. A tap on a result or the explicit Use button is still required; searching or cancelling never chooses a place.
- Dependent enrollment pickers wait for a valid parent. A new parent clears previously selected descendants under the existing rules.
- Province guidance distinguishes an unchosen Region, a missing downloaded list, and an old unrecognized Province. It explains how to choose, download the list or keep unfinished work with Save as draft.
- Province remains required before Submit for approval. No geography value is guessed, no requirement is removed, and unknown historical draft text is retained for correction.
- The shared Edit customer address controls keep their existing permissive typed-place recovery. Postal code remains optional and editable.

## Small Android retest (not performed in this task)

Use an app build containing this change. This task does not publish or install a build.

1. Open More > Add customer. Before choosing Region, confirm Province says Choose Region first and cannot open; Municipality and Barangay must also wait for their parents.
2. Choose the customer's Region. Open Province, search by its name, then cancel. Confirm no Province is filled automatically. Search by its official code and tap the listed result or Use. Confirm the chosen name is shown.
3. Select Municipality and Barangay. Save as draft, leave the form, open Drafts and reopen the same entry. Confirm the same selections remain.
4. Search for a nonexistent Province. Confirm there is no action to submit arbitrary search text as a province. Cancel and confirm the previous selection remains.
5. Change Region. Confirm Province, Municipality, Barangay and Postal Code are cleared but customer identity details are retained. Choose the new locations before submitting.
6. Leave Province blank for a draft, then tap Submit for approval. Confirm Province is marked as required and nothing is submitted. Save as draft must still preserve the unfinished form.
7. If the location list is missing, confirm the message explains connecting and reopening Add customer; do not invent a place code. After downloading, repeat name/code search and draft reopen without a connection.
8. In an existing customer's Edit screen with missing downloaded places, confirm its typed-place recovery remains available.

## Automated evidence boundaries

The executed JVM regressions cover name/code search, ambiguous and unknown searches, draft reopen, required Province checks, parent-change clearing, and canonical immutable outbox serialization preserving leading zeroes. The Android build/lint results are recorded in the task report.

Two Compose regressions cover the real enrollment screen's parent gating, short-list search, explicit confirmation, cancellation, draft-only blank action and missing-list explanation. They are compiled only: no phones, emulators, adb or instrumentation execution are authorized by this task. No physical-phone, production, or client-acceptance proof is claimed. Web/API/iOS code is unchanged.
