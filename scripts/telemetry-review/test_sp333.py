"""Run in the staged review directory; all board/model boundaries are local fakes."""
import importlib
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import unittest
from unittest.mock import patch
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

collect = importlib.import_module("collect")
decide = importlib.import_module("decide")
findings = importlib.import_module("findings")
textgen = importlib.import_module("textgen")
common = importlib.import_module("common")
load_config, parse_ts, pg_env = common.load_config, common.parse_ts, common.pg_env
from exit_spikes import compatible_issue, compatible_link
from web_login_exits import diagnose

CFG = load_config(ROOT / "config.json")
END = parse_ts("2026-12-10T15:00:00Z")
START = parse_ts("2026-12-09T15:00:00Z")
VERSIONS = ["fd7fc1c568"] * 3 + ["2b3c3abbe5"] * 2


def raw_exits():
    return {
        "active": [{"app": "web", "people": 16}],
        "session_end": [{"app": "web", "screen": "login", "ends": 5, "base_ends": 14,
                         "people": 4, "installs": 4, "versions_all": VERSIONS}],
        "screen_sessions": [{"app": "web", "screen": "login", "sessions": 8,
                             "base_sessions": 45, "people": 7}],
    }


def finding():
    return findings.build(raw_exits(), CFG)[0]


def issue(**overrides):
    result = {"key": "SP-FAKE", "title": "People stop using Website on Login after an error",
              "status": "completed", "area": "Sign-in", "updated_at": "2026-12-05T15:00:00Z",
              "created_at": "2026-12-05T15:00:00Z",
              "external_ref": decide.ref_for("stop_after_error:web:login"),
              "description": "For the dev team:\n- Finding: stop_after_error:web:login"}
    result.update(overrides)
    return result


class Board:
    def __init__(self, row, detail=None):
        self.row = row
        self.detail = detail or row

    def issues(self):
        # The real board has many unrelated issues. A one-row pool depresses
        # IDF below the shortlist threshold and never exercises model matching.
        other = {**self.row, "key": "SP-OTHER", "title": "Inventory count discrepancy",
                 "external_ref": None, "description": "", "area": "Inventory"}
        return [self.row, other]

    def by_key(self, key):
        return self.row if self.row["key"] == key else None

    def by_ref(self, ref):
        return self.row if self.row.get("external_ref") == ref else None

    def show(self, key):
        if key != self.row["key"]:
            raise AssertionError("Unexpected board read")
        return self.detail


class Ledger:
    def __init__(self, linked=False):
        self.linked = linked
        self.db = sqlite3.connect(":memory:")
        self.db.execute("create table findings (sp_linked_night, sp_relation)")
        self.db.execute("create table board_comments (night)")

    def get(self, key):
        return {"sp_key": "SP-FAKE"} if self.linked else None

    def commented_today(self, key, night):
        return False


def plan(row, *, linked=False, detail=None):
    ledger = Ledger(linked)
    fix = {"time": parse_ts("2026-12-05T15:00:00Z"), "source": "commits",
           "shas": ["observed-fix"], "first_build": {}}
    try:
        with patch.object(decide.jev, "triage", return_value={"actionable": 1.0}), \
                patch.object(decide.jev, "same_problem", return_value={"choice": "SP-FAKE", "p": 1.0}), \
                patch.object(decide.jev, "confirm_same", return_value={"noul": 1.0}), \
                patch.object(decide.FixInfo, "fix", return_value=fix), \
                patch.object(decide.FixInfo, "contains", return_value=True):
            return decide.decide([finding()], raw_exits(), CFG, Board(row, detail), ledger,
                                 "2026-12-10", START, END, lambda *_: None)[0]
    finally:
        ledger.db.close()


class ExitSpikeTests(unittest.TestCase):
    def test_counts_ending_cohort_and_observed_versions_not_every_viewer(self):
        f = finding()
        self.assertEqual((f["events"], f["people"]), (5, 4))
        self.assertEqual(f["versions"], {"fd7fc1c568": 3, "2b3c3abbe5": 2})
        self.assertEqual(f["evidence"]["ending_installations"], 4)
        self.assertEqual(f["evidence"]["sessions_viewing"], 8)
        self.assertEqual(f["evidence"]["exit_rate"], 0.625)
        self.assertEqual(f["evidence"]["baseline_exit_rate"], 0.311)
        self.assertFalse(f["noise"])

    def test_does_not_call_an_aggregate_stop_an_error(self):
        title, lead = textgen.title_and_lead(finding(), CFG)
        self.assertNotIn("after an error", title)
        self.assertTrue(lead.startswith("5 records of visits"))
        self.assertIn("were received", lead)
        self.assertIn("earlier days", lead)
        self.assertIn("does not show that an error occurred", lead)
        self.assertEqual(textgen.plain_problems(title, lead), [])

    def test_rejects_wrong_problem_from_title_ref_or_structured_description(self):
        for row in [
            issue(external_ref=None, description=""),
            issue(title="Login visits stop", description=""),
            issue(title="Login visits stop", external_ref=None),
            issue(external_ref=decide.ref_for("exit_spike:web:login")),
        ]:
            with self.subTest(row=row):
                self.assertFalse(compatible_issue(finding(), row))

    def test_preserves_actual_after_error_matching(self):
        f = finding()
        f["kind"] = "stop_after_error"
        self.assertTrue(compatible_issue(f, issue()))
        self.assertTrue(compatible_link(f, issue(), object()))

    def test_rejects_semantic_false_match_even_when_model_would_confirm_it(self):
        result = plan(issue())
        self.assertIsNone(result["link"])
        self.assertEqual(result["action"], "create")

    def test_rejects_existing_wrong_ledger_link(self):
        result = plan(issue(), linked=True)
        self.assertIsNone(result["link"])
        self.assertEqual(result["action"], "create")

    def test_rejects_wrong_external_ref_link_from_prior_regression(self):
        result = plan(issue(external_ref=decide.ref_for("exit_spike:web:login")))
        self.assertIsNone(result["link"])
        self.assertEqual(result["action"], "create")

    def test_checks_full_description_for_semantic_and_persisted_links(self):
        neutral = issue(title="People stop using Website on Login", external_ref=None, description="")
        detail = issue(title=neutral["title"], external_ref=None)
        for linked in [False, True]:
            with self.subTest(linked=linked):
                self.assertIsNone(plan(neutral, linked=linked, detail=detail)["link"])

    def test_unknown_description_cannot_justify_a_specific_regression(self):
        board = Board(issue(title="Login visits stop", external_ref=None, description=""))
        with patch.object(board, "show", side_effect=RuntimeError("unavailable")), \
                patch.dict(CFG["dedupe"], {"min_overlap_score": 0}), \
                patch.object(decide.jev, "same_problem", return_value={"choice": "SP-FAKE", "p": 1.0}), \
                patch.object(decide.jev, "confirm_same", return_value={"noul": 1.0}):
            self.assertFalse(compatible_link(finding(), board.row, board))
            self.assertIsNone(decide.dedupe(finding(), [board.row], board, CFG, "Sign-in", lambda *_: None)["match"])

    def test_real_exit_spike_on_verified_fixed_versions_can_still_recur(self):
        result = plan(issue(title="More people than usual stop on Login",
                            external_ref=decide.ref_for("exit_spike:web:login"),
                            description="- Finding: exit_spike:web:login"), linked=True)
        self.assertEqual(result["link"]["key"], "SP-FAKE")
        self.assertEqual(result["action"], "regression")
        self.assertEqual(result["fix"]["fixed_events"], 5)

    def test_unknown_builds_cannot_be_replaced_with_fix_date_for_exit_spikes(self):
        f = finding()
        fix = {"time": parse_ts("2026-12-05T15:00:00Z"), "shas": ["fix"], "first_build": {}}
        for versions in [{}, {"?": 5}, {"missing-build": 5}]:
            f["versions"] = versions
            with patch.object(decide.FixInfo, "contains", return_value=None):
                self.assertEqual(decide.FixInfo().fixed_events(f, fix, START)[0], 0)

    def test_keeps_known_build_ancestry_and_other_findings_date_fallback(self):
        f = finding()
        f["versions"] = {"known-fixed": 3, "known-old": 2}
        fix = {"time": parse_ts("2026-12-05T15:00:00Z"), "shas": ["fix"], "first_build": {}}
        with patch.object(decide.FixInfo, "contains", side_effect=lambda version, _: version == "known-fixed"):
            self.assertEqual(decide.FixInfo().fixed_events(f, fix, START)[0], 3)
        f["kind"] = "error"
        f["versions"] = {}
        with patch.object(decide.FixInfo, "contains", return_value=None):
            self.assertEqual(decide.FixInfo().fixed_events(f, fix, START)[0], 5)


class DiagnosisTests(unittest.TestCase):
    def row(self, kind, minute, props=None, **overrides):
        result = {"type": kind, "ts": f"2026-12-10T10:{minute:02d}:00Z",
                  "received_at": "2026-12-10T11:00:00Z", "version": "2b3c3abbe5",
                  "screen": "login", "install": "private-install", "session": "private-session",
                  "props": props or {}}
        result.update(overrides)
        return result

    def test_final_visit_not_earlier_failure_and_no_identifiers_exported(self):
        rows = [self.row("screen_view", 0),
                self.row("process", 1, {"process": "sign_in", "status": "failed", "error_code": "invalid_credentials"}),
                self.row("screen_view", 2, screen="today"), self.row("screen_view", 3),
                self.row("session_end", 4, {"last_screen": "login"})]
        result = diagnose(rows, START, END)
        self.assertEqual(result["cases"][0]["sign_in_attempts"], 0)
        self.assertEqual(result["cases"][0]["sign_in_failure_codes"], {})
        self.assertNotIn("private-", str(result))

    def test_expected_credential_refusal_is_distinct_from_errors_and_failed_calls(self):
        rows = [self.row("screen_view", 0),
                self.row("process", 1, {"process": "sign_in", "status": "started"}),
                self.row("process", 2, {"process": "sign_in", "status": "failed", "error_code": "invalid_credentials"}),
                self.row("session_end", 3, {"last_screen": "login"})]
        case = diagnose(rows, START, END)["cases"][0]
        self.assertEqual(case["sign_in_failure_codes"], {"invalid_credentials": 1})
        self.assertEqual((case["error_events"], case["failed_calls"]), (0, 0))

    def test_preserves_real_failures_and_missing_visit_evidence(self):
        rows = [self.row("screen_view", 0), self.row("error", 1),
                self.row("api_call", 2, {"status": 503}), self.row("api_call", 3, {"status": 0}),
                self.row("session_end", 4, {"last_screen": "login"})]
        case = diagnose(rows, START, END)["cases"][0]
        self.assertEqual((case["error_events"], case["failed_calls"]), (1, 2))
        case = diagnose(rows[-1:], START, END)["cases"][0]
        self.assertIsNone(case["sign_in_attempts"])
        self.assertIsNone(case["error_events"])

    def test_receipt_cutoff_and_older_occurrence_are_separate(self):
        old = self.row("session_end", 0, {"last_screen": "login"}, ts="2026-12-08T10:00:00Z")
        cutoff = self.row("session_end", 1, {"last_screen": "login"}, received_at=END.isoformat())
        result = diagnose([old, cutoff], START, END)
        self.assertEqual(result["login_endings"]["events"], 1)
        self.assertFalse(result["cases"][0]["occurred_in_review_day"])

    def test_missing_session_identifiers_do_not_join_unrelated_events(self):
        rows = [self.row("screen_view", 0, install=None, session=None),
                self.row("error", 1, install=None, session=None),
                self.row("session_end", 2, {"last_screen": "login"}, install=None, session=None)]
        result = diagnose(rows, START, END)
        self.assertEqual(result["login_endings"]["sessions"], 0)
        self.assertIsNone(result["cases"][0]["error_events"])


@unittest.skipUnless(os.environ.get("SP333_DB_URL_FILE"), "Needs the named lane DB for temporary SQL fixtures")
class CollectionSqlTests(unittest.TestCase):
    def test_exact_ending_cohort_versions_and_exclusions_in_real_postgres(self):
        url_file = os.environ["SP333_DB_URL_FILE"]
        # Never connect this write-bearing fixture to retained application data.
        db_name = unquote(urlsplit(Path(url_file).read_text().strip()).path.lstrip("/"))
        self.assertEqual(db_name, "sunpride_lane_sp333")
        queries = collect.queries(CFG, collect.window(CFG, END))
        queries = [q for q in queries if "'section', 'session_end'" in q or "'section', 'screen_sessions'" in q]
        self.assertEqual(len(queries), 2)
        fixture = """
create temporary table profiles (id uuid, email text, role text);
create temporary table telemetry_events (id uuid, received_at timestamptz, ts timestamptz,
 app text, app_version text, profile_id uuid, install_id uuid, session_id uuid,
 type text, screen text, props jsonb);
insert into telemetry_events
 select md5('view'||n)::uuid, '2026-12-10T10:00:00Z', '2026-12-10T10:00:00Z',
 'web', '2b3c3abbe5', null, md5('install'||case when n<=5 then least(n,4) else n-1 end)::uuid,
 md5('session'||n)::uuid, 'screen_view', 'login', '{}'::jsonb from generate_series(1,8) n;
insert into telemetry_events
 select md5('end'||n)::uuid, '2026-12-10T10:01:00Z', '2026-12-10T10:01:00Z',
 'web', case when n<=3 then 'fd7fc1c568' else '2b3c3abbe5' end, null,
 md5('install'||least(n,4))::uuid, md5('session'||n)::uuid,
 'session_end', 'login', '{"last_screen":"login"}'::jsonb from generate_series(1,5) n;
insert into telemetry_events
 select md5('baseview'||n)::uuid, '2026-12-08T10:00:00Z', '2026-12-08T10:00:00Z',
 'web', 'fd7fc1c568', null, md5('baseinstall'||n)::uuid, md5('basesession'||n)::uuid,
 'screen_view', 'login', '{}'::jsonb from generate_series(1,45) n;
insert into telemetry_events
 select md5('baseend'||n)::uuid, '2026-12-08T10:01:00Z', '2026-12-08T10:01:00Z',
 'web', 'fd7fc1c568', null, md5('baseinstall'||n)::uuid, md5('basesession'||n)::uuid,
 'session_end', 'login', '{"last_screen":"login"}'::jsonb from generate_series(1,14) n;
insert into profiles values (md5('test')::uuid, 'fixture@sp.test', 'sales');
insert into telemetry_events
 select md5('excluded'||n)::uuid, '2026-12-10T11:00:00Z', '2026-12-10T11:00:00Z',
 'web', case when n=3 then 'local' else 'fd7fc1c568' end,
 case when n=1 then md5('test')::uuid else null end,
 md5('excludedinstall'||least(n,2))::uuid, md5('excludedsession'||n)::uuid,
 'session_end', 'login', '{"last_screen":"login"}'::jsonb from generate_series(1,3) n;
begin transaction read only;
"""
        # The anonymous second row above belongs to the same test installation.
        fixture = fixture.replace("least(n,2)", "case when n<=2 then 1 else n end")
        result = subprocess.run(["psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-f", "-"],
                                input=fixture + "\n".join(queries) + "\ncommit;", text=True,
                                capture_output=True, timeout=60, env=pg_env(url_file))
        self.assertEqual(result.returncode, 0, "Temporary SQL fixture failed")
        import json
        raw = {r["section"]: r["rows"] for r in map(json.loads, result.stdout.splitlines())}
        self.assertEqual(raw["session_end"][0]["ends"], 5)
        self.assertEqual(raw["session_end"][0]["people"], 4)
        self.assertEqual(raw["session_end"][0]["installs"], 4)
        f = findings.build(raw, CFG)[0]
        self.assertEqual(f["versions"], {"fd7fc1c568": 3, "2b3c3abbe5": 2})
        self.assertEqual(f["evidence"]["exit_rate"], 0.625)
        self.assertEqual(f["evidence"]["baseline_exit_rate"], 0.311)


if __name__ == "__main__":
    unittest.main()
