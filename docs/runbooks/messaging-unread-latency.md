# Diagnosing recurring unread-message latency

This runbook is diagnostic preparation, not a claim that SP-0295 is fixed.
The original slow calls have not been reproduced or attributed to a specific
layer. Do not reduce the phone's slow-call reporting or change unread totals to
make the finding disappear.

## Known observations

Read-only production inspection of the reporting window
2026-12-06 15:00 UTC through 2026-12-07 15:00 UTC reproduced the issue's nine
successful slow calls: median 10,178 ms, p95 13,715.6 ms, maximum 13,864 ms.
Their recorded version is 1.0.0-beta.91. There are five distinct linked profiles
and one call without a linked profile; that does not independently establish
six identified people.

The reporting window uses received_at. One of those calls occurred at
2026-12-06 07:38:08 UTC and was uploaded the following day; do not mistake late
uploads for new occurrences. The other slow calls still include occurrences
after the earlier unread-query and session-activity corrections.

At inspection, chat contained 67 messages, 34 current memberships and five
mention rows, with at most four current memberships per user. EXPLAIN ANALYZE
of the exact production unread statement for the reader with the largest
unread sequence range took 0.174 ms on a warm subsequent observation (0.526 ms
on the first observation). This is a real query-plan measurement, not the
historical request or a phone-network measurement.

The retained ingress log window had ten unread requests, all successful, with
a maximum request time of 90 ms. It did not cover the historical slow calls.
Neither these recent fast requests nor the small query plan prove that the
historical delay was outside the application.

## Timings prepared by this change

GET /api/v1/messaging/unread now adds Server-Timing fields:

- context: routing and authenticated-context construction, including session
  lookup/activity and current profile resolution;
- policy: password-change and partner boundary checks;
- handler: the messaging access check, unread counts, caller display identity
  and response construction;
- total: elapsed application request time through response construction.

An application duration greater than 3,000 ms also produces one structured
`[api] slow unread` log line with only the fixed method/route, response status
and numeric phase durations. Refusals and exceptions retain the same timing
breakdown. Logging failure cannot replace the response. Other routes are not
instrumented. No account identifiers, message content, credentials, headers or
query values are logged.

The timing starts when the application receives the request. It does not
measure DNS, TCP/TLS setup, ingress queueing, the phone's connection, response
transport or time before application dispatch. Existing phone telemetry remains
unchanged and therefore still detects the original user-visible delay.

## Next observation

1. Make the diagnostic change available through the normal authorized delivery
   process. It needs no schema change or phone-app rebuild. An unshipped change
   cannot produce production timings.
2. Obtain an actual slow occurrence: Messages unread badge, approximate clock
   time and timezone, whether Wi-Fi or mobile data was in use, and whether the
   other connection behaves differently. Do not request passwords or message
   contents.
3. Read the matching application timing log and ingress request/upstream times
   before their log window rotates. For a safely authorized reproduction, read
   Server-Timing from the response without saving authorization headers.
4. Compare the same occurrence, not an unrelated later fast sample. A slow
   context phase directs investigation to auth/profile work and connection
   waits; a slow handler directs investigation to the messaging gate/counts and
   identity lookup. A slow ingress response with fast application timing needs
   inspection between those boundaries. A slow phone measurement with fast
   ingress and application timings needs a network/connection investigation.
5. Correct the demonstrated cause and repeat that exact scenario. Keep unread
   accuracy, current membership, revoked-session and disabled-account checks.

## Local proof and limits

The focused tests exercise real local HTTP/native bearer authentication,
organization profile readers and PostgreSQL locks with two sample identities,
one conversation and one message. Unread completes while a SHARE or UPDATE
session lock is still held; its optional activity timestamp is skipped and
updated on a later request. This guards the existing session-activity fix,
not a new latency repair. The previous unread-history query-plan tests remain
unchanged. Controlled-clock timing tests verify phase attribution and log
privacy; their clock values are not performance measurements.

No physical phone or production authenticated HTTP flow was exercised by this
work. The reported 4–14 second delay and its root cause remain unproven locally.
