# SP-0333: Website Login stopping-point investigation and review correction

## Finding

This alert is not evidence that SP-0279's signed-out-session-check defect has
returned. Its input is `exit_spike:web:login`, not `stop_after_error:web:login`.
The nightly review matched those different findings to the same earlier issue
and retained that issue's “after an error” title.

No password verification, session lifetime, account permission or application
telemetry suppression has been changed.

## Production evidence

The investigation used one read-only transaction per query with the nightly
review's existing test-person, installation and development-build exclusions.
It read only allowlisted event facts; no typed credentials, request bodies,
messages or personal information were exported. No application or account data
was changed.

Review interval: 2026-12-09 23:00 through 2026-12-10 23:00 Asia/Manila, end
exclusive (2026-12-09T15:00:00Z through 2026-12-10T15:00:00Z).

- Five Login session endings, five sessions, four browser installations.
- Eight sessions viewed Login, across seven installations. The alert's seven
  “people” came from viewers, not the ending cohort. Installations do not prove
  how many people used them.
- Four final Login visits have no recorded password attempt, error or failed
  request.
- The fifth has one sign-in attempt with `invalid_credentials`. That outcome
  does not establish that a correct password was refused; the person/account
  cannot be inferred from anonymous events.
- None of these final visits has an `error` event or failed `api_call` event.
  The original collector's `stop_after_error` section also returns no Website
  Login case for this interval.
- Three endings report build `fd7fc1c568`; two report `2b3c3abbe5`. The alert's
  “unknown” version came from missing aggregation, not missing version facts.
- The five endings and eight viewing sessions reproduce the stated 0.625 exit
  rate. Fourteen prior endings and forty-five prior viewing sessions reproduce
  the stated 0.311 baseline rate. That difference alone establishes neither a
  password defect nor a recurrence of the earlier error.

Anonymous case times below are UTC; case ordinals are not person identifiers.

| Case | Ended at            | Build      | Recorded final-visit outcome          |
| ---- | ------------------- | ---------- | ------------------------------------- |
| 1    | Dec 9 20:10:39.603  | fd7fc1c568 | No password attempt or error observed |
| 2    | Dec 9 22:59:49.419  | fd7fc1c568 | No password attempt or error observed |
| 3    | Dec 9 23:01:02.268  | fd7fc1c568 | No password attempt or error observed |
| 4    | Dec 10 08:25:38.797 | 2b3c3abbe5 | No password attempt or error observed |
| 5    | Dec 10 08:26:12.512 | 2b3c3abbe5 | One incorrect-credentials outcome     |

Case 4 and case 5 share an installation. Absence of a recorded error does not
prove why someone left or that every browser event was delivered.

## Code delivered

The nightly tool is external to this repository, under
`~/.hermes/scripts/sunpride-telemetry`. The lane contains a fail-closed staging
utility and the actual correction, rather than changing the running job behind
the release owner's back:

- `scripts/telemetry-review/stage-sp333.py`: validates exact unique source
  replacements, compiles them, and produces a separate executable tool copy.
  Refuses an existing output directory, the source directory, or output beneath
  the source. Validates every replacement before creating output.
- `scripts/telemetry-review/exit_spikes.py`: evidence compatibility checks shared
  by semantic matching and persisted ledger/reference links. Aggregate exit
  counts cannot inherit a specific “after an error” problem, including the
  misleading title on a previously created regression. Missing details cannot
  justify such a link. Other finding kinds keep their matching behavior.
- The staged `collect.py` and `findings.py` aggregate affected ending identities,
  ending installations and actual ending builds, not all screen viewers. The
  existing internal identity metric still mixes profiles and installations;
  it is not a verified headcount. The diagnostic reports installations separately.
- The staged `decide.py` rechecks each link source, excludes incompatible model
  candidates, rejects model choices outside the allowed shortlist, and does not
  substitute an old fix date for missing build evidence on an exit spike.
- The staged `textgen.py` describes ended visits, not people proven to have
  failed sign-in, and explicitly separates endings from errors.
- Genuine exit spikes with verified fixed-build evidence can still recur, and
  real error/process findings remain observable. This is not a blanket Login
  exclusion or a change to authentication.
- `scripts/telemetry-review/web_login_exits.py`: repeatable, bounded read-only
  reconciliation of final Login visits with an explicit UTC cutoff. Returns
  anonymous cases, distinct cohorts, observed outcomes and unknown evidence
  separately; refuses more than 100,000 events.

## Repeatable commands

Use a new output directory on every run. These commands do not install anything
or invoke the nightly tool's board-writing path:

```sh
python3 scripts/telemetry-review/stage-sp333.py \
  --source "$HOME/.hermes/scripts/sunpride-telemetry" \
  --output "$HOME/.hermes/cache/scratch/sp333-review-check"
SP333_DB_URL_FILE="$HOME/.sunpride-keys/pg-lane-sp333-url" \
  python3 -m unittest discover \
  -s "$HOME/.hermes/cache/scratch/sp333-review-check/tests" -v
python3 scripts/telemetry-review/web_login_exits.py \
  --review-source "$HOME/.hermes/scripts/sunpride-telemetry" \
  --db-url-file "$HOME/.sunpride-keys/k8s-pg-url" \
  --end 2026-12-10T15:00:00Z
```

The SQL test refuses every database except `sunpride_lane_sp333`. It creates only
connection-local temporary tables, shadows application tables, and reads its
fixtures in a read-only transaction. Without the explicit lane URL-file argument
it reports that integration case skipped. Fixtures are not production proof.
The diagnostic uses the review tool's existing read-only connection helper; the
URL is never printed or passed as a command argument.

## Verification and handoff

The corrected copy passes the existing review tests and new regressions, including
real PostgreSQL temporary-fixture aggregation. Model decisions and board records
in those tests are deliberately local fakes: no real model or board operation is
claimed. The same assertions against a copy of the unchanged detector expose the
viewer-count, missing-build, false persisted-link and fix-date defects.

A read-only replay of the corrected collector against the exact production review
interval retains the five-exit signal, reports four ending installations with the
two actual builds, finds no Login stop-after-error case, and rejects the earlier
error-specific title as a matching issue.

The existing Website authentication/telemetry suites pass unchanged. There are no
web, API, Android or iOS source edits and no physical-device work.

SP-0333 initially prepared the correction without replacing the running nightly
tool. SP-0361 subsequently installed and read back the combined correction; see
[the runtime delivery record](SP-0361-sign-in-review.md), including `act.py` and
`exit_cohorts.py` as well as the original corrected files. The installer preserves
configuration, scheduling, ledger and historical reports. It validates a fresh
staging copy against unchanged operator source, backs up the replaced files and
rolls back on failure. The stager intentionally refuses already-corrected source;
use the installed-runtime replay for verification, not another forced replacement.
Standalone diagnostics and test files are optional operator tooling, not runtime
dependencies. A normal website image update does not install these external
Python files.

No client answer is required to establish the detector mismatch. The single
incorrect-credentials outcome remains observable and is not presented as proof
that valid credentials failed. No actual correct-credentials failure or live
browser sign-in was reproduced by this investigation.
