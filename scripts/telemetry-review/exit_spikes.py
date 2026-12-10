"""Keep aggregate stopping points separate from observed failures (SP-0333)."""
import re


_FINDING = re.compile(r"^- Finding:\s*([a-z_]+):", re.MULTILINE)
_REF = re.compile(r"^telemetry:[^:]+:([a-z_]+):")
_AFTER_ERROR = re.compile(r"\bafter (?:an? |the )?error\b", re.IGNORECASE)


def compatible_issue(finding, issue):
    """A shared screen is not evidence that an exit spike recurred after an error.

    Check all available metadata, including a misleading title retained by a
    previous regression. Apply this to semantic, ledger and external-ref links.
    Other finding kinds retain their existing cause/symptom matching behavior.
    """
    if finding["kind"] != "exit_spike":
        return True
    if _AFTER_ERROR.search(issue.get("title") or ""):
        return False
    kinds = _FINDING.findall(issue.get("description") or "")
    ref = _REF.match(issue.get("external_ref") or "")
    if ref:
        kinds.append(ref.group(1))
    return all(kind == "exit_spike" for kind in kinds)


def needs_observed_fix_version(finding):
    """An aggregate exit with no build evidence cannot prove a fixed-build regression."""
    return finding["kind"] == "exit_spike"


def compatible_link(finding, issue, board):
    """Recheck persisted links, including metadata omitted from the board list."""
    if not compatible_issue(finding, issue):
        return False
    if finding["kind"] != "exit_spike":
        return True
    try:
        return compatible_issue(finding, {**issue, **board.show(issue["key"])})
    except Exception:
        # Missing evidence cannot justify resurrecting a specific fixed failure.
        return False
