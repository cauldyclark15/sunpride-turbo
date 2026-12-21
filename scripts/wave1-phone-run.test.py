import contextlib
import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

RUNNER = runpy.run_path(str(Path(__file__).with_name("wave1-phone-run.py")))


class PhoneRunnerTests(unittest.TestCase):
    def test_multi_date_clock_plan_requires_past_capture_dates_spanning_ten_days(self):
        start = 1_800_000_000_000
        config = {"captureStartMs": start, "captureDayOffsets": [0, 5, 10]}
        plan = RUNNER["capture_clock_plan"](config, start + 11 * 86_400_000)
        self.assertEqual([start, start + 5 * 86_400_000, start + 10 * 86_400_000], list(plan.values()))
        self.assertEqual(["captureFirstDay", "captureMiddleDay", "captureLastDay"], list(plan))
        self.assertEqual({}, RUNNER["capture_clock_plan"]({}, start))
        for bad in ({"captureStartMs": True}, {**config, "captureDayOffsets": [0, 1, 2]}, {**config, "captureStartMs": -1}):
            with self.assertRaises(RuntimeError):
                RUNNER["capture_clock_plan"](bad, start + 11 * 86_400_000)
        with self.assertRaisesRegex(RuntimeError, "before the current office time"):
            RUNNER["capture_clock_plan"](config, start + 10 * 86_400_000)

    def test_clock_jump_is_read_back_and_original_time_mode_is_restored(self):
        state = {"ms": 1_800_000_000_000, "automatic": "1"}
        def adb(*args):
            if args[:4] == ("shell", "settings", "get", "global"):
                return state["automatic"].encode()
            if args[:4] == ("shell", "settings", "put", "global"):
                state["automatic"] = args[-1]
            if args[:4] == ("shell", "cmd", "alarm", "set-time"):
                state["ms"] = int(args[-1])
            if args == ("shell", "date", "+%s"):
                return str(state["ms"] // 1000).encode()
            return b""
        with patch("time.monotonic", return_value=100):
            original = RUNNER["clock_state"](adb)
            self.assertEqual(original["epochMs"] + 10 * 86_400_000,
                             RUNNER["set_clock"](adb, original["epochMs"] + 10 * 86_400_000))
        with patch("time.monotonic", return_value=160):
            restored = RUNNER["restore_clock"](adb, original)
        self.assertEqual(original["epochMs"] + 60_000, restored["actualMs"])
        self.assertEqual("1", state["automatic"])

    def test_successful_clock_command_is_not_proof_without_matching_readback(self):
        def adb(*args):
            return b"1800000000" if args == ("shell", "date", "+%s") else b""
        with self.assertRaisesRegex(RuntimeError, "did not move"):
            RUNNER["set_clock"](adb, 1_800_000_000_000 + 10 * 86_400_000)

    def test_multi_date_runner_restores_time_and_transport_when_middle_capture_fails(self):
        start = 1_800_000_000_000
        state = {"ms": start + 11 * 86_400_000, "automatic": "1", "wifi": True, "data": False, "airplane": False}
        initial = dict(state)
        calls = []
        reverse = False
        def fake_run(command, **kwargs):
            nonlocal reverse
            args = command[3:]
            calls.append(args)
            value = b""
            if args == ["get-state"]:
                value = b"device\n"
            elif args[:4] == ["shell", "settings", "get", "global"]:
                key = {"wifi_on": "wifi", "mobile_data": "data", "airplane_mode_on": "airplane", "auto_time": "automatic"}[args[4]]
                value = str(int(state[key])).encode()
            elif args[:4] == ["shell", "settings", "put", "global"]:
                state["automatic"] = args[-1]
            elif args[:4] == ["shell", "cmd", "alarm", "set-time"]:
                self.assertFalse(reverse)
                state["ms"] = int(args[-1])
            elif args == ["shell", "date", "+%s"]:
                value = str(state["ms"] // 1000).encode()
            elif args[:4] == ["shell", "cmd", "connectivity", "airplane-mode"]:
                state["airplane"] = args[4] == "enable"
            elif args[:2] == ["shell", "svc"]:
                state[args[2]] = args[3] == "enable"
            elif args[:2] == ["reverse", "--list"]:
                value = b"UsbFfs tcp:5000 tcp:5000\n" if reverse else b""
            elif args[:2] == ["reverse", "--remove"]:
                reverse = False
            elif args[:1] == ["reverse"]:
                reverse = True
            elif args[:3] == ["shell", "am", "instrument"]:
                failed = args[-2].endswith("#captureMiddleDay")
                if args[-2].endswith(("#captureFirstDay", "#captureMiddleDay")):
                    self.assertFalse(reverse)
                    self.assertTrue(state["airplane"])
                    self.assertFalse(state["wifi"])
                value = ("INSTRUMENTATION_STATUS_CODE: 1\nINSTRUMENTATION_STATUS_CODE: " + ("-2\nFAILURES!!!\n" if failed else "0\nOK (1 test)\n")).encode()
            return subprocess.CompletedProcess(command, 0, value, b"")
        with tempfile.TemporaryDirectory(prefix="sp377-multidate-") as temp:
            output = Path(temp)
            config = {"origin": "http://127.0.0.1:5000", "captureStartMs": start, "captureDayOffsets": [0, 5, 10]}
            (output / "emulator-private.json").write_text(json.dumps(config))
            with patch.dict(os.environ, {"SP_LANE": "sp377", "PHONE": "H10P758268A0123"}, clear=True), \
                 patch.dict(RUNNER["main"].__globals__, {"require_lock": lambda _: None}), \
                 patch("time.time", return_value=initial["ms"] / 1000), patch("time.monotonic", return_value=100), \
                 patch("subprocess.run", side_effect=fake_run), patch.object(sys, "argv", ["runner", temp]), \
                 contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(1, RUNNER["main"]())
            result = json.loads((output / "phone-result.json").read_text())
            self.assertEqual(["prepareOnline", "captureFirstDay", "captureMiddleDay"], [p["phase"] for p in result["phases"]])
            self.assertEqual([True, True, False], [p["passed"] for p in result["phases"]])
            self.assertEqual(initial, state)
            self.assertIsNone(result["cleanupError"])
            self.assertEqual(initial["ms"], result["clockRestoration"]["actualMs"])
            self.assertFalse(reverse)

    def test_targets_are_explicit_locked_usb_only(self):
        target = RUNNER["target"]
        for serial in ("HD611L161114", "H10P758268A0123"):
            self.assertEqual(serial, target({"SP_LANE": "sp377", "PHONE": serial}))
        for serial in ("", "RFCY111ZNTT", "emulator-5556", "HD611L161114;cmd"):
            with self.assertRaises(RuntimeError):
                target({"SP_LANE": "sp377", "PHONE": serial})
        for extra in ({"SP_LANE": "production"}, {"SP_EMULATOR_SERIAL": "emulator-5556"}):
            with self.assertRaises(RuntimeError):
                target({"SP_LANE": "sp377", "PHONE": "HD611L161114", **extra})
        with patch("os.fstat", side_effect=OSError("no wrapper lock")):
            with self.assertRaises(RuntimeError):
                RUNNER["require_lock"]("HD611L161114")

    def test_other_lane_and_retired_origins_are_refused_before_adb(self):
        for origin in ("http://127.0.0.1:5040", "http://127.0.0.1:5010", "http://127.0.0.1:5080", "https://sunpride.cauldnclark.com"):
            with tempfile.TemporaryDirectory(prefix="sp377-wrong-origin-") as temp:
                (Path(temp) / "emulator-private.json").write_text(json.dumps({"origin": origin}))
                with patch.dict(os.environ, {"SP_LANE": "sp377", "PHONE": "H10P758268A0123"}, clear=True), \
                     patch.dict(RUNNER["main"].__globals__, {"require_lock": lambda _: None}), \
                     patch("subprocess.run") as run, patch.object(sys, "argv", ["runner", temp]):
                    with self.assertRaisesRegex(RuntimeError, "assigned lane origin"):
                        RUNNER["main"]()
                    run.assert_not_called()

    def test_phase_resume_cannot_switch_usb_phone(self):
        with tempfile.TemporaryDirectory(prefix="sp377-cross-phone-") as temp:
            output = Path(temp)
            (output / "emulator-private.json").write_text(json.dumps({"origin": "http://127.0.0.1:5000"}))
            (output / "prepareOnline.result.json").write_text(json.dumps({"passed": True, "serial": "HD611L161114"}))
            with patch.dict(os.environ, {"SP_LANE": "sp377", "PHONE": "H10P758268A0123"}, clear=True), \
                 patch.dict(RUNNER["main"].__globals__, {"require_lock": lambda _: None}), \
                 patch("subprocess.run") as run, patch.object(sys, "argv", ["runner", temp, "captureOffline"]):
                with self.assertRaisesRegex(RuntimeError, "same prepared phone"):
                    RUNNER["main"]()
                run.assert_not_called()

    def test_one_real_pass_is_required_skips_never_pass(self):
        result = RUNNER["instrumentation_result"]
        good = "INSTRUMENTATION_STATUS_CODE: 1\nINSTRUMENTATION_STATUS_CODE: 0\nOK (1 test)\n"
        self.assertTrue(result(good, 0)[0])
        for text, code in [(good, 1), ("OK (1 test)\n", 0), (good + "INSTRUMENTATION_STATUS_CODE: 0\n", 0)] + [
            (good.replace("CODE: 0", "CODE: " + str(skip)), 0) for skip in (-1, -2, -3, -4)
        ]:
            self.assertFalse(result(text, code)[0])

    def test_isolation_requires_flight_mode_no_wifi_and_no_reverse(self):
        state = {"wifi": False, "data": True, "airplane": True}
        self.assertTrue(RUNNER["offline_transport"]("tcp:5000", "", state))
        for reverse, change in [("UsbFfs tcp:5000 tcp:5000", {}), ("", {"wifi": True}), ("", {"airplane": False, "data": False})]:
            self.assertFalse(RUNNER["offline_transport"]("tcp:5000", reverse, {**state, **change}))

    def test_restore_does_not_require_an_existing_reverse(self):
        calls = []
        def adb(*args):
            calls.append(args)
            return b""
        RUNNER["restore_transport"](adb, "tcp:5000", {"wifi": True, "data": False, "airplane": False})
        self.assertEqual([("reverse", "--list"), ("shell", "cmd", "connectivity", "airplane-mode", "disable"), ("shell", "svc", "wifi", "enable"), ("shell", "svc", "data", "disable")], calls)

    def test_restore_attempts_each_radio_even_after_transport_failure(self):
        calls = []
        def adb(*args):
            calls.append(args)
            if args == ("reverse", "--list"):
                raise RuntimeError("transport")
            return b""
        with self.assertRaises(RuntimeError):
            RUNNER["restore_transport"](adb, "tcp:5000", {"wifi": True, "data": False, "airplane": False})
        self.assertIn(("shell", "svc", "wifi", "enable"), calls)
        self.assertIn(("shell", "svc", "data", "disable"), calls)

    def test_runner_orchestration_cleanup_after_failed_phase_without_touching_beta(self):
        calls = []
        radios = {"wifi": True, "data": False, "airplane": False}
        reverse = False
        def fake_run(command, **kwargs):
            nonlocal reverse
            args = command[3:]
            calls.append(args)
            value = b""
            if args == ["get-state"]:
                value = b"device\n"
            elif args[:4] == ["shell", "settings", "get", "global"]:
                key = {"wifi_on": "wifi", "mobile_data": "data", "airplane_mode_on": "airplane"}[args[4]]
                value = b"1\n" if radios[key] else b"0\n"
            elif args[:4] == ["shell", "cmd", "connectivity", "airplane-mode"]:
                radios["airplane"] = args[4] == "enable"
            elif args[:2] == ["shell", "svc"]:
                radios[args[2]] = args[3] == "enable"
            elif args[:2] == ["reverse", "--list"]:
                value = b"UsbFfs tcp:5000 tcp:5000\n" if reverse else b""
            elif args[:2] == ["reverse", "--remove"]:
                self.assertTrue(reverse)
                reverse = False
            elif args[:1] == ["reverse"]:
                reverse = True
            elif args[:3] == ["shell", "dumpsys", "package"]:
                self.assertEqual("com.sunpride.field.beta", args[3])
                value = b"versionCode=12\nversionName=sample\nlastUpdateTime=unchanged\n"
            elif args[:3] == ["shell", "am", "instrument"]:
                failed = args[-2].endswith("#captureOffline")
                value = ("INSTRUMENTATION_STATUS_CODE: 1\nINSTRUMENTATION_STATUS_CODE: " + ("-2" if failed else "0") + "\n" + ("FAILURES!!!\n" if failed else "OK (1 test)\n")).encode()
            return subprocess.CompletedProcess(command, 0, value, b"")
        with tempfile.TemporaryDirectory(prefix="sp377-runner-") as temp:
            output = Path(temp)
            (output / "emulator-private.json").write_text(json.dumps({"origin": "http://127.0.0.1:5000"}))
            globals_ = RUNNER["main"].__globals__
            with patch.dict(os.environ, {"SP_LANE": "sp377", "PHONE": "HD611L161114"}, clear=True), \
                 patch.dict(globals_, {"require_lock": lambda _: None}), \
                 patch("subprocess.run", side_effect=fake_run), patch.object(sys, "argv", ["runner", temp]), \
                 contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(1, RUNNER["main"]())
            result = json.loads((output / "phone-result.json").read_text())
            self.assertEqual("INCOMPLETE", result["verdict"])
            self.assertEqual([True, False], [x["passed"] for x in result["phases"]])
            destinations = [Path(x["deviceEvidence"]) for x in result["phases"]]
            self.assertEqual(len(destinations), len(set(destinations)))
            for phase, destination in zip(result["phases"], destinations):
                self.assertEqual(output / "device", destination.parent)
                self.assertTrue(destination.name.startswith(phase["phase"] + "-"))
                self.assertIn(["pull", "/sdcard/Android/data/com.sunpride.field.dev/files/wave1", str(destination)], calls)
            self.assertEqual(result["originalRadios"], result["restoredRadios"])
            self.assertEqual(result["betaBefore"], result["betaAfter"])
            self.assertIsNone(result["cleanupError"])
            self.assertEqual({"wifi": True, "data": False, "airplane": False}, radios)
            self.assertFalse(reverse)
        self.assertIn(["shell", "run-as com.sunpride.field.dev sh -c 'cat > files/wave1-private.json'"], calls)
        for args in calls:
            if "com.sunpride.field.beta" in args:
                self.assertEqual(["shell", "dumpsys", "package", "com.sunpride.field.beta"], args)
            self.assertNotIn("uninstall", args)
            self.assertNotIn("clear", args)

    def test_install_refusal_is_saved_without_stopping_or_erasing_existing_dev(self):
        calls = []
        def fake_run(command, **kwargs):
            args = command[3:]
            calls.append(args)
            value = b""
            code = 0
            if args == ["get-state"]:
                value = b"device\n"
            elif args[:4] == ["shell", "settings", "get", "global"]:
                value = b"1\n"
            elif args[:3] == ["shell", "dumpsys", "package"]:
                value = b"versionCode=79\nlastUpdateTime=unchanged\n"
            elif args[:1] == ["install"]:
                code, value = 1, b"INSTALL_FAILED_UPDATE_INCOMPATIBLE"
            return subprocess.CompletedProcess(command, code, value, b"")
        with tempfile.TemporaryDirectory(prefix="sp377-install-refusal-") as temp:
            output = Path(temp)
            (output / "emulator-private.json").write_text(json.dumps({"origin": "http://127.0.0.1:5000"}))
            with patch.dict(os.environ, {"SP_LANE": "sp377", "PHONE": "H10P758268A0123"}, clear=True), \
                 patch.dict(RUNNER["main"].__globals__, {"require_lock": lambda _: None}), \
                 patch("subprocess.run", side_effect=fake_run), patch.object(sys, "argv", ["runner", temp]), \
                 contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(1, RUNNER["main"]())
            result = json.loads((output / "phone-result.json").read_text())
            self.assertEqual([], result["phases"])
            self.assertEqual(result["betaBefore"], result["betaAfter"])
            self.assertIsNone(result["cleanupError"])
            self.assertEqual(1, len(list(output.glob("phone-attempt-*.json"))))
            self.assertIn("INSTALL_FAILED_UPDATE_INCOMPATIBLE", next(output.glob("command-failure-*.log")).read_text())
        self.assertFalse(any("force-stop" in args or "uninstall" in args or "clear" in args for args in calls))


if __name__ == "__main__":
    unittest.main()
