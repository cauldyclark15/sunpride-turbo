#!/usr/bin/env python3
"""Read-only reconciliation of website Login exits; never exports identity or typed values."""
import argparse
from collections import Counter
import datetime as dt
import importlib
import json
from pathlib import Path
import sys

MAX_EVENTS = 100_000


def timestamp(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def diagnose(rows, start, end):
    sessions = {}
    for row in rows:
        if row["install"] and row["session"]:
            sessions.setdefault((row["install"], row["session"]), []).append(row)
    ends = [r for r in rows if r["type"] == "session_end"
            and r["props"].get("last_screen", r["screen"]) == "login"
            and start <= timestamp(r["received_at"]) < end]
    views = [r for r in rows if r["type"] == "screen_view" and r["screen"] == "login"
             and start <= timestamp(r["received_at"]) < end]
    cases = []
    for ending in ends:
        history = sorted((r for r in sessions.get((ending["install"], ending["session"]), [])
                          if timestamp(r["ts"]) <= timestamp(ending["ts"])), key=lambda r: timestamp(r["ts"]))
        final_view = next((r for r in reversed(history) if r["type"] == "screen_view"), None)
        observed = final_view is not None and final_view["screen"] == "login"
        visit = [r for r in history if timestamp(r["ts"]) >= timestamp(final_view["ts"])] if observed and final_view is not None else []
        attempts = [r for r in visit if r["type"] == "process" and r["props"].get("process") == "sign_in"]
        cases.append({
            "case": len(cases) + 1, "occurred_at": ending["ts"], "received_at": ending["received_at"],
            "reporting_version": ending["version"],
            "occurred_in_review_day": start <= timestamp(ending["ts"]) < end,
            "final_login_visit_observed": observed,
            "sign_in_attempts": sum(r["props"].get("status") == "started" for r in attempts) if observed else None,
            "sign_in_successes": sum(r["props"].get("status") == "completed" for r in attempts) if observed else None,
            "sign_in_failure_codes": dict(Counter(r["props"].get("error_code", "unknown") for r in attempts
                                                  if r["props"].get("status") == "failed")) if observed else None,
            "error_events": sum(r["type"] == "error" for r in visit) if observed else None,
            "failed_calls": sum(r["type"] == "api_call" and (r["props"].get("status") == 0
                                 or isinstance(r["props"].get("status"), (int, float))
                                 and r["props"]["status"] >= 400) for r in visit) if observed else None,
        })
    def cohort(events):
        return {"events": len(events),
                "sessions": len({(r["install"], r["session"]) for r in events if r["install"] and r["session"]}),
                "installations": len({r["install"] for r in events if r["install"]})}
    return {"window_start": start.isoformat(), "window_end": end.isoformat(),
            "login_endings": cohort(ends), "login_views": cohort(views), "cases": cases,
            "interpretation": "Installations are not people. Session endings alone do not establish an error or a failed sign-in."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--review-source", required=True, type=Path)
    parser.add_argument("--db-url-file", required=True, type=Path)
    parser.add_argument("--end", required=True)
    args = parser.parse_args()
    try:
        end = timestamp(args.end)
        if not args.end.endswith("Z") or end.utcoffset() != dt.timedelta(0):
            raise ValueError("Use a UTC cutoff")
        sys.path.insert(0, str(args.review_source.resolve()))
        common, collect = importlib.import_module("common"), importlib.import_module("collect")
        window = collect.window(common.load_config(), end)
        sql = collect.base_cte(common.load_config(), window) + f"""
select jsonb_build_object('type', type, 'ts', ts, 'received_at', received_at,
  'version', app_version, 'screen', scr, 'install', install_id, 'session', session_id,
  'props', jsonb_strip_nulls(jsonb_build_object(
    'last_screen', props->'last_screen', 'status', props->'status',
    'process', props->'process', 'error_code', props->'error_code'
  )))::text from ev where app = 'web' order by ts, received_at, id limit {MAX_EVENTS + 1};
"""
        rows = [json.loads(line) for line in common.psql_lines(str(args.db_url_file), sql)]
        if len(rows) > MAX_EVENTS:
            raise ValueError("Incomplete read")
        print(json.dumps(diagnose(rows, window["start"], end), indent=2))
        return 0
    except Exception:
        # Never print a connection value, arbitrary input or raw driver error.
        print("Login diagnosis failed; check the review source, connection and UTC cutoff.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
