# Saved phone work and office review

Implementation and QA notes for SP-0419. The lane report, not an older checkpoint or this document, carries the current verdict.

## Decision

JC's 23 December 2026 decision is implemented: saved work from a paused phone, a removed phone or an inactive person is received for office review. Receipt never changes sales, stock or cash. Even an exact earlier office witness is evidence for the reviewer, not permission to post automatically. There is no recovery age limit.

A phone clock or same-boot counter cannot establish which side of an unobserved office cutoff a save belongs to. Work with unproved timing is retained and labelled for review, never silently posted or silently discarded. Work proved to be after the cutoff remains refused. Older already-switched-off phones have an explicitly unproved historical cutoff; the implementation does not invent one.

## Implementation

- Append-only cutoff history freezes the original phone/person/scope at pause, removal or person deactivation. Ordinary credentials, download access and recording authority remain withdrawn.
- A narrowly scoped device-proof challenge permits only saved-work receipt, decision receipt and retained-photo receipt. It does not reissue an ordinary session, release a held partition or return a work bundle.
- Immutable original operations are deduplicated by their original phone/person/request identity and content. Office review rows and decisions remain durable.
- Setup > People > Phone saves shows the person, phone, applicable store, saved details, claimed phone time, arrival time, switch-off reason and timing caveat. Approve runs ordinary business checks in the same transaction as the decision; Reject records a reason and posts nothing. The decision records who and when.
- Dependencies resolve only from durable acknowledgements for the same original phone/person. Native later notes may depend on the preceding note rather than directly on Start; local Start references still resolve from that phone/person's acknowledged original. Original received bytes are not rewritten.
- Separate encrypted photo queues remain recoverable even when no ordinary outbox rows are left. JPEG bytes are review-bound and deduplicated separately. Office approval converts retained bytes into ordinary media only inside the posting transaction. Missing pictures, invalid business facts or unresolved earlier steps leave the review pending without posting.
- The website can preview retained pictures, nested and flat inline pictures, and captured signatures. Multiple pictures are numbered; missing and received evidence are distinguished.
- Recovery envelopes and photo decisions use an allowlisted phone-owned transactional writer, not the ordinary summary-cache writer that refuses held partitions. Repeated cache purges remove downloaded data and authority while retaining only original recovery bytes, first-send bytes, timing records and decisions. First-send envelopes and final decisions cannot be changed.
- Office-bound photo rows leave the ordinary upload queue. Final office photo decisions remain recorded while original encrypted photos remain on the phone; rejection cannot later be bypassed through the ordinary uploader after renewed access.

## Verification and preserved evidence

The private evidence root is `/home/jc/cnc/_plans/sunpride-lanes/sp-419-evidence/2026-12-23-office-review/`.

- After the final rebase, API typecheck and one complete touched-area run passed: 208 passed, zero failed, zero skipped across 15 files (`rebased-api-final.log`). `continuation-verification-summary.json` retains per-file logs and earlier attempts. Web TypeScript, all four touched suites (75 tests) and lint also passed after rebase (`rebased-web-final.log`). The Android tree and recovery source paths were byte-identical across rebase, so their final physical/build evidence remains applicable without rebuilding identical phone code.
- The first broad API run and initial failed-file retry hit shared PostgreSQL connection exhaustion and cleanup timeouts. Their logs are retained. Unchanged tests passed using the empty, migrated lane database as the documented test template; no other service or database sessions were stopped.
- API counterexamples cover all three withdrawal controls, ordinary access denial, receipt and decision replay, zero posting before approval, normal sale/stock/cash checks, rollback on invalid approval, legacy phones, dependent notes and separate photos. Office authorization follows main's existing company-wide admin policy; sales users cannot list, decide or read review pictures.
- Web TypeScript, four relevant suites (75 tests) and lint passed. Later evidence-label and inline-picture changes were checked with the touched suite, TypeScript and lint again.
- The final Android build, unit tests and lint passed after the held-store/photo correction: 1,901 unit passes and two existing opt-in assumption skips across 297 classes. Exact skips are retained in `continuation-android-final-summary.json`. All eight signer tests also passed.
- Compatible DEV signing is documented by exact non-signature ZIP-content comparisons. No app or test contents are changed by re-signing. The generated DEV endpoint is checked against port 5040 without printing secret configuration.
- Earlier `physical-4/` H10 evidence is preserved as historical proof, not presented as proof of later photo/held-store changes.
- `continuation-physical-final/` preserves the extended H10 failure that exposed a real bug: held summary-cache writes did not persist recovery envelopes or the photo decision. Its assertion was kept. The correction uses the dedicated writer and a repeated-purge counterexample; the final result belongs in the lane report.
- `continuation-physical-nonstream/` is the final passing H10 run: one instrumentation test passed with zero skips/failures, covering all three withdrawal controls, ordinary-access denial, held encrypted work, unchanged original bytes, once-only posting after office approval, retained photo-only delivery and durable rejection. Repeated cache purge removes the sample summary but preserves recovery originals; rejected pictures cannot enter the ordinary upload queue. Beta install metadata remained unchanged. A preceding Redmi streamed-install failure remains in `continuation-physical-verified/`; the final run uses a non-streamed DEV install.
- `continuation-web-current/` contains real sample-data browser actions against the lane HTTP service and PostgreSQL, including reading both decisions back. It is not a mockup, production deployment or client acceptance.

## Retest deliverable

`/home/jc/cnc/_plans/sunpride-lanes/sp-419-proof.json` contains one office-facing entry. Five unedited, inspected browser pictures were copied to `/home/jc/cnc/_plans/sunpride-lanes/retest-proof/pics/419-1.png` through `419-5.png`. The entry and picture bytes were validated locally. Nothing is attached to the board by this lane; attachment belongs to the lead's go-live step.

The pictures show office review, evidence and decisions. They do not show hand-entered phone screens, a process restart, live customer records or a production release. The physical proof is a targeted DEV instrumentation flow, when reported passing, using real device storage, device proof and the lane service; it is not a human end-to-end route-week acceptance.

## Differences for JC

- Earlier wording asked for proved pre-switch-off work to be accepted automatically; JC's newer decision requires office review and no posting until approval, including uncertain save times.
- The client material found for stock/cash/person workflows does not establish a historical phone-clock proof or a restoration policy; the interface discloses that uncertainty and does not restore access.

## Release boundary

This is lane-only source and sample-data verification. No push, merge, live deployment or app publication is performed by this lane. Retesting on the public website or Play-delivered app requires the lead to publish the accepted artifacts. iPhone/iPad work remains on hold and was not changed, built or tested.
