#!/usr/bin/env python3
"""Stage the SP-0333/SP-0361 review corrections without changing the running tool."""
import argparse
from pathlib import Path
import shutil

# Exact, unique replacements fail closed if the operator tool has changed.
EDITS = {
    "collect.py": [
        ("from common import lit, psql_lines, team_emails",
         "from common import lit, psql_lines, team_emails\nfrom exit_cohorts import session_end_query"),
        ('''    q.append(section("session_end", b, """
      select app, coalesce(props->>'last_screen', scr, '?') as screen,
             count(*) filter (where cur) as ends, count(*) filter (where not cur) as base_ends
      from ev where type = 'session_end' group by 1, 2"""))''',
         '    q.append(session_end_query(b, w))'),
    ],
    "findings.py": [(
        """f = mk(f"exit_spike:{r['app']}:{r['screen']}", "exit_spike", r["app"], v["people"], r["ends"], r["base_ends"],
               days, screen=r["screen"], rate=rate, base_rate=base_rate, screens={r["screen"]: r["ends"]},
               evidence={"screen": r["screen"], "sessions_ending_here": r["ends"], "sessions_viewing": v["sessions"],
                         "exit_rate": round(rate, 3), "baseline_exit_rate": round(base_rate, 3) if base_rate else None})""",
        """f = mk(f"exit_spike:{r['app']}:{r['screen']}", "exit_spike", r["app"], r["people"], r["ends"], r["base_ends"],
               days, screen=r["screen"], rate=rate, base_rate=base_rate, screens={r["screen"]: r["ends"]},
               versions=cnt(r["versions_all"]),
               evidence={"screen": r["screen"], "sessions_ending_here": r["ends"], "sessions_viewing": v["sessions"],
                         "ending_installations": r["installs"],
                         "reporting_versions": cnt(r.get("reporting_versions_all")),
                         "occurrence_day_endings": r.get("occurrence_day_ends"),
                         "older_endings_received": r.get("older_ends"),
                         "unknown_time_endings": r.get("unknown_time_ends"),
                         "interpretation": "Receipt-cohort ratio, not an occurrence-day exit rate. Session endings alone do not establish an error or a failed sign-in. Android versions come from observed activity, not the next launch.",
                         "exit_rate": round(rate, 3), "baseline_exit_rate": round(base_rate, 3) if base_rate is not None else None})""",
    )],
    "decide.py": [
        ("from textgen import title_and_lead",
         "from textgen import title_and_lead\nfrom exit_spikes import compatible_issue, compatible_link, needs_observed_fix_version"),
        ('elif c is None and fix["time"] and fix["time"] < window_start:',
         'elif c is None and not needs_observed_fix_version(f) and fix["time"] and fix["time"] < window_start:'),
        ('    for i in pool:\n        shared = ft & toks[i["key"]]',
         '    for i in pool:\n        if not compatible_issue(f, i):\n            continue\n        shared = ft & toks[i["key"]]'),
        ('''            d = board.show(i["key"])
            desc = " ".join((d.get("description") or "").split())[:280]''',
         '''            d = board.show(i["key"])
            if not compatible_issue(f, {**i, **d}):
                continue
            desc = " ".join((d.get("description") or "").split())[:280]'''),
        ('    title, lead = title_and_lead(f, cfg)\n    text = f"{title}. {lead} Technical details:',
         '    if not crit:\n        return {"match": None, "candidates": []}\n    title, lead = title_and_lead(f, cfg)\n    text = f"{title}. {lead} Technical details:'),
        ('res["choice"] != "none" and (res.get("p") or 0) >= th["dedupe_choice"]:',
         'res["choice"] in crit and (res.get("p") or 0) >= th["dedupe_choice"]:'),
        ('            f["link_via"] = "ledger"\n        if link is None:',
         '            f["link_via"] = "ledger"\n        if link and not compatible_link(f, link, board):\n            link = None\n        if link is None:'),
        ('                f["link_via"] = "external_ref"\n        if link is None:',
         '                f["link_via"] = "external_ref"\n        if link and not compatible_link(f, link, board):\n            link = None\n        if link is None:'),
        ('            log(f"show {i[\'key\']} failed: {e}")\n        crit[i["key"]]',
         '            log(f"show {i[\'key\']} failed: {e}")\n            if f["kind"] == "exit_spike":\n                continue\n        crit[i["key"]]'),
    ],
    "textgen.py": [
        ('''        return (f"More people than usual stop on {scr}",
                f"{e.capitalize()} people stopped using {a} on {scr} in the last day, more than in the week before.")''',
         '''        return (f"More visits than usual end on {scr}",
                f"{f['events']} records of visits ending on {scr} in {a} were received in the last day. "
                "Some may describe earlier days. This count alone does not show that an error occurred.")'''),
        ('''    lines.append(f"- Last 24 h: {f['events']} events, {f['people']} people; trend {f.get('trend')} "
                 f"(baseline {f.get('base_per_day')}/day)")''',
         '''    if f["kind"] == "exit_spike":
        lines.append(f"- Last 24 h: {f['events']} ending records received; trend {f.get('trend')} "
                     f"(baseline {f.get('base_per_day')}/receipt-day)")
    else:
        lines.append(f"- Last 24 h: {f['events']} events, {f['people']} people; trend {f.get('trend')} "
                     f"(baseline {f.get('base_per_day')}/day)")'''),
        ('''    s = (f"Still seen in the apps in the last 24 hours: {times_text(f['events'])} for "''',
         '''    if f["kind"] == "exit_spike":
        return title_and_lead(f, cfg)[1]
    s = (f"Still seen in the apps in the last 24 hours: {times_text(f['events'])} for "'''),
    ],
    "act.py": [
        ('''                title, body = description(f, cfg, night, night_start, extra=extra)''',
         '''                if act == "regression" and f["kind"] == "exit_spike":
                    extra = (f"This stopping-point pattern was also reviewed in {L['key']}. "
                             "These records alone do not show that an earlier problem has returned.")
                title, body = description(f, cfg, night, night_start, extra=extra)'''),
        ('''                if act == "regression":
                    title = ("Still happening: " + f["link"]["title"])[:200]''',
         '''                if act == "regression" and f["kind"] != "exit_spike":
                    title = ("Still happening: " + f["link"]["title"])[:200]'''),
    ],
}


def stage(source, output):
    source, output = Path(source).resolve(), Path(output).resolve()
    if output.exists() or output == source or source in output.parents:
        raise ValueError("Use a new staging directory outside the running tool")
    updated = {}
    # Validate every replacement before creating any output.
    for name, edits in EDITS.items():
        text = (source / name).read_text()
        for before, after in edits:
            if text.count(before) != 1:
                raise ValueError(f"Source changed: {name}; review the correction before staging")
            text = text.replace(before, after)
        compile(text, name, "exec")
        updated[name] = text
    output.mkdir(parents=True)
    for path in source.glob("*.py"):
        shutil.copy2(path, output / path.name)
    shutil.copy2(source / "config.json", output / "config.json")
    shutil.copytree(source / "tests", output / "tests", ignore=shutil.ignore_patterns("__pycache__"))
    for name, text in updated.items():
        (output / name).write_text(text)
    here = Path(__file__).resolve().parent
    for name in ("exit_spikes.py", "exit_cohorts.py", "web_login_exits.py"):
        shutil.copy2(here / name, output / name)
    for name in ("test_sp333.py", "test_sp361.py"):
        shutil.copy2(here / name, output / "tests" / name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    stage(args.source, args.output)
    print(f"Correction staged at {args.output}; the running tool is unchanged.")
