#!/usr/bin/env python3
"""SP-0377 locked USB DEV proof; never starts or addresses an emulator.

Run only inside sunpride-ops/phone.sh. Evidence stays outside the repo.
Usage: wave1-phone-run.py EVIDENCE [prepareOnline|captureOffline|reopenOffline|syncAfterReconnect]
The result is always INCOMPLETE: four one-day phases cannot prove a full week.
"""
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import time
import sys
from datetime import datetime, timezone

ADB = "/work/android-sdk/platform-tools/adb"
ROOT = Path(__file__).resolve().parent.parent
PACKAGE = "com.sunpride.field.dev"
CLASS = "com.sunpride.field.sell.Wave1OfflineAcceptanceTest"
PHASES = ["prepareOnline", "captureOffline", "reopenOffline", "syncAfterReconnect"]
MULTI_DATE_PHASES = ["prepareOnline", "captureFirstDay", "captureMiddleDay", "captureLastDay", "reopenOffline", "syncAfterReconnect"]
OFFLINE_PHASES = {"captureOffline", "captureFirstDay", "captureMiddleDay", "captureLastDay", "reopenOffline"}
PHONES = {"HD611L161114", "H10P758268A0123"}


def target(env):
    if env.get("SP_LANE") not in {"sp377", "precheck"}:
        raise RuntimeError("Use the assigned acceptance or proactive-check lane")
    serial = env.get("PHONE", "")
    if serial not in PHONES or env.get("SP_EMULATOR_SERIAL"):
        raise RuntimeError("Run inside the authorized USB phone wrapper")
    return serial


def require_lock(serial):
    """The wrapper's inherited fd 9 must hold this phone's exclusive lock."""
    path = Path("/tmp") / ("sp-phone-" + serial + ".lock")
    try:
        held, expected = os.fstat(9), path.stat()
        if (held.st_dev, held.st_ino) != (expected.st_dev, expected.st_ino):
            raise RuntimeError("Wrong phone lock")
        fd = os.open(path, os.O_RDWR)
        try:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return
            fcntl.flock(fd, fcntl.LOCK_UN)
        finally:
            os.close(fd)
    except OSError:
        pass
    raise RuntimeError("The phone wrapper must hold the whole session lock")


def instrumentation_result(text, exit_code):
    codes = [int(x) for x in re.findall(r"^INSTRUMENTATION_STATUS_CODE: (-?\d+)$", text, re.M)]
    ok = exit_code == 0 and codes.count(0) == 1 and not any(c < 0 for c in codes) and "OK (1 test)" in text
    return ok, codes


def radio_state(adb):
    state = {}
    for kind, setting in (("wifi", "wifi_on"), ("data", "mobile_data"), ("airplane", "airplane_mode_on")):
        value = adb("shell", "settings", "get", "global", setting).decode().strip()
        if value not in ("0", "1"):
            raise RuntimeError("Cannot safely preserve phone network settings")
        state[kind] = value == "1"
    return state


def remove_reverse(adb, port):
    # --remove fails when the earlier offline phase already removed this mapping.
    if port in adb("reverse", "--list").decode():
        adb("reverse", "--remove", port)


def offline_transport(port, transport, radios):
    # A no-SIM phone can retain mobile_data=1 after svc data disable. Flight mode
    # cuts the cellular radio without falsifying that saved preference. Wi-Fi and
    # the USB reverse must also be absent; the device test probes HTTP separately.
    return port not in transport and not radios["wifi"] and radios["airplane"]


def isolate_transport(adb, port):
    remove_reverse(adb, port)
    adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
    adb("shell", "svc", "wifi", "disable")
    adb("shell", "svc", "data", "disable")
    deadline = time.monotonic() + 10
    while True:
        transport = adb("reverse", "--list").decode()
        radios = radio_state(adb)
        if offline_transport(port, transport, radios):
            return transport, radios
        if time.monotonic() >= deadline:
            raise RuntimeError("Phone transport is not isolated: " + json.dumps(radios))
        time.sleep(0.2)


def restore_transport(adb, port, original):
    errors = []
    try:
        remove_reverse(adb, port)
    except (RuntimeError, subprocess.TimeoutExpired):
        errors.append("remove lane reverse")
    try:
        adb("shell", "cmd", "connectivity", "airplane-mode", "enable" if original["airplane"] else "disable")
    except (RuntimeError, subprocess.TimeoutExpired):
        errors.append("restore flight mode")
    for kind in ("wifi", "data"):
        enabled = original[kind]
        args = ("shell", "svc", kind, "enable" if enabled else "disable")
        try:
            adb(*args)
        except (RuntimeError, subprocess.TimeoutExpired):
            errors.append(" ".join(args))
    if errors:
        raise RuntimeError("Phone transport restoration failed: " + "; ".join(errors))


def beta_identity(adb):
    text = adb("shell", "dumpsys", "package", "com.sunpride.field.beta").decode(errors="replace")
    return [line.strip() for line in text.splitlines() if re.match(r"\s*(versionCode=|versionName=|lastUpdateTime=|firstInstallTime=)", line)]


def clock_state(adb):
    automatic = adb("shell", "settings", "get", "global", "auto_time").decode().strip()
    if automatic not in ("0", "1"):
        raise RuntimeError("Cannot preserve the phone's automatic time setting")
    return {"epochMs": int(adb("shell", "date", "+%s").strip()) * 1000,
            "automatic": automatic, "monotonic": time.monotonic()}


def set_clock(adb, epoch_ms):
    adb("shell", "settings", "put", "global", "auto_time", "0")
    adb("shell", "cmd", "alarm", "set-time", str(epoch_ms))
    actual = int(adb("shell", "date", "+%s").strip()) * 1000
    if abs(actual - epoch_ms) > 5000:
        raise RuntimeError("The phone clock did not move to the requested time")
    return actual


def restore_clock(adb, original):
    expected = original["epochMs"] + int((time.monotonic() - original["monotonic"]) * 1000)
    try:
        actual = set_clock(adb, expected)
    finally:
        adb("shell", "settings", "put", "global", "auto_time", original["automatic"])
    automatic = adb("shell", "settings", "get", "global", "auto_time").decode().strip()
    if automatic != original["automatic"]:
        raise RuntimeError("Phone automatic time was not restored")
    return {"expectedMs": expected, "actualMs": actual, "automatic": automatic}


def capture_clock_plan(cfg, now_ms):
    """Validate explicit historical setup before changing a phone or its time."""
    start = cfg.get("captureStartMs")
    offsets = cfg.get("captureDayOffsets")
    if start is None and offsets is None:
        return {}
    if type(start) is not int or offsets != [0, 5, 10] or start < 0:
        raise RuntimeError("Use the documented historical multi-date fixture")
    targets = {phase: start + day * 86_400_000 for phase, day in zip(MULTI_DATE_PHASES[1:4], offsets)}
    if targets["captureLastDay"] >= now_ms:
        raise RuntimeError("Historical capture must finish before the current office time")
    return targets


def main():
    serial = target(os.environ)
    require_lock(serial)  # Before the first adb command, install or network change.
    if len(sys.argv) not in (2, 3):
        raise RuntimeError("Set an evidence directory and optional phase")
    output = Path(sys.argv[1]).resolve()
    if output == ROOT or ROOT in output.parents:
        raise RuntimeError("Evidence must stay outside the repository")
    phase = sys.argv[2] if len(sys.argv) == 3 else None
    if phase and phase not in PHASES:
        raise RuntimeError("Unknown phase")
    clock_days = int(os.environ.get("SP_WAVE1_CLOCK_FORWARD_DAYS", "0"))
    if clock_days and (clock_days < 10 or phase):
        raise RuntimeError("The clock-forward retention proof requires all phases and at least ten days")
    output.mkdir(parents=True, exist_ok=True, mode=0o700)
    cfg_path = output / "emulator-private.json"  # Existing fixture format, credentials never logged.
    cfg = json.loads(cfg_path.read_text())
    capture_targets = capture_clock_plan(cfg, int(time.time() * 1000))
    if capture_targets and (phase or clock_days):
        raise RuntimeError("Multi-date capture needs all phases and cannot combine with the retention-only clock jump")
    phases = MULTI_DATE_PHASES if capture_targets else PHASES
    expected_port = "5080" if os.environ["SP_LANE"] == "precheck" else "5000"
    if cfg.get("origin") != "http://127.0.0.1:" + expected_port:
        raise RuntimeError("Only the assigned lane origin is authorized")
    if phase and phase != "prepareOnline":
        previous = json.loads((output / "prepareOnline.result.json").read_text())
        if not previous.get("passed") or previous.get("serial") != serial:
            raise RuntimeError("Resume on the same prepared phone, or rerun all phases under one lock")
    port = "tcp:" + expected_port

    def adb(*args, data=None, timeout=240):
        result = subprocess.run([ADB, "-s", serial, *args], input=data, capture_output=True, timeout=timeout)
        if result.returncode:
            log_name = "command-failure-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ") + ".log"
            (output / log_name).write_bytes(result.stdout + result.stderr)
            raise RuntimeError("Phone command failed: " + " ".join(args[:3]) + "; see " + log_name)
        return result.stdout

    if adb("get-state", timeout=20).strip() != b"device":
        raise RuntimeError("The selected USB phone is not ready")
    original = radio_state(adb)
    before_beta = beta_identity(adb)
    ledger = []
    failure = None
    cleanup_error = None
    after_beta = None
    restored_radios = None
    runtime_touched = False
    original_clock = None
    clock_evidence = None
    clock_restoration = None
    try:
        # A different worker may have updated DEV after a phase released its lock.
        # Refresh both exact APKs on every invocation without clearing retained work.
        for apk in ["app/build/outputs/apk/dev/debug/app-dev-debug.apk", "app/build/outputs/apk/androidTest/dev/debug/app-dev-debug-androidTest.apk"]:
            path = ROOT / "apps/field-android" / apk
            flags = ["-r", "-t"] if "androidTest" in apk else ["-r"]
            log = adb("install", *flags, str(path))
            (output / (path.name + ".install.log")).write_bytes(log)
        adb("shell", "run-as", PACKAGE, "mkdir", "-p", "files")
        # adb joins shell arguments; quote redirection for the inner app-owned shell.
        adb("shell", "run-as " + PACKAGE + " sh -c 'cat > files/wave1-private.json'", data=cfg_path.read_bytes())
        for name in [phase] if phase else phases:
            runtime_touched = True
            adb("shell", "am", "force-stop", PACKAGE)
            if name in capture_targets:
                # Preserve the real clock before any change; isolate transport before
                # moving it back, then capture real production operations on each date.
                isolate_transport(adb, port)
                if original_clock is None:
                    original_clock = clock_state(adb)
                    clock_evidence = {"scope": "Real operations captured on three historical dates spanning ten days; not a completed signed weekly workflow.", "captures": []}
                actual = set_clock(adb, capture_targets[name])
                assert clock_evidence is not None
                clock_evidence["captures"].append({"phase": name, "requestedMs": capture_targets[name], "actualMs": actual})
                (output / "clock-captures.json").write_text(json.dumps(clock_evidence, indent=2) + "\n")
            if clock_days and name == "reopenOffline":
                original_clock = clock_state(adb)
                target_ms = original_clock["epochMs"] + clock_days * 86_400_000
                actual = set_clock(adb, target_ms)
                clock_evidence = {"days": clock_days, "beforeMs": original_clock["epochMs"], "afterMs": actual,
                    "scope": "Retained work and reference access after a physical clock jump; no post-jump sales claimed."}
                (output / "clock-forward.json").write_text(json.dumps(clock_evidence, indent=2) + "\n")
            if original_clock and name == "syncAfterReconnect":
                clock_restoration = restore_clock(adb, original_clock)
            if name in ("prepareOnline", "syncAfterReconnect"):
                adb("reverse", port, port)  # No need to enable the owner's radios for localhost USB.
            else:
                isolate_transport(adb, port)
            transport = adb("reverse", "--list").decode()
            radios = radio_state(adb)
            if name in OFFLINE_PHASES and not offline_transport(port, transport, radios):
                raise RuntimeError("Phone transport is not isolated")
            result = subprocess.run([ADB, "-s", serial, "shell", "am", "instrument", "-w", "-r", "-e", "sp377ClockAdvanceDays", str(clock_days if name == "reopenOffline" else 0), "-e", "class", CLASS + "#" + name,
                PACKAGE + ".test/androidx.test.runner.AndroidJUnitRunner"], capture_output=True, timeout=480)
            text = (result.stdout + result.stderr).decode(errors="replace")
            attempt = name + "-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
            log_name = attempt + ".instrumentation.log"
            (output / log_name).write_text(text)
            ok, codes = instrumentation_result(text, result.returncode)
            device_evidence = output / "device" / attempt
            record = {"phase": name, "serial": serial, "passed": ok, "statusCodes": codes, "recordedAt": datetime.now(timezone.utc).isoformat(),
                "reverse": transport, "radios": radios, "log": log_name, "deviceEvidence": str(device_evidence)}
            ledger.append(record)
            with (output / "phone-phase-history.jsonl").open("a") as history:
                history.write(json.dumps(record) + "\n")
            (output / (name + ".result.json")).write_text(json.dumps(record, indent=2) + "\n")
            print(json.dumps(record), flush=True)
            device_evidence.parent.mkdir(parents=True, exist_ok=True)
            adb("pull", "/sdcard/Android/data/" + PACKAGE + "/files/wave1", str(device_evidence))
            if not ok:
                raise RuntimeError("Instrumentation failed; retained the original phase output")
    except (RuntimeError, subprocess.TimeoutExpired) as error:
        failure = type(error).__name__ + ": " + str(error)
    finally:
        # Never leave our instrumentation running. A refused install must not stop the existing DEV app.
        if runtime_touched:
            try:
                adb("shell", "am", "force-stop", PACKAGE)
            except (RuntimeError, subprocess.TimeoutExpired):
                cleanup_error = "Could not stop DEV instrumentation"
        try:
            if original_clock:
                clock_restoration = restore_clock(adb, original_clock)
        except (RuntimeError, subprocess.TimeoutExpired) as error:
            cleanup_error = "Clock restoration failed: " + str(error)
        try:
            restore_transport(adb, port, original)
            restored_radios = radio_state(adb)
            after_beta = beta_identity(adb)
            if restored_radios != original or after_beta != before_beta:
                raise RuntimeError("Phone restoration or unchanged beta verification failed")
        except (RuntimeError, subprocess.TimeoutExpired) as error:
            cleanup_error = str(error)
        result = {"verdict": "INCOMPLETE", "serial": serial, "package": PACKAGE, "phases": ledger,
            "scope": ("Three-date DEV capture spanning ten days; signed weekly checker/remittance and same-request approval are separate, not proved here." if capture_targets else "One-day DEV sample, real USB runtime, simulated GPS/paper. Not a full week or Play artifact proof."),
            "originalRadios": original, "restoredRadios": restored_radios, "betaBefore": before_beta, "betaAfter": after_beta,
            "clockForward": clock_evidence, "clockRestoration": clock_restoration,
            "failure": failure, "cleanupError": cleanup_error}
        result_json = json.dumps(result, indent=2) + "\n"
        (output / ("phone-attempt-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ") + ".json")).write_text(result_json)
        (output / "phone-result.json").write_text(result_json)
    if failure or cleanup_error:
        print(failure or cleanup_error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        print(type(error).__name__ + ": " + str(error), file=sys.stderr)
        sys.exit(1)
