"""Unit tests for result accounting and target refusal, not emulator evidence."""
import os
from pathlib import Path
import runpy
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).with_name("wave1-emulator-run.py")

class RunnerTests(unittest.TestCase):
    def load(self, **env):
        with patch.dict(os.environ, {"SP_LANE": "sp377", "SP_EMULATOR_SERIAL": "emulator-5556", **env}):
            return runpy.run_path(str(SOURCE))

    def test_only_one_actual_instrumentation_pass_is_success(self):
        result = self.load()["instrumentation_result"]
        good = "INSTRUMENTATION_STATUS_CODE: 1\nINSTRUMENTATION_STATUS_CODE: 0\nOK (1 test)\n"
        self.assertEqual((True, [1, 0]), result(good, 0))
        for text, code in [(good, 1), ("OK (1 test)\n", 0), (good.replace("CODE: 0", "CODE: -3"), 0),
                           (good.replace("CODE: 0", "CODE: -4"), 0), (good.replace("CODE: 0", "CODE: -2"), 0),
                           (good + "INSTRUMENTATION_STATUS_CODE: 0\n", 0)]:
            self.assertFalse(result(text, code)[0])

    def test_linux_refuses_before_any_device_access(self):
        runner = self.load()
        with patch("sys.platform", "linux"), patch.dict(runner["main"].__globals__, {"adb": lambda *args, **kwargs: self.fail("Device access is prohibited")}):
            with self.assertRaisesRegex(RuntimeError, "Emulators are prohibited"):
                runner["main"]()

    def test_physical_and_other_operators_targets_are_refused(self):
        for serial in ["HD611L161114", "RFCY111ZNTT", "emulator-5554", "", "emulator-5556;cmd"]:
            with self.assertRaises(RuntimeError):
                self.load(SP_EMULATOR_SERIAL=serial)
        with self.assertRaises(RuntimeError):
            self.load(SP_LANE="production")
        self.assertEqual("emulator-5556", self.load()["SERIAL"])
        self.assertEqual("emulator-5580", self.load(SP_LANE="precheck", SP_EMULATOR_SERIAL="emulator-5580")["SERIAL"])

if __name__ == "__main__":
    unittest.main()
