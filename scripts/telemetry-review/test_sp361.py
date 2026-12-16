"""SP-0361 regressions; run in a staged tool, never against the live board."""
import copy
import importlib
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from urllib.parse import unquote, urlsplit
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
act, collect, decide, findings, textgen, common = (
    importlib.import_module(name) for name in ("act", "collect", "decide", "findings", "textgen", "common")
)
CFG = common.load_config()
END = common.parse_ts("2026-12-16T15:00:00Z")
START = common.parse_ts("2026-12-15T15:00:00Z")


def raw_exits():
    return {
        "active": [{"app": "field_android", "people": 20}],
        "session_end": [{"app": "field_android", "screen": "sign-in", "ends": 8,
                         "base_ends": 13, "people": 4, "installs": 4,
                         "versions_all": ["1.0.0-beta.99", "1.0.0-beta.100"]
                         + ["1.0.0-beta.108"] * 3 + ["1.0.0-beta.104"] * 3,
                         "reporting_versions_all": ["1.0.0-beta.104"] * 5 + ["1.0.0-beta.108"] * 3,
                         "occurrence_day_ends": 6, "older_ends": 2, "unknown_time_ends": 0}],
        "screen_sessions": [{"app": "field_android", "screen": "sign-in", "sessions": 18,
                             "base_sessions": 228, "people": 11}],
    }


def finding():
    return findings.build(raw_exits(), CFG)[0]


class ReviewTests(unittest.TestCase):
    def test_preserves_spike_but_separates_receipt_day_older_activity_and_viewers(self):
        f = finding()
        self.assertEqual((f["events"], f["people"], f["base_per_day"]), (8, 4, 1.86))
        self.assertEqual(f["versions"]["1.0.0-beta.99"], 1)
        ev = f["evidence"]
        self.assertEqual((ev["occurrence_day_endings"], ev["older_endings_received"]), (6, 2))
        self.assertEqual((ev["ending_installations"], ev["sessions_viewing"]), (4, 18))
        self.assertEqual((ev["exit_rate"], ev["baseline_exit_rate"]), (0.444, 0.057))
        self.assertIn("Receipt-cohort ratio", ev["interpretation"])
        self.assertIsNone(f["noise"])
        self.assertFalse(f["info_only"])

    def test_plain_text_never_calls_received_endings_people_or_password_failures(self):
        f = finding()
        title, body = textgen.description(f, CFG, "2026-12-16", START)
        self.assertEqual(title, "More visits than usual end on Sign in")
        self.assertIn("8 records of visits ending", body)
        self.assertIn("were received", body)
        self.assertIn("Some may describe earlier days", body)
        self.assertIn("8 ending records received", body)
        self.assertNotIn("11 people", body)
        self.assertNotIn("4 people", body)
        self.assertNotIn("8 people", body)
        self.assertIn("does not show that an error occurred", textgen.comment(f, CFG))
        self.assertEqual(textgen.plain_problems(title, body), [])

    def test_real_apply_path_does_not_inherit_a_diagnostic_only_fix_claim(self):
        f = finding()
        f.update(action="regression", actionable=True, score=7, priority="high", area="Field Android",
                 link={"key": "SP-PRIOR-FIXTURE", "title": "More people than usual stop on Sign in", "status": "completed"},
                 fix={"time": "2026-12-07T15:00:00Z"})
        board, kanban, ledger = Mock(), Mock(), Mock()
        board.create.return_value = {"key": "SP-NEW-FIXTURE"}
        kanban.create.return_value = {"id": "local-task"}
        ledger.get.return_value = None
        result = act.apply([f], CFG, board, kanban, ledger, "2026-12-16", START, END, lambda *_: None)
        self.assertEqual(result["errors"], [])
        board.create.assert_called_once()
        title, _, _, body, _ = board.create.call_args.args
        self.assertEqual(title, "More visits than usual end on Sign in")
        self.assertIn("stopping-point pattern was also reviewed", body)
        self.assertNotIn("versions that include that fix", body)
        self.assertNotIn("Still happening", title)
        self.assertIn("do not show that an earlier problem has returned", body)

        # Actual failure recurrences retain their fix/version wording.
        failure = copy.deepcopy(f)
        failure.update(kind="process_failed", process="sign_in", step="password")
        board.reset_mock()
        act.apply([failure], CFG, board, kanban, ledger, "2026-12-16", START, END, lambda *_: None)
        self.assertIn("Still happening", board.create.call_args.args[0])
        self.assertIn("versions that include that fix", board.create.call_args.args[3])

    def test_unknown_or_next_launch_versions_cannot_certify_fixed_activity(self):
        f = finding()
        f["versions"] = {"?": 8}
        fix = {"time": common.parse_ts("2026-12-07T15:00:00Z"), "shas": ["fixture"], "first_build": {"field": 104}}
        with patch.object(decide.FixInfo, "contains", return_value=None):
            self.assertEqual(decide.FixInfo().fixed_events(f, fix, START)[0], 0)
        # Reporting versions are deliberately ignored for build attribution.
        f["evidence"]["reporting_versions"] = {"1.0.0-beta.108": 8}
        self.assertEqual(decide.FixInfo().fixed_events(f, fix, START)[0], 0)
        f["versions"] = {"1.0.0-beta.99": 5, "1.0.0-beta.108": 3}
        self.assertEqual(decide.FixInfo().fixed_events(f, fix, START)[0], 3)


@unittest.skipUnless(os.environ.get("SP361_DB_URL_FILE"), "Needs SP-0361 lane DB for temporary SQL fixtures")
class SqlTests(unittest.TestCase):
    def test_real_sql_resolves_original_android_versions_without_cross_session_or_install_borrowing(self):
        url_file = os.environ["SP361_DB_URL_FILE"]
        self.assertEqual(unquote(urlsplit(Path(url_file).read_text().strip()).path.lstrip("/")), "sunpride_lane_sp361")
        queries = [q for q in collect.queries(CFG, collect.window(CFG, END))
                   if "'section', 'session_end'" in q or "'section', 'screen_sessions'" in q]
        self.assertEqual(len(queries), 2)
        fixture = """
create temporary table profiles (id uuid, email text, role text);
create temporary table telemetry_events (id uuid, received_at timestamptz, ts timestamptz,
 app text, app_version text, profile_id uuid, install_id uuid, session_id uuid,
 type text, screen text, props jsonb);
create temporary table cases as select n,
  case when n<=2 then n when n<=5 then 3 when n<=8 then 4
       when n<=17 then n-4 else 3 end as installation,
  case when n=1 then '2026-12-11T05:00:00Z'::timestamptz
       when n=2 then '2026-12-13T10:00:00Z'::timestamptz
       else '2026-12-16T06:00:00Z'::timestamptz + n * interval '1 minute' end as occurred,
  case when n=1 then '1.0.0-beta.99' when n=2 then '1.0.0-beta.100'
       when n<=5 then '1.0.0-beta.108' else '1.0.0-beta.104' end as version
from generate_series(1,20) n;
insert into telemetry_events select md5('view'||n)::uuid, occurred, occurred, 'field_android', version,
 null, md5('install'||installation)::uuid, md5('session'||n)::uuid, 'screen_view', 'sign-in', '{}'::jsonb from cases;
insert into telemetry_events select md5('end'||n)::uuid, '2026-12-16T12:00:00Z', occurred + interval '1 second',
 'field_android', case when n between 3 and 5 then '1.0.0-beta.108' else '1.0.0-beta.104' end,
 null, md5('install'||installation)::uuid, md5('session'||n)::uuid, 'session_end', 'sign-in',
 '{"last_screen":"sign-in"}'::jsonb from cases where n<=8;
insert into telemetry_events select md5('baseview'||n)::uuid, '2026-12-10T10:00:00Z', '2026-12-10T10:00:00Z',
 'field_android', '1.0.0-beta.99', null, md5('baseinstall'||n)::uuid, md5('basesession'||n)::uuid,
 'screen_view', 'sign-in', '{}'::jsonb from generate_series(1,226) n;
insert into telemetry_events select md5('baseend'||n)::uuid, '2026-12-10T10:01:00Z', '2026-12-10T10:01:00Z',
 'field_android', '1.0.0-beta.99', null, md5('baseinstall'||n)::uuid, md5('basesession'||n)::uuid,
 'session_end', 'sign-in', '{"last_screen":"sign-in"}'::jsonb from generate_series(1,13) n;
-- Deferred OS-exit and process-death form events also use the next launch's version.
insert into telemetry_events select md5('deferred'||c.n||k)::uuid, '2026-12-16T12:00:00Z',
 occurred + interval '1 second', 'field_android', '1.0.0-beta.108', null,
 md5('install'||installation)::uuid, md5('session'||c.n)::uuid, k, 'sign-in', '{}'::jsonb
 from cases c cross join (values ('app_exit'), ('form_abandon')) kinds(k) where c.n<=2;
-- No matching earlier activity: other sessions, other installations and future activity must not supply a version.
insert into telemetry_events select md5('unknown-end')::uuid, '2026-12-16T12:00:00Z', '2026-12-16T08:00:00Z',
 'field_android', '1.0.0-beta.108', null, md5('unknown-install')::uuid, md5('unknown-session')::uuid,
 'session_end', 'unobserved', '{}'::jsonb;
insert into telemetry_events select md5('unrelated'||n)::uuid, '2026-12-16T12:00:00Z',
 case when n=3 then '2026-12-16T09:00:00Z' else '2026-12-16T07:00:00Z' end::timestamptz,
 'field_android', '1.0.0-beta.108', null,
 md5(case when n=1 then 'other-install' else 'unknown-install' end)::uuid,
 md5(case when n=2 then 'other-session' else 'unknown-session' end)::uuid,
 'screen_view', 'unobserved', '{}'::jsonb from generate_series(1,3) n;
-- Test-identity and development records remain excluded.
insert into profiles values (md5('tester')::uuid, 'fixture@sp.test', 'sales');
insert into telemetry_events select md5('excluded'||n)::uuid, '2026-12-16T12:00:00Z', '2026-12-16T08:00:00Z',
 'field_android', case when n=3 then '1.0.0-dev' else '1.0.0-beta.108' end,
 case when n=1 then md5('tester')::uuid else null end,
 md5('excluded'||case when n<=2 then 1 else n end)::uuid, md5('excluded-session'||n)::uuid,
 'session_end', 'sign-in', '{}'::jsonb from generate_series(1,3) n;
begin transaction read only;
"""
        # Both identified/anonymous test rows share the same test installation.
        result = subprocess.run(["psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-f", "-"],
                                input=fixture + "\n".join(queries) + "\ncommit;", text=True,
                                capture_output=True, timeout=60, env=common.pg_env(url_file))
        self.assertEqual(result.returncode, 0, "Temporary SQL fixture failed")
        raw = {r["section"]: r["rows"] for r in map(json.loads, result.stdout.splitlines())}
        row = next(r for r in raw["session_end"] if r["screen"] == "sign-in")
        self.assertEqual((row["ends"], row["base_ends"], row["people"], row["installs"]), (8, 13, 4, 4))
        self.assertEqual((row["occurrence_day_ends"], row["older_ends"], row["unknown_time_ends"]), (6, 2, 0))
        self.assertEqual(findings.cnt(row["versions_all"]), finding()["versions"])
        unknown = next(r for r in raw["session_end"] if r["screen"] == "unobserved")
        self.assertEqual(unknown["versions_all"], ["?"])
        self.assertEqual(unknown["reporting_versions_all"], ["1.0.0-beta.108"])
        view = next(r for r in raw["screen_sessions"] if r["screen"] == "sign-in")
        self.assertEqual((view["sessions"], view["people"], view["base_sessions"]), (18, 11, 228))
        f = next(f for f in findings.build(raw, CFG) if f["key"] == "exit_spike:field_android:sign-in")
        self.assertEqual(f["evidence"], finding()["evidence"])


if __name__ == "__main__":
    unittest.main()
