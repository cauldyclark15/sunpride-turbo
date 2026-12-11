# SP-0334: recurring Contact Person warning investigation

## Outcome

Investigation and repeatable diagnostics are complete; an entered-name rejection
is not reproduced. Keep the issue open for Sunpride's clarification rather than
claiming a phone fix or changing the client's completion rules from event counts.

## Production evidence

Read-only replay of the original review interval, using the existing review's
test-account, installation and development-build exclusions:
2026-12-10T15:00:00Z through 2026-12-11T15:00:00Z, end exclusive.
No customer names, entered values, addresses, credentials or identity identifiers
are exported. This is historical production evidence, not an interactive phone
reproduction.

| Reported version | Raw warning signals | Submissions missing Contact Person | Paired field signals |
| ---------------- | ------------------: | ---------------------------------: | -------------------: |
| 1.0.0-beta.93    |                   6 |                                  3 |                    3 |
| 1.0.0-beta.99    |                   8 |                                  4 |                    4 |
| 1.0.0-beta.100   |                   2 |                                  1 |                    1 |
| Total            |                  16 |                                  8 |                    8 |

Each submission is accompanied by a field warning for the same contact check.
The screen emits both `form_field_error` and a failed `form_submit`, and the
nightly collector unions both into `form_validation` counts. Thus the stated 16
is an event count, not 16 distinct refused attempts. There are no unmatched
contact field signals in this interval. The source's three-people metric is not
independent evidence of three distinct physical people.

All eight contact field warnings have code `required`, not `invalid`.
The sole beta.100 submission occurred at 2026-12-11T12:46:36.029Z and was received
at 12:47:09.012180Z. It reported Contact Person plus 15 other required fields
missing, including the mobile number, geography, customer assignment and payment
choices. Older builds account for the other seven submissions; five of those
report only Contact Person missing. These are not grounds for asserting that a
supplied valid contact was rejected, or that someone did not type one: telemetry
cannot establish whether entries were lost or why an answer was blank.

## Existing behavior and prior fix

- The customer contract keeps Contact Person required even when ship-to copies
  the customer address. Do not silently use a store name or relax the requirement.
- SP-0328 added guidance and an explicit, editable `Use customer name` action.
  Copying requires the agent's confirmation; drafts may retain an unknown contact.
- Its source commit is `a8b186d59210886e9759b0f0c3ae90e3628c08e9`.
  The recorded beta.100 source revision is
  `f73b93f3d7f379190b078ae6708877e180d3e3fe`; git ancestry confirms it contains
  that fix. The operator log records beta.100 at 2026-12-10T17:19:00.773389Z.
  Beta.93 and beta.99 predate the fix. This is source/log evidence, not a new
  Play Console, installed-binary or physical-screen verification.

## Delivered diagnostic

`scripts/telemetry-review/contact_person_checks.py` reconciles the original
contact warning cohort in a bounded read-only query. It uses existing review
exclusions, separates occurrence from receipt time, and returns anonymous cases,
versions, codes, other missing fields and raw-versus-submission counts.

Pairing requires the same nonempty installation, session, build and receipt batch,
a field event preceding the submit by at most one second, and an unambiguous
one-to-one match. Ambiguous, unidentifiable and standalone signals remain
unpaired, rather than being guessed into an attempt. Reads exceeding 10,000
contact signals fail instead of silently reporting partial totals. No entered
form content is read. The tool does not change the nightly collector, its board
writing, alert thresholds, history, ledger or scheduling.

Repeat the diagnostic from the issue worktree:

```sh
PYTHONPYCACHEPREFIX="$HOME/.hermes/cache/scratch/sp334-pycache" \
python3 scripts/telemetry-review/contact_person_checks.py \
  --review-source "$HOME/.hermes/scripts/sunpride-telemetry" \
  --db-url-file "$HOME/.sunpride-keys/k8s-pg-url" \
  --end 2026-12-11T15:00:00Z

PYTHONPYCACHEPREFIX="$HOME/.hermes/cache/scratch/sp334-pycache" \
SP334_DB_URL_FILE="$HOME/.sunpride-keys/pg-lane-sp334-url" \
python3 -W error -m unittest discover \
  -s scripts/telemetry-review -p test_sp334.py -v
```

The SQL test refuses every database except `sunpride_lane_sp334`. It creates only
connection-local temporary fixture tables, then executes the same diagnostic
query in a read-only transaction. These synthetic fixtures are not production
or phone proof. The credential URL is never printed or passed as an argument.

## Verification

- Diagnostic tests: 11 passed, zero skipped/failures; includes real PostgreSQL
  temporary fixtures and preserved test/development exclusions.
- Live read-only diagnostic: 16 signals, 8 submissions, 8 paired field warnings,
  zero unmatched field warnings; per-version counts as above.
- Existing `CustomerCaptureTest`, executed afresh with `--rerun-tasks`:
  45 passed, zero skipped/failures/errors. The tests include confirmed and
  independently typed contacts, Unicode/punctuation, 150-character values,
  both ship-to modes, draft reopen, immutable outbox serialization and blank
  contact recovery without waiving submission validation.
- No Android, web, API or iOS source changes. No application listener, phone,
  emulator, adb, new account, real customer mutation or publication used.

## Needed from Sunpride

In Customers > Add customer > Delivery Arrangement, check whether Contact Person
still shows a warning after entering a name or tapping Use customer name. If it
does, provide the exact warning and app version. No customer name is needed.

That answer distinguishes a real entry/retention defect from an unfinished
submission and supplies the missing reproduction. Until then, this issue is not
fixed or accepted. The nightly collector's double-counting remains unchanged;
correcting it is separate from proving that an entered contact is refused.
