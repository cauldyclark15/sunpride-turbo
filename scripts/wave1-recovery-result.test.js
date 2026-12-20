import { expect, test } from "bun:test";
import {
  RECOVERY_CONTROLS,
  recoverySatisfied,
  recoveryProofStatus,
} from "./wave1-recovery-result.js";

// Parser fixtures only. These values are NOT observed workflow or phone evidence.
const observed = {
  activeControl: "applied",
  officeStatus: 200,
  officeAuditCount: 1,
  controlReadback: true,
  bytesUnchanged: true,
  challengeStatus: 200,
  uploadStatus: 200,
  uploadResult: "applied",
  receipts: 1,
  appliedReceipts: 1,
  persistedRequest: true,
  replayStatus: 200,
  replayResult: "duplicate",
  readStatus: 403,
};
const startedAt = Date.parse("2026-12-21T00:00:00Z");
const complete = () => ({
  issue: "SP-0377",
  recordedAt: new Date(startedAt + 1).toISOString(),
  status: "passed",
  cases: RECOVERY_CONTROLS.map((control) => ({
    ...observed,
    control,
    requirementSatisfied: true,
  })),
});

test("recovery result needs persisted application, unchanged bytes, exact replay and denied reads", () => {
  expect(recoverySatisfied(observed)).toBe(true);
  expect(recoverySatisfied({ ...observed, readStatus: 401 })).toBe(true);
  for (const key of Object.keys(observed)) {
    const partial = { ...observed };
    delete partial[key];
    expect(recoverySatisfied(partial), key).not.toBe(true);
  }
});

test("old-work HTTP 401 is failed acceptance, not a passing authorization check", () => {
  const proof = complete();
  proof.cases[0] = {
    ...proof.cases[0],
    challengeStatus: 401,
    uploadStatus: 401,
    uploadResult: null,
    receipts: 0,
    appliedReceipts: 0,
    persistedRequest: false,
  };
  expect(recoverySatisfied(proof.cases[0])).toBe(false);
  // Even a mistakenly true summary boolean cannot hide those observed facts.
  expect(recoveryProofStatus(0, proof, startedAt)).toBe("failed");
});

test("HTTP 200 without persistence, duplicate-only first delivery or duplicate writes cannot pass", () => {
  for (const patch of [
    { receipts: 0 },
    { receipts: 2 },
    { appliedReceipts: 0 },
    { persistedRequest: false },
    { uploadResult: "duplicate" },
    { replayResult: "applied" },
    { bytesUnchanged: false },
    { officeAuditCount: 0 },
    { readStatus: 200 },
  ])
    expect(recoverySatisfied({ ...observed, ...patch })).toBe(false);
});

test("all three office controls are required; missing, repeated and unknown controls are errors", () => {
  expect(recoveryProofStatus(0, complete(), startedAt)).toBe("passed");
  for (const cases of [
    [],
    complete().cases.slice(0, 2),
    Array(3).fill(complete().cases[0]),
    [...complete().cases, { control: "other" }],
    [null, null, null],
  ])
    expect(recoveryProofStatus(0, { ...complete(), cases }, startedAt)).toBe(
      "error",
    );
});

test("stale, missing or another issue's proof never survives a failed probe launch", () => {
  for (const proof of [
    null,
    {},
    { ...complete(), issue: "SP-OTHER" },
    { ...complete(), recordedAt: new Date(startedAt - 1).toISOString() },
    { ...complete(), recordedAt: "not a date" },
  ])
    expect(recoveryProofStatus(1, proof, startedAt)).toBe("error");
});

test("a nonzero exit or failed case cannot be overridden by a passed summary", () => {
  expect(recoveryProofStatus(2, complete(), startedAt)).toBe("failed");
  expect(
    recoveryProofStatus(0, { ...complete(), status: "failed" }, startedAt),
  ).toBe("failed");
  const proof = complete();
  proof.cases[1].requirementSatisfied = false;
  expect(recoveryProofStatus(0, proof, startedAt)).toBe("failed");
});
