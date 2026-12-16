"""Safety checks for the external-tool staging boundary (no live writes)."""
import importlib.util
import os
from pathlib import Path
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("review_staging", HERE / "stage-sp333.py")
assert spec is not None and spec.loader is not None
staging = importlib.util.module_from_spec(spec)
spec.loader.exec_module(staging)


class StagingTests(unittest.TestCase):
    def test_refuses_existing_output_and_running_source(self):
        with tempfile.TemporaryDirectory(dir=os.environ["TMPDIR"]) as temp:
            source = Path(temp) / "source"
            source.mkdir()
            output = Path(temp) / "existing"
            output.mkdir()
            for target in (source, source / "nested", output):
                with self.subTest(target=target.name), self.assertRaises(ValueError):
                    staging.stage(source, target)
            self.assertFalse((source / "nested").exists())

    def test_changed_source_refuses_before_creating_output(self):
        with tempfile.TemporaryDirectory(dir=os.environ["TMPDIR"]) as temp:
            source = Path(temp) / "source"
            source.mkdir()
            changed = "# Operator changed this source\n"
            (source / "collect.py").write_text(changed)
            output = Path(temp) / "output"
            with self.assertRaisesRegex(ValueError, "Source changed: collect.py"):
                staging.stage(source, output)
            self.assertFalse(output.exists())
            self.assertEqual((source / "collect.py").read_text(), changed)

    def test_duplicate_replacement_refuses_before_creating_output(self):
        with tempfile.TemporaryDirectory(dir=os.environ["TMPDIR"]) as temp:
            source = Path(temp) / "source"
            source.mkdir()
            duplicate = (staging.EDITS["collect.py"][0][0] + "\n") * 2
            (source / "collect.py").write_text(duplicate)
            output = Path(temp) / "output"
            with self.assertRaisesRegex(ValueError, "Source changed: collect.py"):
                staging.stage(source, output)
            self.assertFalse(output.exists())
            self.assertEqual((source / "collect.py").read_text(), duplicate)


if __name__ == "__main__":
    unittest.main()
