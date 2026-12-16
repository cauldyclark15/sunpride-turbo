# SP-0361: Field Sign in alert reconciliation and review correction

## Finding

This is an observed rise in received stopping-point records, not evidence of eight
failed sign-ins or a recurrence of a password defect. SP-0293 added a diagnostic
and documented the same distinction; it did not change Field authentication.
At investigation time, the running nightly reviewer still had the original
counting, missing-version and fix-date-fallback logic. A normal website update
did not install the external review correction prepared in SP-0333. The SP-0361
runtime correction has now been installed and read back, as recorded below.

No password verification, session lifetime, device permission or Field application
behavior has been changed for SP-0361. Nothing is hidden from telemetry.

## Production evidence

Review cutoff: 2026-12-16T15:00:00Z, end exclusive. The preceding day starts at
2026-12-15T15:00:00Z (23:00 Asia/Manila). Both the original and corrected collectors
were replayed read-only against that exact interval with the operator's existing
team/test-identity, installation and development-build exclusions. Only aggregate
facts and anonymous final-visit outcomes were returned; no credentials, personal
information, event identifiers, typed content or request bodies were exported.

- Eight ending records, eight sessions, four installations were received.
- Two endings describe older activity: December 11 and December 13, not the review
  day. Android closes an unfinished session on a later launch.
- Six endings occurred during the review day, across two installations.
- All eight final Sign in visits have screen evidence. None has a recorded sign-in
  attempt, sign-in failure, error/crash event or failed call on that final visit.
- Four endings follow earlier signed-in screens. Existing evidence cannot say
  whether someone deliberately signed out, a session expired, or another cause
  returned them to Sign in.
- The alert's eleven “people” came from screen viewers: eighteen viewing sessions
  across eleven installations. Those are not eleven affected people. The review's
  internal identity metric also mixes profiles and anonymous installations, so
  even the corrected ending-cohort metric is not a verified human headcount.
- Original aggregation reproduces all stated figures: eight receipts, thirteen
  baseline receipts, eighteen viewing sessions, 228 baseline viewing sessions,
  ratios 0.444 and 0.057, baseline 1.86 receipts/day.
- Those ratios compare receipt cohorts, not aligned occurrence-day cohorts or a
  probability that sign-in failed. The correction retains them with that explicit
  interpretation instead of silently changing thresholds or discarding the spike.
- The occurrence-time diagnostic observes ten baseline endings within its eight
  receipt-day horizon, versus thirteen baseline receipts in the reviewer. These
  are different cohorts, not contradictory totals or complete historical coverage.
- The reviewer's `stop_after_error` section returns no Field Sign in case.

### Anonymous case reconciliation

Times are UTC. Ordinals are local report numbers, not identities. Every listed
final visit has zero recorded attempts, failures, errors and failed calls.

| Case | Ended at            | Received at         | Observed screen version | Reporting version | In review day |
| ---- | ------------------- | ------------------- | ----------------------- | ----------------- | ------------- |
| 1    | Dec 11 05:39:11.192 | Dec 15 23:47:48.063 | beta.99                 | beta.104          | No            |
| 2    | Dec 13 10:49:42.134 | Dec 16 12:34:42.434 | beta.100                | beta.104          | No            |
| 3    | Dec 15 19:36:57.274 | Dec 15 19:58:59.859 | beta.108                | beta.108          | Yes           |
| 4    | Dec 15 20:00:13.972 | Dec 15 21:58:36.031 | beta.108                | beta.108          | Yes           |
| 5    | Dec 15 21:58:36.547 | Dec 16 01:46:41.096 | beta.108                | beta.108          | Yes           |
| 6    | Dec 16 06:33:22.728 | Dec 16 06:33:43.841 | beta.104                | beta.104          | Yes           |
| 7    | Dec 16 06:35:10.519 | Dec 16 06:35:29.524 | beta.104                | beta.104          | Yes           |
| 8    | Dec 16 06:35:30.104 | Dec 16 10:11:22.192 | beta.104                | beta.104          | Yes           |

One installation records a later successful sign-in. That does not establish the
account or person involved, or explain every other ending. Absence of a recorded
attempt/error is not proof that every action was delivered or that sign-in always
works.

## Code delivered

The existing fail-closed `scripts/telemetry-review/stage-sp333.py` now stages the
SP-0333 and SP-0361 corrections together, without editing the running reviewer:

- Aggregate ending-cohort identities and installations rather than all viewers.
- Resolve Android versions from the latest observed screen in the same app,
  installation and session at or before the ending. Keep unknown versions unknown.
  Deferred `app_exit`, process-death form and `session_end` events cannot borrow
  the next launch's build. Web version behavior is preserved.
- Add receipt-day versus older occurrence counts and separate reporting versions.
- Describe records received and visits ended, not affected people or password
  failures, including follow-up comments and the technical summary.
- Preserve real exit spikes, failure findings, exclusions and thresholds.
- Keep SP-0333's unknown-build date-fallback and incompatible-issue-link guards.
- In the actual writing path, an aggregate pattern recurrence refers to an earlier
  review without claiming an earlier application fix has failed. Specific failure
  recurrences retain their existing fix/version wording.
- Extend the bounded, read-only Field diagnostic with final-visit error/crash and
  failed-call counts. Missing final-visit evidence stays unknown.
- Provide `replay_exit_spike.py` for reproducible, read-only aggregation and wording
  checks. It imports no board/model action path and fails without printing inputs
  or raw connection errors.

## Repeatable proof

Supply URLs only through their existing private files/environment. Do not print
their contents. Verify the installed runtime directly from this worktree:

```sh
PYTHONDONTWRITEBYTECODE=1 python3 scripts/telemetry-review/replay_exit_spike.py \
  --review-source "$HOME/.hermes/scripts/sunpride-telemetry" \
  --db-url-file "$HOME/.sunpride-keys/k8s-pg-url" \
  --end 2026-12-16T15:00:00Z --app field_android --screen sign-in
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover \
  -s scripts/telemetry-review -p test_staging.py -v
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover \
  -s scripts/telemetry-review -p test_install.py -v
```

The original control and corrected installed replay are saved separately in
`~/cnc/_plans/sunpride-lanes/sp-361-proof/`. For final attempt/error
reconciliation, use `scripts/telemetry-sign-in-exits.js --end` with the same cutoff
and existing private team-exclusion file.

For a not-yet-corrected operator installation only, first stage and run its tests
in a new scratch directory. Then install between scheduled runs, with no reviewer
process active:

```sh
python3 scripts/telemetry-review/stage-sp333.py \
  --source "$HOME/.hermes/scripts/sunpride-telemetry" \
  --output "$HOME/.hermes/cache/scratch/sp361-review-new"
SP_LANE=sp361 SP361_DB_URL_FILE="$HOME/.sunpride-keys/pg-lane-sp361-url" \
  python3 -m unittest discover \
  -s "$HOME/.hermes/cache/scratch/sp361-review-new/tests" -v
python3 scripts/telemetry-review/install-sp361.py \
  --source "$HOME/.hermes/scripts/sunpride-telemetry" \
  --staged "$HOME/.hermes/cache/scratch/sp361-review-new" \
  --backup "$HOME/.hermes/cache/scratch/sp361-runtime-backup-new"
```

The stager intentionally refuses already-corrected or changed source. The
installer revalidates the staged files against current source before writing,
serializes installers, refuses a running review, preserves originals in a new
backup and reads back all seven installed files. Failed writes/imports restore
the originals. Repeating installation with the same verified payload and a new,
unused backup path is read-only and reports “already installed.” No configuration,
entrypoint, schedule, ledger or historical report is replaced.

Executed results:

- Staged review suite: 31 passed, zero failed, one skipped of 32. The skipped older
  SP-0333 SQL fixture requires its own named database, which this work did not
  access. SP-0361's actual PostgreSQL fixture ran on `sunpride_lane_sp361`, using
  connection-local temporary tables only, and covers counting, version attribution,
  missing/cross-session/cross-installation/future evidence and test/dev exclusions.
- Staging safety: three passed (existing/source/nested output refusal, changed
  source refusal, ambiguous replacement refusal), with no running-tool writes.
- Field diagnostic: ten passed, zero failed/skipped, including real lane-local
  temporary PostgreSQL fixtures and preserved actual error/transport outcomes.
- Same five SP-0361 assertions against the unchanged reviewer: four assertion
  failures and one missing-cohort-field error. Against the corrected copy: all
  five pass. This is a source/control comparison, not phone evidence.
- Read-only production replays reproduce the original alert and the corrected
  counts/builds above. The corrected spike remains visible (`noise: null`, not
  informational-only).
- Touched JavaScript/Markdown formatting, retired-stack audit and `git diff --check`
  pass.

An additional whole-repository secret audit did not pass: it flagged an existing
JWT test fixture, Next configuration env inlining, a private-env read in the web
telemetry client, and missing web/PWA bundle outputs. The three flagged tracked
files are unchanged from this worktree's starting HEAD (`git diff --exit-code`
passes for them). No unrelated application edits or full application builds were
made to clear that extra audit; it is not reported as a passing release gate.

No web, API or Android application sources were edited, so their application
build gates were not run. No phone, adb, iOS, main checkout modification, push,
merge, production data write or new service was involved.

## Installed runtime delivery and remaining limits

The first landing review correctly rejected the prepared-only handoff. On
December 16, the combined correction was installed into
`/home/jc/.hermes/scripts/sunpride-telemetry` with `install-sp361.py`, then verified
from that exact runtime path rather than the staging copy.

- All seven runtime files match the tested payload byte for byte: `collect.py`,
  `findings.py`, `decide.py`, `textgen.py`, `act.py`, `exit_spikes.py` and
  `exit_cohorts.py`.
- Original replaced files and their before/after SHA-256 manifest are preserved in
  `/home/jc/cnc/_plans/sunpride-lanes/sp-361-proof/original-runtime-backup/`.
- A fresh subprocess imported the actual scheduled pipeline through
  `nightly.py --help`, exiting before collection or board access.
- The regression suite was also run with all seven modules preloaded from the
  installed runtime; imported paths were asserted before and after discovery.
  Result: 31 passed, zero failures/errors, one skipped of 32. The skipped older
  SP-0333 SQL fixture requires another lane's named database and was not accessed.
- Read-only production replay from the installed collector reproduced eight
  received endings across four installations, six review-day/two older endings,
  the original observed builds and the unchanged 0.444/0.057 receipt-cohort ratios.
  It retained the spike and reported no Sign in stop-after-error case. The actual
  installed title is “More visits than usual end on Sign in.”
- Preservation hashes match for 15 untouched runtime files, 14 state files,
  12 historical reports and the one scheduled reviewer entry. Configuration,
  thresholds, scheduled entrypoint and existing ledger/history were not replaced.
- Eight installer regressions passed, including partial-write/import rollback,
  payload tampering, active-review refusal, source/config drift, backup/path
  protection and a read-only repeat. Those boundary tests use disposable files;
  the successful operator installation and read-back above are separate evidence.

Artifacts are under
`/home/jc/cnc/_plans/sunpride-lanes/sp-361-proof/`:
`original-runtime-replay.json`, `installed-runtime-replay.json`,
`preserved-before.json`, `installed-runtime-tests.log` and `verified-delivery.json`.
The original and installed replays query production read-only; the SQL regression
fixtures use only the SP-0361 lane's temporary tables. Board/model boundaries in
regressions remain local fakes.

No board-writing nightly run was invoked, and no schedule was started, restarted
or changed. The next naturally scheduled nightly run has not yet happened; its
future board output is not claimed as verified. Website-image publication is not
needed to activate these already-installed operator files. The installer/staging
source and runbooks still follow the normal lane source-landing process.

No correct-credentials failure or physical-phone workflow was reproduced, so this
must not be announced as a phone sign-in fix or a reason to reinstall the app.
