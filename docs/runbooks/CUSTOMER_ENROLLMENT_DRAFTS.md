# Customer enrollment drafts (SP-0241, SP-0244)

In the Field app, open More > Add customer (or Add customer on the Customer mapping Home).

## Android workflow prepared for the next app update

These instructions describe the two-option workflow implemented for SP-0244. See the version check below before asking a tester to use it.

1. Enter whatever customer details are available.
2. Tap Save as draft. Even an empty form or partly typed value can be kept; this action does not check required answers, location or a storefront photo. It keeps the form on the phone and queues a separate copy for office visibility, not approval or use as an approved customer.
3. The Drafts list shows saved unfinished customers. Tap a customer to reopen it, or Add another customer to begin another. The Drafts button keeps any partly filled current customer before opening the list.
4. Edit the draft and save it again. Only Save as draft and Submit for approval are offered on Add customer; the separate Save customer action is removed. Repeated draft saves update the same draft and keep other saved drafts.
5. Tap Submit for approval when ready. This checks current required answers and entered values, marking missing details on the form. GPS remains best effort and the storefront photo optional under the existing enrollment rules; supplied evidence still has its validity checks.
6. Open More > Customer profiles for separate Drafts, Submitted for Approval and Approved Customers sections. A submitted form waiting to sync is identified separately from an unfinished draft. After syncing, the submitting salesman can correct the pending profile with Save details; approval makes it read-only in Field.

Drafts are encrypted and scoped to the signed-in account, device and area. Several forms can be kept without signal and restored from local storage. Submitting removes only that draft from the unfinished list, while a confirmation copy protects it until sync. An office change or approval is never overwritten by a stale phone revision. Previously opened submitted profiles can reopen from their authorized encrypted copy without signal; queued changes remain subject to current access and approval status when they arrive.

Office administrators and approvers use Customers > Drafts to view unfinished shared profiles after sync. The list is read-only and has no approval action. Only formally submitted profiles appear in Customers > New customers for review; a pending correction does not silently withdraw a submission, but missing required answers still prevent approval. Older incomplete customers saved by earlier app versions are kept in Drafts rather than the approval queue, without making a duplicate customer.

Home and Customers show the unfinished count and open Drafts. With notification permission, the phone requests a reminder after a draft save and each morning while drafts remain; Android may delay delivery under battery restrictions. At sign-in/sync, older unfinished customers belonging to the same person can also return to the phone's Drafts list. A newer office change remains protected.

Typed place answers do not create entries in official geography lists. Recognized official selections with conflicting parents still need correction. Existing durable customer references used by visits, orders and collections are preserved; the two-option form does not create a new incomplete operational customer on Save as draft.

Other standard Field forms have Save as draft for unfinished text, selections and supported photos. Reopen the same record/form to continue. These are local unfinished forms, not posted money, orders, attendance or evidence; final recording keeps the domain's real-data checks. They are separate from the customer draft-alert count. Sell-area carts keep their existing Hold/Recall workflow.

The remaining verification and physical-phone checklist are in `docs/delivery/SP-0241-OFFLINE-ACCEPTANCE.md`. This source change is not a published phone update.

Discard and start again removes only the open draft. Saved drafts for other customers remain in Drafts.

## App version check — 4 December 2026

The currently available Android Field app is **1.0.0-beta.88** (version code **88**). It does **not** contain the new two-option workflow above. The existing draft feature and the latest requested workflow are different versions of this feature; the version containing the latest change is not published yet. Do not ask testers to verify that change merely by updating to beta.88, and do not guess a future build number.

Verified sources at this check:

- Google Play internal testing: **Latest release: 88 (1.0.0-beta.88)**, **Available to internal testers**.
- Google Play closed testing - Alpha: **Latest release: 88 (1.0.0-beta.88)**, **Available to selected testers**.
- The website's `/api/v1/apps/latest?app=field` reports version 88 from source `f19228b5a4c17dd38d965ba5346984f481a65e6c`.
- The workflow implementation is `9415f9f4b11527a41ffe5a0016e91f75607cc95a`, which is not an ancestor of that published app source.
- The live office images include the workflow implementation: API `9415f9f4b1`, web `b7893cb555`.

To compare a phone, open **Account > This phone > App version**. Office staff can find the latest published version in **Setup > Phones** or **Setup > People**, under **Latest Field app**. That box identifies the newest app, not which individual fixes it contains.

Before naming an app version for the revised workflow, confirm the APK/AAB source includes the implementation and read the exact version and availability on both Play tracks. An internal-only update or a version still in review is not availability to every tester. Keep a phone's installed version separate from store availability, and never uninstall to update: drafts may exist only on that phone.

## iPhone and iPad

iPhone/iPad work is on hold. No iOS code, build, simulator or device was changed or exercised for this Android/web continuation. Earlier iOS draft work is not proof that the newly requested workflow is available on iPhone.

## Verification boundaries

The lane checks use isolated sample customer records, signed request fixtures, web render tests and Android JVM tests. They cover incomplete drafts, multiple saved forms, serialization/restoration, submitting one while retaining another, office draft visibility without approval, pending corrections and the approved-profile lock. They are not a live-phone, physical restart or no-signal acceptance walkthrough.

When the app containing the change is available, check More > Add customer with two incomplete drafts, close and reopen without signal, then complete and submit only one. After sync, check the office Drafts and New customers lists, correct the submitted profile, approve it and confirm it moves to Approved Customers and is read-only on the phone. Keep the other unfinished draft throughout. The exact gate results and remaining proof belong in the SP-0244 lane report.
