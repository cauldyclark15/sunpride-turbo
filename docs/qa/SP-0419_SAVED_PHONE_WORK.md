# SP-0419 saved phone work: receive, then review

Status: PARTIAL. The receive-for-review workflow is implemented and exercised with private sample data. The physical withdrawal proof is not complete. Recovery remains off by default and restricted to the exact private SP-0419 databases; do not publish this as a completed phone fix.

## Decision, 23 December 2026

JC decided that when the save time of retained phone work cannot be proved, the office receives the original work for review. Intake changes no sales, stock or cash. The office approves it through the ordinary business checks or rejects it with a reason. Neither decision restores the phone or person's general access. This supersedes the earlier open question; no further JC decision is needed.

No offline age limit, retention duration, deadline or new business restriction was added. A phone's reported date, a valid request signature, or a new contact on reconnection is not independent proof of an older save time.

## What is implemented

- Phone pause/removal and person deactivation retain an upload-only actor/device record. Recovery uses the original bound key and ordinary fresh request proofs, without issuing a login, renewing a session, downloading other data or unholding recording access.
- Retained earlier and later operations both enter the immutable review inbox when their actual timing is unknown. Receipt runs no business handler. Duplicate intake returns the same review; changing an operation under its old identifier is refused explicitly.
- Setup > People > Phone saves contains the review inbox, using the shared table and the existing administrator capability. It shows the person, phone, store when applicable, saved work, phone time and arrival time. The detail shows readable product/truck/quantity/money facts, available inline evidence, missing pictures and the final decision with who and when.
- Approve serializes the decision and invokes the ordinary operation handler. Its normal dependency, pricing, payment, stock and receipt checks still apply. Inventory records the active office approver, while the business record and retained original identify the salesman. Concurrent repeated approval posts once.
- Reject requires a reason, posts no business effect, and retains the original and final decision. Final decisions and submitted originals cannot be changed or deleted by ordinary writes.
- Android keeps the first recovery envelope separately in encrypted Room. It does not rewrite the saved intent bytes, clear a held partition or drop dependent operations whose parent acknowledgement has not arrived. The office materializes only same-phone, same-person approved dependencies, leaving the received original unchanged.
- A signed-out phone can send its retained work and poll only those operations for a decision. It reports that the office received the work and is reviewing it, then shows the office's result if it can receive it. Review is not reported as a business acknowledgement.
- Inline signatures/pictures remain in the received original. Referenced pictures that have not arrived are explicitly marked Missing. The ordinary photo uploader is not granted general access after withdrawal. Full retained media delivery and photo-only queues still require the remaining proof below.

## Save timing for future work

The new optional challenge observation and Android same-boot running-clock record are kept separately from immutable business bytes. All field and selling DAO outbox insertions capture the available observation transactionally. Reboot or invalid optional timing data yields no observation rather than guessing an offset or preventing an ordinary save.

The office also retains a hash-bound witness when an ordinary signed push reaches it while the device/person is authorized. This establishes that those exact details existed before a later withdrawal, even if the subsequent business attempt is refused or its response is lost. It does not make phone-supplied time authoritative, restore access, skip business validation or automatically approve a review item. Where no independent witness exists, the work still requires office review. Clock-disagreement/reboot physical timing and reduction of future manual review are not yet claimed as accepted.

## Retained original physical failure

Keep `/home/jc/cnc/_plans/sunpride-lanes/sp-419-evidence/usb-clock-diagnostic` intact.

The earlier H10 run saved a second request after the ordinary office pause, but its reported timestamp was 1,540 ms before the office instant:

- Office pause: `2026-12-22T23:38:39.348Z`.
- Later capture's reported time: `2026-12-22T23:38:37.808Z`.
- Original result: its outbox became `done`; the original instrumentation run failed.

The new API regression retains that exact offset as an unproved later save and requires receipt for review without posting. That is a synthetic regression, not a replacement physical pass. The original failed instrumentation output is retained, and pause/removal/person physical acceptance is still required.

## Verified software proof

Evidence root: `/home/jc/cnc/_plans/sunpride-lanes/sp-419-evidence/2026-12-23-office-review`.

- HTTP/PostgreSQL tests cover all three controls, unproved before/after saves, default denial, immutable duplicate intake, concurrent approval, rejection, unchanged originals, denied ordinary access, decision attribution and outcome polling.
- Additional unmocked sale/stock/cash regressions cover each control. Intake leaves sales/payments/movements unchanged, two concurrent approvals create one sale/payment/movement, cash expectation rises once, stock falls once, and rejected work adds nothing. Invalid stock and payment approvals retain the normal refusal and roll back all effects.
- Evidence tests cover the exact office witness, separately retained same-boot observation, inline signature, explicitly missing photo, required rejection reason, missing dependency and database retention guards.
- Real local Chrome proof uses explicitly marked sample data and the real office page/HTTP handlers. The browser clicks Approve and Reject, the host reads back one approved request and no stock/sales/cash effects from intake or rejection, and screenshots show the review actions and final attribution. This is office UI proof, not a physical phone or client acceptance.
- The exact final gate totals, initial failures and corrected reruns are recorded in the lane report and generated verification summary. No whole-repository publication gate is claimed.

## Physical proof protocol

Run `scripts/saved-phone-work-proof.js` only inside `/home/jc/.hermes/scripts/sunpride-ops/phone.sh`, with the SP-0419 lane and API port 5040. Install DEV only. Never clear or uninstall existing DEV/beta work, change a phone's clock or start an emulator. Compatible APK signing may use the owner's existing Mac Studio debug key without exporting it; compare every non-signature APK entry with the Ubuntu build.

The test uses real Keystore signing, real HTTP and encrypted Room in an isolated sample namespace. Capture is programmatic, not a salesman tap-through journey. For each control it saves before the office action, waits for the normal office command, saves again, and requires both unproved records to wait in review with no business writes. The host approves the first twice, rejects the second, verifies exactly-once effects, and allows the phone to receive both results without ordinary access.

A phone install failure is not a product acceptance result. A busy phone is an unproved step, not a JC blocker. Retain the exact failed attempt and use a bounded ordinary DEV reinstall through the same phone helper; never attribute it to a user's settings without proof.

## Office retest steps after the physical safeguard passes

1. On a designated DEV phone, save work without sending it.
2. In Setup > People > Phones, pause the phone; save another item before the phone learns of the pause, then reconnect.
3. In Setup > People > Phone saves, find both original saves, their person/phone/store, phone time and arrival time. Neither should have changed sales, stock or cash.
4. Open the earlier work, inspect the details and evidence, then Approve. Repeating approval must not duplicate it.
5. Reject the later work with a reason. Check that it posted nothing and both decisions retain the person who decided and the time.
6. Confirm the phone can show the received/review/result wording but cannot sign in, download or record other work.
7. Repeat for phone removal and making the person inactive. Include selling, cash, dependent visits, inline signatures and missing/retained pictures.

## Remaining and release boundary

- Complete the physical pause/removal/person proof and retain the installed build identity, results and beta metadata. No successful physical correction is claimed until it actually passes.
- Complete retained-media and photo-only queue proof, native dependency/decision persistence, clock disagreement/reboot/delayed reconnection, and a real salesman UI journey. Missing-photo disclosure is implemented; full byte recovery is not claimed.
- Reconcile phones disabled before the new history exists without inventing historical cutoff or permission facts.
- Keep the separate SP-0377 multi-date route-sales acceptance distinct from this recovery experiment.
- iPhone/iPad remain on hold and were not changed, built or tested. No live, Drive or Play publication or client approval is claimed.
