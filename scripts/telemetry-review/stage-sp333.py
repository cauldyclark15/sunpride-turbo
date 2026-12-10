#!/usr/bin/env python3
"""Stage the external review correction without changing the running tool (SP-0333)."""
import argparse
from pathlib import Path
import shutil

# Exact, unique replacements fail closed if the operator tool has changed.
EDITS = {
    "collect.py": [(
        """             count(*) filter (where cur) as ends, count(*) filter (where not cur) as base_ends
      from ev where type = 'session_end' group by 1, 2""",
        """             count(*) filter (where cur) as ends, count(*) filter (where not cur) as base_ends,
             count(distinct who) filter (where cur) as people,
             count(distinct install_id) filter (where cur) as installs,
             array_agg(coalesce(app_version,'?')) filter (where cur) as versions_all
      from ev where type = 'session_end' group by 1, 2""",
    )],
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
                         "interpretation": "Session endings alone do not establish an error or a failed sign-in.",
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
    "textgen.py": [(
        '''                f"{e.capitalize()} people stopped using {a} on {scr} in the last day, more than in the week before.")''',
        '''                f"{f['events']} visits to {scr} in {a} ended in the last day, more than in the week before. "
                "This count alone does not show that an error occurred.")''',
    )],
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
    shutil.copy2(here / "exit_spikes.py", output / "exit_spikes.py")
    shutil.copy2(here / "web_login_exits.py", output / "web_login_exits.py")
    shutil.copy2(here / "test_sp333.py", output / "tests" / "test_sp333.py")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    stage(args.source, args.output)
    print(f"Correction staged at {args.output}; the running tool is unchanged.")
