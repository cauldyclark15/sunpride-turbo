"""SP-0334 diagnostic tests: synthetic rows are not live phone proof."""
import datetime as dt
import importlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from typing import Any

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("contact_person_checks", ROOT / "contact_person_checks.py")
assert spec is not None and spec.loader is not None
checks = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checks)
START = checks.timestamp("2026-12-10T15:00:00Z")
END = checks.timestamp("2026-12-11T15:00:00Z")


def row(kind: str, second: float = 0, **overrides: Any) -> dict[str, Any]:
    value = {
        "type": kind, "ts": (START + dt.timedelta(hours=1, seconds=second)).isoformat(),
        "received_at": "2026-12-10T16:01:00Z", "version": "1.0.0-beta.100",
        "install": "private-install", "session": "private-session",
        "field": checks.FIELD if kind == "form_field_error" else None,
        "code": "required" if kind == "form_field_error" else None,
        "result": "validation_failed" if kind == "form_submit" else None,
        "missing_fields": [checks.FIELD] if kind == "form_submit" else None,
    }
    value.update(overrides)
    return value


def diagnose(rows):
    return checks.diagnose(rows, START, END)


class ContactChecksTests(unittest.TestCase):
    def test_one_warning_and_submit_are_two_signals_one_check(self):
        result = diagnose([row("form_field_error"), row("form_submit", 0.001)])
        self.assertEqual(result["raw_validation_signals"], 2)
        self.assertEqual(result["submissions_missing_contact"], 1)
        self.assertEqual(result["paired_field_signals"], 1)
        self.assertEqual(result["unpaired_field_signals"], 0)
        self.assertEqual(result["by_version"]["1.0.0-beta.100"]["paired_field_signals"], 1)

    def test_repeated_checks_and_mixed_versions_stay_separate(self):
        rows = []
        for second, version in [(0, "1.0.0-beta.99"), (10, "1.0.0-beta.99"), (20, "1.0.0-beta.100")]:
            rows += [row("form_field_error", second, version=version), row("form_submit", second + .001, version=version)]
        result = diagnose(rows)
        self.assertEqual((result["raw_validation_signals"], result["submissions_missing_contact"], result["paired_field_signals"]), (6, 3, 3))
        self.assertEqual(result["by_version"]["1.0.0-beta.99"]["submissions_missing_contact"], 2)

    def test_missing_and_different_identifiers_versions_or_batches_do_not_pair(self):
        for key in ["install", "session", "version", "received_at"]:
            for value in [None, "", "different"]:
                if key == "received_at":
                    # Receipt timestamps themselves must still be valid.
                    value = "2026-12-10T16:02:00Z"
                with self.subTest(key=key, value=value):
                    error = row("form_field_error")
                    error[key] = value
                    result = diagnose([error, row("form_submit", .001)])
                    self.assertEqual(result["paired_field_signals"], 0)
                    self.assertEqual(result["unpaired_field_signals"], 1)

    def test_ambiguous_rapid_checks_are_not_guessed(self):
        for rows in [
            [row("form_field_error"), row("form_submit", .001), row("form_submit", .002)],
            [row("form_field_error"), row("form_field_error", .001), row("form_submit", .002)],
        ]:
            self.assertEqual(diagnose(rows)["paired_field_signals"], 0)

    def test_delayed_or_reverse_order_events_are_not_guessed(self):
        for second in [1.001, -0.001]:
            self.assertEqual(diagnose([row("form_field_error"), row("form_submit", second)])["paired_field_signals"], 0)

    def test_standalone_field_warning_retains_code_without_inventing_submit(self):
        result = diagnose([row("form_field_error", code="invalid")])
        self.assertEqual(result["field_error_codes"], {"invalid": 1})
        self.assertEqual((result["submissions_missing_contact"], result["unpaired_field_signals"]), (0, 1))

    def test_other_fields_and_successes_do_not_count_as_contact_refusals(self):
        result = diagnose([row("form_field_error", field="mobile_no"), row("form_submit", missing_fields=["mobile_no"]),
                           row("form_submit", result="success"), row("form_submit", result="queued_offline")])
        self.assertEqual(result["raw_validation_signals"], 0)
        self.assertEqual(result["cases"], [])

    def test_reports_other_missing_fields_not_rejected_entered_values(self):
        result = diagnose([row("form_submit", missing_fields=[checks.FIELD, "mobile_no", "province_code", "mobile_no"])])
        self.assertEqual(result["cases"][0]["other_missing_fields"], ["mobile_no", "province_code"])
        self.assertIn("not that a supplied name was invalid", result["interpretation"])
        self.assertNotIn("private-", json.dumps(result))
        self.assertNotIn("install", json.dumps(result))
        self.assertNotIn("session", json.dumps(result))

    def test_received_window_is_end_exclusive_and_occurrence_is_separate(self):
        result = diagnose([row("form_submit", received_at=END.isoformat()),
                           row("form_submit", ts="2026-12-09T15:00:00Z", received_at=START.isoformat())])
        self.assertEqual(result["submissions_missing_contact"], 1)
        self.assertFalse(result["cases"][0]["occurred_in_review_day"])

    def test_requires_timezone(self):
        with self.assertRaises(ValueError):
            checks.timestamp("2026-12-11T15:00:00")


@unittest.skipUnless(os.environ.get("SP334_DB_URL_FILE"), "Needs the named lane DB for temporary SQL fixtures")
class ContactSqlTests(unittest.TestCase):
    def test_exact_query_with_real_postgres_and_existing_review_exclusions(self):
        sys.path.insert(0, str(Path.home() / ".hermes/scripts/sunpride-telemetry"))
        common = importlib.import_module("common")
        collect = importlib.import_module("collect")
        env = common.pg_env(os.environ["SP334_DB_URL_FILE"])
        self.assertEqual(env["PGDATABASE"], "sunpride_lane_sp334", "Refusing any other database")
        cfg = common.load_config()
        window = collect.window(cfg, END)
        script = r"""
\set ON_ERROR_STOP 1
begin;
create temporary table profiles(id uuid, email text, role text);
create temporary table telemetry_events(
 id uuid, app text, type text, ts timestamptz, received_at timestamptz,
 app_version text, profile_id uuid, install_id uuid, session_id uuid,
 screen text, props jsonb
);
"""
        script += "insert into profiles values ('00000000-0000-0000-0000-000000000001', 'sample@sp.test', 'sales');\n"
        for index, (kind, version, profile, field) in enumerate([
            ("form_field_error", "1.0.0-beta.100", None, checks.FIELD),
            ("form_submit", "1.0.0-beta.100", None, checks.FIELD),
            ("form_submit", "0.1.0-dev", None, checks.FIELD),
            ("form_submit", "1.0.0-beta.100", "00000000-0000-0000-0000-000000000001", checks.FIELD),
            ("form_submit", "1.0.0-beta.100", None, "mobile_no"),
        ]):
            props = {"form": checks.FORM, "field": field, "code": "required",
                     "result": "validation_failed", "missing_fields": [field]}
            # The excluded profile uses a distinct installation, preserving the
            # production rule that excludes all events from known test installs.
            install = f"10000000-0000-0000-0000-{index + 1 if profile else 1:012d}"
            values = [f"20000000-0000-0000-0000-{index + 1:012d}", "field_android", kind,
                      "2026-12-10T16:00:00Z", "2026-12-10T16:01:00Z", version, profile,
                      install, "30000000-0000-0000-0000-000000000001", "customers/add", json.dumps(props)]
            script += "insert into telemetry_events values (" + ",".join(common.lit(v) for v in values) + ");\n"
        script += "commit;\nbegin transaction read only;\n" + checks.query(collect, common, cfg, window) + "\ncommit;\n"
        process = subprocess.run(["psql", "-X", "-q", "-A", "-t", "-f", "-"], input=script,
                                 capture_output=True, text=True, env=env, timeout=60)
        self.assertEqual(process.returncode, 0, "Temporary-fixture query failed; no driver output exported")
        result = diagnose([json.loads(line) for line in process.stdout.splitlines() if line.strip()])
        self.assertEqual((result["raw_validation_signals"], result["submissions_missing_contact"], result["paired_field_signals"]), (2, 1, 1))


if __name__ == "__main__":
    unittest.main()
