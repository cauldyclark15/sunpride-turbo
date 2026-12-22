# Field low-memory recurrence and Account waiting (SP-0405)

## What changed

The diagnostics queue used to read and decode every saved event before sending a
batch of at most 200. Removing that batch read and decoded the entire queue again,
then assembled the remaining file in one string. On a weak connection, diagnostics
can reach their existing 2 MiB / 2,000-event bound. That bound did not bound the
number of live decoded JSON objects during an upload.

The queue now reads only the batch it needs. Acknowledgement removal, expiry
filtering and compaction stream one event at a time into a replacement file. The
existing count, byte and age bounds, newest-event compaction policy, identifiers,
session/version grouping and acknowledgement semantics are unchanged. A failed
replacement leaves the original file intact. Batch byte accounting now uses UTF-8
bytes rather than character count.

The Account page had another network-first reader left after SP-0387. It showed
saved name/email/role only after an online request timed out. The controller now
reads the sign-in-bound encrypted display copy first, then updates it from the
online answer. That display copy grants no permission. Explicit refusals clear the
visible identity, and request/session generations prevent an older reply from
replacing a newer answer or restoring a signed-out identity.

No offline deadline, mandatory field or extra tap was added. This does not change
which work may be recorded or sent.

## Smallest retest

1. Open Field > Account once while connected so this sign-in has a saved identity.
2. Open Account with a slow or missing connection. The saved name, email and role
   should appear without waiting for the account check to finish.
3. Leave Account while that check is waiting. Home and its saved customer list
   should remain usable. Returning to sign-in must clear the displayed identity.
4. Check normal sending after the connection returns. Work must not be entered
   again because of these diagnostics changes.

## Evidence and limits

- `TelemetryQueueTest` covers existing bounds/order/expiry, truncated lines, UTF-8
  batching, acknowledgement removal, restart preservation and failed replacement.
- `AccountProfileTest` and `AccountControllerTest` cover saved display before a
  delayed reply, explicit refusal, storage failure, overlapping answers and sign-out.
- `QueueMemoryTest` compares ART allocations of the former production peek
  algorithm with the current queue on the same physical phone and made-up backlog.
  It measures allocations, not production resident-memory peaks or kill frequency.
- `AccountLocalFirstDeviceTest` exercises the actual Field shell/controller and
  encrypted display copy on a USB phone. Its identity and unanswered network check
  are scripted sample data, not a salesman's live account or a cellular test.

Raw Android `low_memory` exits alone do not establish that a visible screen
crashed. Historical exits are reported on a later launch; the telemetry currently
stamps them with that reporting launch's version. The issue's missing screen and
aggregate counts cannot isolate which retained objects caused an exit. Keep all
those records; do not suppress background exits or claim that fewer allocations
proves every reported kill is fixed.

SP-0387 is an ancestor of the recorded beta.120 source. The operations log also
records its critical phone update as beta.118, before beta.119 was published;
beta.119 must not be dismissed as a pre-fix build. Builds .110, .111, .112 and .114
were published before that correction. A production follow-up must distinguish occurrence time from
receipt time, old builds from builds carrying the changes, and foreground from
background process importance. This issue does not change the nightly detector or
rewrite existing telemetry to improve its reported numbers.
