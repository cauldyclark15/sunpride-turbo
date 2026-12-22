import { expect, test } from "bun:test";
import {
  proofEnvironment,
  requireHistoricalCaptureConfiguration,
  prerequisites,
  SERVER_SUITES,
  TRIP_STEPS,
  SCREEN_REVIEW_CHECKS,
  SPRINT_TWO_STEPS,
  suiteResult,
} from "./wave1-acceptance.js";
import spec from "../packages/db/seed/spec-features.json";
import { validateSpecData } from "../packages/db/seed/programme.js";

const lane = {
  SP_LANE: "sp377",
  DATABASE_URL: "postgres://test:unused@localhost/sunpride_lane_sp377",
  SP_TEST_PORT: "5000",
};
test("historical capture refuses configurations published after the sample dates without changing office history", () => {
  const from = Date.parse("2026-12-12T01:00:00Z");
  const now = Date.parse("2026-12-22T02:00:00Z");
  const valid = [{ effective_from: new Date(from), effective_to: null }];
  expect(() =>
    requireHistoricalCaptureConfiguration(valid, valid, from, now),
  ).not.toThrow();
  for (const rows of [
    [],
    [...valid, ...valid],
    [{ effective_from: new Date(from + 1), effective_to: null }],
    [{ effective_from: new Date(from), effective_to: new Date(now) }],
    [{ effective_from: "invalid", effective_to: null }],
    [{ effective_from: new Date(from), effective_to: "invalid" }],
  ]) {
    expect(() =>
      requireHistoricalCaptureConfiguration(rows, valid, from, now),
    ).toThrow("Do not rewrite configuration history");
    expect(() =>
      requireHistoricalCaptureConfiguration(valid, rows, from, now),
    ).toThrow();
  }
  expect(() =>
    requireHistoricalCaptureConfiguration(valid, valid, now, now),
  ).toThrow();
});
test("offline acceptance preparation refuses production, cross-lane templates and unreserved ports", () => {
  expect(proofEnvironment(lane).PORT).toBe("5000");
  expect(proofEnvironment({ ...lane, SP_TEST_PORT: "5009" }).PORT).toBe("5009");
  for (const patch of [
    { DATABASE_URL: "postgres://test:unused@localhost/sunpride" },
    { DATABASE_URL: "postgres://test:unused@localhost/sunpride_lane_other" },
    { DATABASE_URL: "invalid" },
    { SP_LANE: undefined },
    { SP_TEST_PORT: "4310" },
    { SP_TEST_PORT: "5040" },
    { SP_TEST_PORT: "4999" },
    { SP_TEST_PORT: "5010" },
    { SP_TEST_PORT: "5080" },
    { SP_TEST_PORT: undefined },
    { SP_TEST_TEMPLATE_DB: "sunpride_lane_other" },
  ])
    expect(() => proofEnvironment({ ...lane, ...patch })).toThrow();
  expect(
    proofEnvironment({ ...lane, SP_TEST_TEMPLATE_DB: "sunpride_lane_sp377" })
      .SP_TEST_TEMPLATE_DB,
  ).toBe("sunpride_lane_sp377");
});
test("preflight inventories the actual current blockers, never calls a planned route an unplanned proof", async () => {
  const found = await prerequisites();
  expect(
    found.every((f) =>
      [
        "stock_request",
        "approve_request",
        "count",
        "sell_at_three_stores",
      ].includes(f.step),
    ),
  ).toBe(true);
  expect(found.every((f) => f.evidence.startsWith("apps/"))).toBe(true);
  expect(new Set(TRIP_STEPS).size).toBe(TRIP_STEPS.length);
  expect(TRIP_STEPS).toHaveLength(14);
  expect(SERVER_SUITES).toEqual(
    expect.arrayContaining([
      "auth-refresh.test.js",
      "phone-stock-requests.test.js",
      "fieldsync.test.js",
      "remittances.test.js",
    ]),
  );
  for (const name of SERVER_SUITES)
    expect(
      await Bun.file(
        new URL(`../apps/api/test/${name}`, import.meta.url),
      ).exists(),
    ).toBe(true);
});
test("preflight recognizes the actual phone request protocol and the integrated signed checker", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = await mkdtemp(join(tmpdir(), "sp377-prerequisites-"));
  try {
    const files = {
      "apps/api/src/domains/truckweek/requests.js":
        '"/api/v1/stock-requests"; action === "approve"',
      "apps/api/src/domains/truckweek/reports.js":
        "sample request without a plan",
      "apps/api/src/domains/truckweek/audit.js": "sample signed check",
      "apps/api/src/domains/van/operations.js": "sample planless writer",
      "apps/field-android/app/src/main/java/com/sunpride/field/sync/DomainOutbox.kt":
        'setOf("truckweek.request", "truckweek.check")',
    };
    for (const [name, text] of Object.entries(files))
      await Bun.write(join(root, name), text);
    expect(await prerequisites(root)).toEqual([]);
    await Bun.write(
      join(
        root,
        "apps/field-android/app/src/main/java/com/sunpride/field/sync/DomainOutbox.kt",
      ),
      'setOf("truckweek.check")',
    );
    expect((await prerequisites(root)).map((f) => f.step)).toEqual([
      "stock_request",
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("server summaries retain skips, missing execution and failing hooks without inventing a green result", () => {
  const summary = "\n 7 pass\n 0 fail\nRan 7 tests across 1 file.\n";
  expect(suiteResult("sample.test.js", summary, 0)).toEqual({
    suite: "sample.test.js",
    status: "passed",
    exit: 0,
    pass: 7,
    fail: 0,
    skip: 0,
  });
  expect(suiteResult("sample.test.js", summary + " 2 skip\n", 0)).toMatchObject(
    { status: "incomplete", pass: 7, skip: 2 },
  );
  expect(
    suiteResult("sample.test.js", "0 pass\n0 fail\n2 skip\n", 0).status,
  ).toBe("incomplete");
  expect(suiteResult("sample.test.js", summary, 1).status).toBe("failed");
  expect(suiteResult("sample.test.js", "7 pass\n1 fail\n", 0).status).toBe(
    "failed",
  );
  expect(suiteResult("sample.test.js", "", 0).status).toBe("failed");
  expect(suiteResult("sample.test.js", "7 pass\n", 0).status).toBe("failed");
});
test("acceptance retains the failed landing suites and every added meeting-screen check, with the agreed sprint split", () => {
  expect(SERVER_SUITES).toEqual(
    expect.arrayContaining([
      "van-handover-close.test.js",
      "van-load-difference.test.js",
      "van-manifest-audit.test.js",
      "w0w1-config-audit.test.js",
    ]),
  );
  expect(new Set(SERVER_SUITES).size).toBe(SERVER_SUITES.length);
  expect([...SPRINT_TWO_STEPS]).toEqual(["unload", "count", "settle", "remit"]);
  expect([...SPRINT_TWO_STEPS].every((step) => TRIP_STEPS.includes(step))).toBe(
    true,
  );
  expect(SCREEN_REVIEW_CHECKS.map((check) => check.step)).toEqual([
    "two_part_request",
    "return_details",
    "receipt_reprint_and_cancel",
    "nonblocking_location",
    "sale_without_printer",
  ]);
  expect(
    SCREEN_REVIEW_CHECKS.every(
      (check) => check.steps.includes(" > ") && /^SP-0\d{3}$/.test(check.issue),
    ),
  ).toBe(true);
});

test("the eleven stale entries describe implemented code without marking unfinished rollout accepted", async () => {
  expect(validateSpecData(spec)).toEqual({ waves: 8, features: 146 });
  const corrected = {
    "F-012": ["built", "apps/api/src/domains/masters/outlets.js"],
    "F-013": ["built", "apps/api/src/domains/masters/taxonomy.js"],
    "F-014": ["built", "apps/api/src/domains/masters/definitions.js"],
    "F-017": ["built", "apps/api/src/domains/availability/masters.js"],
    "F-020": ["partly_built", "packages/db/migrations/0430_fiscal.sql"],
    "F-021": ["partly_built", "apps/api/src/domains/integrity/index.js"],
    "F-113": ["partly_built", "apps/api/src/domains/van/return-evidence.js"],
    "F-114": ["partly_built", "apps/api/src/domains/van/container-custody.js"],
    "F-115": ["partly_built", "apps/api/src/domains/van/operations.js"],
    "F-121": ["partly_built", "apps/api/src/domains/van/reloads.js"],
    "F-124": ["built", "apps/api/src/domains/fiscal/authority.js"],
  };
  expect(Object.keys(corrected)).toHaveLength(11);
  for (const [id, [status, path]] of Object.entries(corrected)) {
    const feature = spec.features.find((f) => f.id === id);
    expect(feature?.status, id).toBe(status);
    expect(feature?.next.length).toBeGreaterThan(20);
    expect(
      await Bun.file(new URL(`../${path}`, import.meta.url)).exists(),
      id,
    ).toBe(true);
  }
  expect(spec.source).toContain("not client-accepted");
  expect(spec.features.find((f) => f.id === "F-123")?.status).not.toBe("built");
});
