#!/usr/bin/env python3
"""SP-0334: reconcile contact warnings without exporting identities or entered values.

This diagnostic is read-only. It does not alter the nightly collector, suppress
warnings, or infer why a field was blank. Ambiguous event pairs remain unpaired.
"""
import argparse
from collections import Counter
import datetime as dt
import importlib
import json
from pathlib import Path
import sys

MAX_EVENTS = 10_000
FIELD = "contact_person"
FORM = "customer_enrollment"


def timestamp(value):
    parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.utcoffset() is None:
        raise ValueError("A timezone is required")
    return parsed


def diagnose(rows, start, end):
    rows = [r for r in rows if start <= timestamp(r["received_at"]) < end]
    errors = [r for r in rows if r["type"] == "form_field_error" and r.get("field") == FIELD]
    submits = [r for r in rows if r["type"] == "form_submit" and r.get("result") == "validation_failed"
               and FIELD in (r.get("missing_fields") or [])]

    def related(error, submit):
        # The current phone emits both events synchronously in one validation
        # branch. Require the same installation, session, receipt batch and build.
        # Never join anonymous/missing identifiers, different builds or batches.
        return (all(error.get(k) and error.get(k) == submit.get(k)
                    for k in ("install", "session", "version", "received_at"))
                and dt.timedelta(0) <= timestamp(submit["ts"]) - timestamp(error["ts"]) <= dt.timedelta(seconds=1))

    candidates = {i: [j for j, submit in enumerate(submits) if related(error, submit)]
                  for i, error in enumerate(errors)}
    uses = Counter(j for matches in candidates.values() for j in matches)
    # One-to-one evidence only: repeated fast taps must not be guessed together.
    pairs = {matches[0]: i for i, matches in candidates.items()
             if len(matches) == 1 and uses[matches[0]] == 1}
    per_version = {}
    for row in errors + submits:
        per_version.setdefault(row.get("version") or "?", Counter())["raw_signals"] += 1
    for submit in submits:
        per_version[submit.get("version") or "?"]["submissions_missing_contact"] += 1
    for index in pairs:
        per_version[submits[index].get("version") or "?"]["paired_field_signals"] += 1
    cases = []
    for index, submit in enumerate(sorted(submits, key=lambda r: timestamp(r["ts"]))):
        other = sorted(set(submit.get("missing_fields") or []) - {FIELD})
        cases.append({"case": index + 1, "occurred_at": submit["ts"], "received_at": submit["received_at"],
                      "version": submit.get("version"), "other_missing_fields": other, "other_missing_count": len(other),
                      "occurred_in_review_day": start <= timestamp(submit["ts"]) < end})
    return {
        "window_start": start.isoformat(), "window_end": end.isoformat(),
        "raw_validation_signals": len(errors) + len(submits),
        "submissions_missing_contact": len(submits), "paired_field_signals": len(pairs),
        "unpaired_field_signals": len(errors) - len(pairs),
        "by_version": {v: {k: counts[k] for k in ("raw_signals", "submissions_missing_contact", "paired_field_signals")}
                       for v, counts in sorted(per_version.items())},
        "field_error_codes": dict(Counter(r.get("code") or "unknown" for r in errors)),
        "cases": cases,
        "interpretation": "Required means the form reported a missing contact, not that a supplied name was invalid. "
                          "Paired field and submission signals describe the same check. Unpaired signals are not inferred attempts. "
                          "This diagnostic does not prove what someone typed or whether entries were lost.",
    }


def query(collect, common, cfg, window):
    # Identifiers are used only in memory to reconcile paired events, never in
    # the returned report. Read no names, addresses, message text or form values.
    return collect.base_cte(cfg, window) + f"""
select jsonb_build_object('type', type, 'ts', ts, 'received_at', received_at,
  'version', app_version, 'install', install_id, 'session', session_id,
  'field', props->>'field', 'code', props->>'code', 'result', props->>'result',
  'missing_fields', props->'missing_fields')::text
from ev where cur and app = 'field_android' and props->>'form' = {common.lit(FORM)}
  and ((type = 'form_field_error' and props->>'field' = {common.lit(FIELD)}) or
    (type = 'form_submit' and props->>'result' = 'validation_failed' and props->'missing_fields' ? {common.lit(FIELD)}))
order by received_at, ts, id limit {MAX_EVENTS + 1};
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--review-source", required=True, type=Path)
    parser.add_argument("--db-url-file", required=True, type=Path)
    parser.add_argument("--end", required=True)
    parser.add_argument("--output", type=Path, help="Optional anonymous JSON report")
    args = parser.parse_args()
    try:
        end = timestamp(args.end)
        if not args.end.endswith("Z") or end.utcoffset() != dt.timedelta(0):
            raise ValueError("Use an explicit UTC cutoff")
        sys.path.insert(0, str(args.review_source.resolve()))
        common, collect = importlib.import_module("common"), importlib.import_module("collect")
        cfg = common.load_config()
        window = collect.window(cfg, end)
        rows = [json.loads(line) for line in common.psql_lines(str(args.db_url_file), query(collect, common, cfg, window))]
        if len(rows) > MAX_EVENTS:
            raise ValueError("Incomplete read")
        report = json.dumps(diagnose(rows, window["start"], end), indent=2) + "\n"
        if args.output:
            args.output.write_text(report)
        print(report, end="")
        return 0
    except Exception:
        # Do not leak credentials, identifiers or arbitrary driver messages.
        print("Contact diagnosis failed; check the source, connection, cutoff and output path.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
