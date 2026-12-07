# SP-0293: Field Sign in stopping-point investigation

## Finding

The nightly signal is real as a count of newly received stopping-point records,
but it does not establish eight failed sign-ins, thirty affected people, or a new
sign-in regression. No authentication behavior has been changed for this issue.

The investigation read production telemetry in a PostgreSQL read-only transaction.
It used the same test-identity, installation and development-version exclusions as
the nightly review. No account, device, session or application data was changed.

Review window: 2026-12-06 23:00 through 2026-12-07 23:00 Asia/Manila
(2026-12-06T15:00:00Z through 2026-12-07T15:00:00Z, end exclusive).

## What the records actually establish

- Eight `session_end` records received during that window, across eight sessions
  and six installations, named `sign-in` as their stopping point.
- Three describe activity before the review day. Android closes an unfinished
  telemetry session on the next launch, so receipt time is not stopping time.
- The other five stops occurred on the review day, across three installations.
  This is an observed count as of the review cutoff, not a promise that every
  phone had uploaded its records yet.
- Only one final visit to Sign in contains a password attempt followed by
  `invalid_credentials`. That installation later records successful sign-in;
  this does not prove the account or person was the same.
- Seven final visits have no recorded sign-in attempt. Five of the eight sessions
  previously displayed signed-in screens. Existing events do not distinguish a
  deliberate sign-out from other reasons for returning to Sign in.
- The “30 people” in the alert comes from everyone viewing Sign in, not people
  whose sessions ended there. The review mixes authenticated profile identifiers
  and anonymous installation identifiers when counting people. The diagnostic
  reports installations and sessions separately instead of claiming a person count.
- Forty-eight sessions viewed Sign in on the occurrence day, across twenty-five
  installations. Startup briefly displays Sign in while an existing session is
  restored, so a view alone does not prove the person needed to enter a password.
- The preceding baseline contains three observed stops, on older occurrence
  dates, although the receipt-day baseline used in the alert was zero. Only four
  UTC dates of baseline activity are observed; this is not complete seven-day
  coverage and cannot establish that the behavior is new.
- The stopping-point records were emitted by beta.90 and beta.91. One beta.91
  record describes a session observed on beta.90: the next launch's version must
  not be presented as proof of the original session's version.

### Anonymous case reconciliation

All times below are UTC. Case numbers are local report ordinals, not person,
installation or session identifiers.

| Case | Stopped at     | Received at    | In review day | Attempt on final Sign in visit                            | Later success on same installation |
| ---- | -------------- | -------------- | ------------- | --------------------------------------------------------- | ---------------------------------- |
| 1    | Dec 4 22:46:42 | Dec 7 01:04:39 | No            | None observed                                             | Yes                                |
| 2    | Dec 5 11:44:59 | Dec 6 15:38:11 | No            | None observed                                             | No observed success                |
| 3    | Dec 6 01:45:41 | Dec 7 05:13:46 | No            | None observed                                             | Yes                                |
| 4    | Dec 7 00:54:58 | Dec 7 01:17:36 | Yes           | None observed                                             | Yes                                |
| 5    | Dec 7 01:05:31 | Dec 7 01:10:06 | Yes           | Incorrect credentials                                     | Yes                                |
| 6    | Dec 7 01:12:45 | Dec 7 01:15:54 | Yes           | None observed; earlier sign-ins in this session succeeded | Yes                                |
| 7    | Dec 7 02:53:33 | Dec 7 04:32:45 | Yes           | None observed                                             | Yes                                |
| 8    | Dec 7 04:32:46 | Dec 7 11:49:51 | Yes           | None observed                                             | Yes                                |

## Repeatable diagnostic

Run `bun scripts/telemetry-sign-in-exits.js --end 2026-12-07T15:00:00Z` with
`DATABASE_URL` supplied privately by the authorized operator. When reproducing
the nightly exclusions, also set `TELEMETRY_EXCLUDE_EMAILS_FILE` to the existing
operator-maintained team-email file. Neither value is printed.

The command:

- Uses one read-only transaction with a 30-second statement timeout.
- Separates receipt-day and occurrence-day cohorts, sessions and installations.
- Reconciles each received stopping-point record with its final Sign in visit.
- Labels absent final-view evidence unknown, rather than claiming no attempt.
- Returns only allowlisted facts and anonymous case numbers; no profile,
  installation or session identifiers, emails, passwords, messages or bodies.
- Refuses an incomplete read above 100,000 events instead of silently truncating.
- Reads eight receipt-days ending at the explicit cutoff. Counts are limited to
  evidence in that collection horizon; a missing earlier event is not absence.

Tests: `SP_LANE=sp293 bun test ./scripts/telemetry-sign-in-exits.test.js` with the
lane's `DATABASE_URL` supplied privately. The SQL integration case uses only
connection-local temporary fixture tables on a named `sunpride_lane_*` database;
without a lane connection that case is explicitly skipped. Synthetic test
fixtures are not the production evidence described above.

## Disposition and limits

There is no evidence here for changing password verification, extending sessions,
removing phone checks, weakening device approval or resetting anyone's account.
The known incorrect-credentials event should not be described as a proven defect
in credential verification. A successful sign-in on one installation is not a
full physical-phone workflow proof.

The nightly review is an external operator tool, not part of this repository.
Its receipt-time grouping and viewer-based person count are unchanged by this
lane. Before treating another stopping-point alert as a regression, use the
occurrence-time and final-attempt reconciliation above. Updating that external
detector and proving any actual remaining sign-in failure are separate remaining
work; this diagnostic is not an Android fix or a phone distribution change.
