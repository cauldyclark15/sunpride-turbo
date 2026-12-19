#!/usr/bin/env python3
"""SP-0377 opt-in runner: owned emulator-5556 only, no physical device or cloud target.
Start the lane fixture and the owned emulator first. Preserve every failed phase.
Run with EVIDENCE [prepareOnline|captureOffline|reopenOffline|syncAfterReconnect].
"""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from datetime import datetime, timezone

ADB = "/work/android-sdk/platform-tools/adb"
LANE = os.environ.get("SP_LANE", "sp377")
SERIAL = os.environ.get("SP_EMULATOR_SERIAL", "emulator-5556")
if not re.fullmatch(r"emulator-[0-9]+", SERIAL) or (LANE == "sp377" and SERIAL != "emulator-5556"):
    raise RuntimeError("Use only the emulator owned by this task")
if LANE not in ("sp377", "precheck"):
    raise RuntimeError("Only the acceptance and proactive-check lanes are supported")
PACKAGE = "com.sunpride.field.dev"
CLASS = "com.sunpride.field.sell.Wave1OfflineAcceptanceTest"
ROOT = Path(__file__).resolve().parent.parent
PHASES = ["prepareOnline", "captureOffline", "reopenOffline", "syncAfterReconnect"]

def adb(*args, data=None, timeout=240):
    return subprocess.run([ADB, "-s", SERIAL, *args], input=data, capture_output=True, timeout=timeout)

def require(result, label):
    if result.returncode:
        raise RuntimeError(label + " failed; inspect the saved output")
    return result.stdout

def instrumentation_result(text, exit_code):
    codes = [int(x) for x in re.findall(r"^INSTRUMENTATION_STATUS_CODE: (-?\d+)$", text, re.M)]
    passed = exit_code == 0 and codes.count(0) == 1 and not any(c < 0 for c in codes) and "OK (1 test)" in text
    return passed, codes

def main():
    if sys.platform.startswith("linux"):
        raise RuntimeError("Emulators are prohibited on this host; use the locked USB DEV runner")
    output = Path(sys.argv[1]).resolve()
    if output == ROOT or ROOT in output.parents:
        raise RuntimeError("Evidence must stay outside the repository")
    output.mkdir(parents=True, exist_ok=True, mode=0o700)
    phase = sys.argv[2] if len(sys.argv) > 2 else None
    if phase and phase not in PHASES:
        raise RuntimeError("Unknown phase")
    cfg = json.loads((output / "emulator-private.json").read_text())
    expected_origin = "http://127.0.0.1:" + ("5080" if LANE == "precheck" else "5010")
    if cfg["origin"] != expected_origin:
        raise RuntimeError("Only this lane's origin is authorized")
    port = "tcp:" + expected_origin.rsplit(":", 1)[1]
    state = adb("get-state", timeout=20)
    (output / "emulator-state.log").write_bytes(state.stdout + state.stderr)
    if state.returncode or state.stdout.strip() != b"device":
        (output / "emulator-result.json").write_text(json.dumps({"verdict": "INCOMPLETE", "serial": SERIAL,
            "phases": [], "blocker": "Owned emulator is not online; no device phase ran."}, indent=2) + "\n")
        raise RuntimeError("Owned emulator is not online; no device phase ran")
    if not phase or phase == "prepareOnline":
        for apk in ["app/build/outputs/apk/dev/debug/app-dev-debug.apk", "app/build/outputs/apk/androidTest/dev/debug/app-dev-debug-androidTest.apk"]:
            result=adb("install", "-r", "-t", str(ROOT / "apps/field-android" / apk))
            (output / (Path(apk).name + ".install.log")).write_bytes(result.stdout + result.stderr)
            require(result,"Emulator install")
        require(adb("shell", "run-as", PACKAGE, "mkdir", "-p", "files"), "Private app directory")
        require(adb("shell", "run-as " + PACKAGE + " sh -c 'cat > files/wave1-private.json'", data=(output/"emulator-private.json").read_bytes()), "Private sample configuration")
    ledger=[]
    for name in [phase] if phase else PHASES:
        require(adb("shell", "am", "force-stop", PACKAGE), "Process stop")
        if name in ("prepareOnline", "syncAfterReconnect"):
            require(adb("shell", "svc", "wifi", "enable"),"Wi-Fi on")
            require(adb("shell", "svc", "data", "enable"),"Data on")
            require(adb("reverse", port, port),"Lane transport")
        else:
            # Airplane mode alone does not isolate an adb reverse tunnel.
            result=adb("reverse", "--remove", port)
            require(adb("shell", "svc", "wifi", "disable"),"Wi-Fi off")
            require(adb("shell", "svc", "data", "disable"),"Data off")
        transport=require(adb("reverse", "--list"),"Transport inventory").decode()
        if name in ("captureOffline", "reopenOffline") and port in transport:
            raise RuntimeError("Lane reverse tunnel is still present")
        result=adb("shell", "am", "instrument", "-w", "-r", "-e", "class", CLASS+"#"+name,
            PACKAGE+".test/androidx.test.runner.AndroidJUnitRunner",timeout=480)
        text=(result.stdout+result.stderr).decode(errors="replace")
        attempt = name + "-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        log_name = attempt + ".instrumentation.log"
        (output / log_name).write_text(text)
        ok, codes = instrumentation_result(text, result.returncode)
        record={"phase":name,"passed":ok,"statusCodes":codes,"recordedAt":datetime.now(timezone.utc).isoformat(),"reverse":transport,"log":log_name}
        with (output / "phase-history.jsonl").open("a") as history:
            history.write(json.dumps(record) + "\n")
        ledger.append(record)
        (output/(name+".result.json")).write_text(json.dumps(record,indent=2)+"\n")
        print(json.dumps(record),flush=True)
        adb("pull","/sdcard/Android/data/"+PACKAGE+"/files/wave1",str(output/"device"))
        if not ok:
            (output/"emulator-result.json").write_text(json.dumps({"verdict":"INCOMPLETE","serial":SERIAL,"phases":ledger},indent=2)+"\n")
            return 1
    (output/"emulator-result.json").write_text(json.dumps({"verdict":"INCOMPLETE","serial":SERIAL,"phases":ledger,
        "scope":"Real one-day lane sample; full week, stock-request phone flow and independent weekly audit remain separate acceptance."},indent=2)+"\n")
    return 0

if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        print(type(error).__name__ + ": " + str(error),file=sys.stderr)
        sys.exit(1)
