#!/usr/bin/env python3
"""Replay an exit-spike review read-only; never run board/model actions (SP-0361)."""
import argparse
import datetime as dt
import importlib
import json
from pathlib import Path
import sys


def replay(source, url_file, end, app, screen):
    sys.path.insert(0, str(source.resolve()))
    common, collect, findings, textgen = (
        importlib.import_module(name) for name in ("common", "collect", "findings", "textgen")
    )
    cfg = common.load_config(source / "config.json")
    window = collect.window(cfg, end)
    # These sections contain aggregate counts/builds, never event identities or content.
    sections = ("session_end", "screen_sessions", "stop_after_error")
    queries = [q for q in collect.queries(cfg, window)
               if any("'section', '" + s + "'" in q for s in sections)]
    if len(queries) != len(sections):
        raise ValueError("Review source changed")
    raw = {r["section"]: [v for v in r["rows"] if v["app"] == app and v["screen"] == screen]
           for r in map(json.loads, common.psql_lines(str(url_file), "\n".join(queries)))}
    signal = next(f for f in findings.build(raw, cfg) if f["key"] == f"exit_spike:{app}:{screen}")
    return {"window_start": window["start"].isoformat(), "window_end": end.isoformat(),
            "raw": raw, "finding": signal,
            "plain_text": textgen.description(signal, cfg, common.manila_date(end), window["start"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--review-source", required=True, type=Path)
    parser.add_argument("--db-url-file", required=True, type=Path)
    parser.add_argument("--end", required=True)
    parser.add_argument("--app", required=True, choices=("web", "field_android", "van_android"))
    parser.add_argument("--screen", required=True)
    args = parser.parse_args()
    try:
        end = dt.datetime.fromisoformat(args.end.replace("Z", "+00:00"))
        if not args.end.endswith("Z") or end.utcoffset() != dt.timedelta(0):
            raise ValueError("Use a UTC cutoff")
        print(json.dumps(replay(args.review_source, args.db_url_file, end, args.app, args.screen), indent=2))
        return 0
    except Exception:
        # Do not echo connection values, raw SQL failures, config or arbitrary inputs.
        print("Exit review replay failed; check the source, connection, cutoff and finding.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
