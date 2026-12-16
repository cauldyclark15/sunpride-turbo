"""Installer boundary regressions use disposable files, never the operator runtime."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("review_install", HERE / "install-sp361.py")
assert SPEC is not None and SPEC.loader is not None
installer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(installer)


class InstallTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir=os.environ["TMPDIR"])
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.source, self.staged, self.reviewed, self.backup = (
            root / name for name in ("runtime", "staged", "reviewed", "backup"))
        self.source.mkdir()
        for name in installer.RUNTIME[2:]:
            (self.source / name).write_text("MARKER = 'original'\n")
        (self.source / "config.json").write_text('{"threshold": 5}\n')
        (self.source / "cron_nightly.py").write_text("# Preserved scheduled entrypoint\n")
        (self.source / "common.py").write_text("# Preserved helper\n")
        (self.source / "tests").mkdir()
        (self.source / "tests" / "retained.py").write_text("# Preserved test\n")
        self.state = root / "ledger.db"
        self.state.write_bytes(b"retained state")
        shutil.copytree(self.source, self.staged)
        for name in installer.RUNTIME:
            (self.staged / name).write_text("MARKER = 'corrected'\n")
        # Optional diagnosis belongs in staging, not the installed runtime.
        (self.staged / "web_login_exits.py").write_text("# Optional diagnosis\n")
        shutil.copytree(self.staged, self.reviewed)
        self.before = installer.inventory(self.source)
        self.guard = patch.object(installer, "assert_idle")
        self.guard.start()
        self.addCleanup(self.guard.stop)
        self.smoke = patch.object(installer, "smoke")
        self.smoke_mock = self.smoke.start()
        self.addCleanup(self.smoke.stop)
        # The real exact-replacement stager is covered separately, including a real staged run.
        self.stage = patch.object(installer.staging, "stage",
                                  side_effect=lambda source, output: shutil.copytree(self.reviewed, output))
        self.stage_mock = self.stage.start()
        self.addCleanup(self.stage.stop)

    def run_install(self):
        return installer.install(self.source, self.staged, self.backup)

    def test_installs_all_seven_and_preserves_config_entrypoint_state_and_tests(self):
        self.assertEqual(self.run_install(), "installed and read back")
        self.assertEqual(installer.inventory(self.source),
                         {**self.before, **{n: (self.staged / n).read_bytes() for n in installer.RUNTIME}})
        self.assertFalse((self.source / "web_login_exits.py").exists())
        self.assertEqual(self.state.read_bytes(), b"retained state")
        self.assertEqual((self.source / "tests" / "retained.py").read_text(), "# Preserved test\n")
        manifest = json.loads((self.backup / "manifest.json").read_text())
        self.assertIsNone(manifest["before"]["exit_cohorts.py"])
        for name in installer.RUNTIME[2:]:
            self.assertEqual((self.backup / name).read_bytes(), self.before[name])
        self.smoke_mock.assert_called_once_with(self.source)

    def test_repeat_is_read_only_and_does_not_create_another_backup(self):
        self.run_install()
        after = installer.inventory(self.source)
        self.backup = self.backup.parent / "unused-backup"
        self.stage_mock.reset_mock()
        self.assertEqual(self.run_install(), "already installed")
        self.assertEqual(installer.inventory(self.source), after)
        self.assertFalse(self.backup.exists())
        self.stage_mock.assert_not_called()

    def test_refuses_partial_payload_invalid_python_or_tampering_before_backup(self):
        name = installer.RUNTIME[0]
        path = self.staged / name
        for value in (None, b"invalid python !!!", b"MARKER = 'unreviewed'\n"):
            with self.subTest(value=value):
                if value is None:
                    path.unlink()
                else:
                    path.write_bytes(value)
                with self.assertRaises((ValueError, SyntaxError)):
                    self.run_install()
                self.assertEqual(installer.inventory(self.source), self.before)
                self.assertFalse(self.backup.exists())

    def test_refuses_configuration_or_unrelated_source_drift(self):
        for name in ("config.json", "common.py"):
            with self.subTest(name=name):
                (self.source / name).write_text("changed\n")
                with self.assertRaisesRegex(ValueError, "differs from staging"):
                    self.run_install()
                self.assertFalse(self.backup.exists())
                (self.source / name).write_bytes(self.before[name])

    def test_running_review_refuses_before_backup_or_runtime_changes(self):
        with patch.object(installer, "assert_idle", side_effect=ValueError("Review busy")):
            with self.assertRaisesRegex(ValueError, "Review busy"):
                self.run_install()
        self.assertEqual(installer.inventory(self.source), self.before)
        self.assertFalse(self.backup.exists())

    def test_rolls_back_partial_install_and_failed_import_with_verified_original_bytes(self):
        real_replace = installer.replace_file
        calls = 0

        def fail_third(path, data, mode):
            nonlocal calls
            calls += 1
            if calls == 3:
                raise OSError("Injected write failure")
            real_replace(path, data, mode)

        for boundary in ("write", "import"):
            with self.subTest(boundary=boundary):
                self.backup = self.backup.parent / ("backup-" + boundary)
                with patch.object(installer, "replace_file", side_effect=fail_third if boundary == "write" else real_replace), \
                        patch.object(installer, "smoke", side_effect=ValueError("Injected import failure") if boundary == "import" else None):
                    with self.assertRaises((OSError, ValueError)):
                        self.run_install()
                self.assertEqual(installer.inventory(self.source), self.before)
                self.assertTrue((self.backup / "manifest.json").exists())

    def test_refuses_existing_or_nested_backup_and_overlapping_source_before_writes(self):
        self.backup.mkdir()
        for source, staged, backup in (
                (self.source, self.staged, self.backup),
                (self.source, self.staged, self.source / "backup"),
                (self.source, self.staged, self.staged / "backup"),
                (self.source, self.source, self.backup.parent / "new")):
            with self.subTest(backup=backup):
                with self.assertRaises(ValueError):
                    installer.install(source, staged, backup)
                self.assertEqual(installer.inventory(self.source), self.before)

    def test_idle_guard_observes_a_real_scratch_review_process(self):
        import subprocess
        import sys
        script = self.source / "nightly.py"
        script.write_text("import time\ntime.sleep(30)\n")
        process = subprocess.Popen([sys.executable, str(script)])
        try:
            self.guard.stop()
            with self.assertRaisesRegex(ValueError, "nightly review is running"):
                installer.assert_idle(self.source)
        finally:
            process.terminate()
            process.wait(timeout=10)
            self.guard.start()


if __name__ == "__main__":
    unittest.main()
