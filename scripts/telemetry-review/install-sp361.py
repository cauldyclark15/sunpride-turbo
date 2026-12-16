#!/usr/bin/env python3
"""Install the reviewed SP-0361 runtime files; preserve state, config and scheduling."""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("review_staging", HERE / "stage-sp333.py")
assert SPEC is not None and SPEC.loader is not None
staging = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(staging)
# Install dependencies before their consumers. No diagnostics or tests are runtime dependencies.
RUNTIME = ("exit_spikes.py", "exit_cohorts.py", "textgen.py", "decide.py",
           "findings.py", "act.py", "collect.py")


def inventory(directory):
    paths = list(directory.glob("*.py")) + [directory / "config.json"]
    if any(p.is_symlink() or not p.is_file() for p in paths):
        raise ValueError("Runtime files must be regular files")
    return {p.name: p.read_bytes() for p in paths}


def assert_idle(source):
    """The operator runs this between scheduled reviews, never during a review."""
    proc = Path("/proc")
    if not proc.is_dir():
        raise ValueError("This installer requires the Ubuntu operator host")
    for path in proc.glob("[0-9]*/cmdline"):
        if path.parent.name == str(os.getpid()):
            continue
        try:
            args = path.read_bytes().split(b"\0")
        except (FileNotFoundError, ProcessLookupError):
            continue
        # Check script arguments, not a shell's command text or this installer's --source argument.
        for arg in args:
            if arg.endswith((b"/nightly.py", b"/cron_nightly.py")):
                if Path(os.fsdecode(arg)).resolve().parent == source:
                    raise ValueError("A nightly review is running; retry after it finishes")
            elif arg in (b"nightly.py", b"cron_nightly.py"):
                try:
                    if (path.parent / "cwd").resolve() == source:
                        raise ValueError("A nightly review is running; retry after it finishes")
                except FileNotFoundError:
                    continue


def replace_file(path, data, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".sp361-", delete=False) as f:
        pending = Path(f.name)
        try:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
            os.chmod(pending, mode)
            os.replace(pending, path)
        finally:
            pending.unlink(missing_ok=True)


def smoke(source):
    # --help imports the actual scheduled pipeline, then exits before any collection or board access.
    result = subprocess.run([sys.executable, "-B", str(source / "nightly.py"), "--help"], cwd=source,
                            capture_output=True, timeout=30)
    if result.returncode:
        raise ValueError("Installed runtime import check failed")


def install(source, staged, backup):
    source, staged, backup = (Path(p).resolve() for p in (source, staged, backup))
    if source == staged or source in staged.parents or staged in source.parents:
        raise ValueError("Use separate runtime and staging directories")
    if backup.exists() or any(backup == p or p in backup.parents or backup in p.parents
                              for p in (source, staged)):
        raise ValueError("Use a new backup directory outside runtime and staging")
    # Serialize installers without touching the scheduled entrypoint or its configuration.
    with (source.parent / ("." + source.name + "-install.lock")).open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        assert_idle(source)
        before, payload = inventory(source), inventory(staged)
        if any(name not in payload for name in RUNTIME):
            raise ValueError("Incomplete staged runtime")
        for name in RUNTIME:
            compile(payload[name], name, "exec")
        if any(payload.get(name) != data for name, data in before.items() if name not in RUNTIME):
            raise ValueError("Unchanged runtime or configuration differs from staging")
        if all(before.get(name) == payload[name] for name in RUNTIME):
            smoke(source)
            return "already installed"
        # Rebuild the exact correction from the current operator source, not an old snapshot.
        with tempfile.TemporaryDirectory(dir=os.environ["TMPDIR"]) as temp:
            expected = Path(temp) / "expected"
            staging.stage(source, expected)
            if inventory(expected) != payload:
                raise ValueError("Staged files differ from the current reviewed correction")
        assert_idle(source)
        if inventory(source) != before:
            raise ValueError("Runtime changed during validation")
        backup.mkdir(parents=True)
        modes = {}
        for name in RUNTIME:
            path = source / name
            modes[name] = path.stat().st_mode & 0o777 if path.exists() else 0o644
            if path.exists():
                shutil.copy2(path, backup / name)
        digest = lambda data: hashlib.sha256(data).hexdigest() if data is not None else None
        manifest = {"source": str(source), "before": {n: digest(before.get(n)) for n in RUNTIME},
                    "installed": {n: digest(payload[n]) for n in RUNTIME}}
        (backup / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
        changed = []
        try:
            for name in RUNTIME:
                replace_file(source / name, payload[name], modes[name])
                changed.append(name)
            expected_after = {**before, **{n: payload[n] for n in RUNTIME}}
            if inventory(source) != expected_after:
                raise ValueError("Installed runtime read-back differs")
            smoke(source)
        except BaseException:
            for name in reversed(changed):
                if name in before:
                    replace_file(source / name, before[name], modes[name])
                else:
                    (source / name).unlink(missing_ok=True)
            if inventory(source) != before:
                raise RuntimeError("Rollback read-back failed; use the preserved backup") from None
            raise
        return "installed and read back"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--staged", required=True, type=Path)
    parser.add_argument("--backup", required=True, type=Path)
    args = parser.parse_args()
    try:
        result = install(args.source, args.staged, args.backup)
    except Exception:
        # Never expose configuration, connection strings or arbitrary subprocess errors.
        print("Runtime installation refused or rolled back; check source drift, active reviews and backup paths.",
              file=sys.stderr)
        return 1
    print(f"SP-0361 runtime {result}; configuration, state and scheduling were not replaced.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
