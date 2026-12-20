/** Pure evidence checks. Synthetic unit fixtures exercise this parser, never stand in for device proof. */
export const RECOVERY_CONTROLS = ["suspend", "revoke", "person"];

/** HTTP success without one persisted request/receipt and safe replay is not recovery.
 * @param {any} observed */
export function recoverySatisfied(observed) {
  return (
    observed?.activeControl === "applied" &&
    observed.officeStatus === 200 &&
    observed.officeAuditCount === 1 &&
    observed.controlReadback === true &&
    observed.bytesUnchanged === true &&
    observed.challengeStatus === 200 &&
    observed.uploadStatus === 200 &&
    observed.uploadResult === "applied" &&
    observed.receipts === 1 &&
    observed.appliedReceipts === 1 &&
    observed.persistedRequest === true &&
    observed.replayStatus === 200 &&
    observed.replayResult === "duplicate" &&
    [401, 403].includes(observed.readStatus)
  );
}

/** Refuse stale, incomplete or internally inconsistent proof files.
 * @param {number} exit @param {any} proof @param {number} startedAt */
export function recoveryProofStatus(exit, proof, startedAt) {
  const expected = [...RECOVERY_CONTROLS].sort().join(",");
  const complete =
    proof?.issue === "SP-0377" &&
    Date.parse(proof.recordedAt) >= startedAt &&
    Array.isArray(proof.cases) &&
    proof.cases.length === RECOVERY_CONTROLS.length &&
    proof.cases.every((c) => c && typeof c.control === "string") &&
    proof.cases
      .map((c) => c.control)
      .sort()
      .join(",") === expected;
  if (!complete) return "error";
  return exit === 0 &&
    proof.status === "passed" &&
    proof.cases.every(
      (c) => c.requirementSatisfied === true && recoverySatisfied(c),
    )
    ? "passed"
    : "failed";
}
