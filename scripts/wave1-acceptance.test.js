import { expect, test } from "bun:test";
import {
  proofEnvironment,
  prerequisites,
  SERVER_SUITES,
  TRIP_STEPS,
} from "./wave1-acceptance.js";
import spec from "../packages/db/seed/spec-features.json";
import { validateSpecData } from "../packages/db/seed/programme.js";

const lane = {
  SP_LANE: "sp377",
  DATABASE_URL: "postgres://test:unused@localhost/sunpride_lane_sp377",
  SP_TEST_PORT: "5040",
};
test("offline acceptance preparation refuses production, cross-lane templates and unreserved ports", () => {
  expect(proofEnvironment(lane).PORT).toBe("5040");
  for (const patch of [
    { DATABASE_URL: "postgres://test:unused@localhost/sunpride" },
    { DATABASE_URL: "postgres://test:unused@localhost/sunpride_lane_other" },
    { DATABASE_URL: "invalid" },
    { SP_LANE: undefined },
    { SP_TEST_PORT: "4310" },
    { SP_TEST_PORT: "5010" },
    { SP_TEST_PORT: "5039" },
    { SP_TEST_PORT: "5050" },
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
  for (const name of SERVER_SUITES)
    expect(
      await Bun.file(
        new URL(`../apps/api/test/${name}`, import.meta.url),
      ).exists(),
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
