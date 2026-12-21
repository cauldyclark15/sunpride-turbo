import { afterEach, expect, it, vi } from "vitest";
import { PHASE_PRODUCTION_BUILD } from "next/constants";
import nextConfig from "../../next.config";

// Preserve the real build environment without printing any of its values.
const originalBuildId = process.env.NEXT_PUBLIC_SP_BUILD_ID;
const originalCommit = process.env.NEXT_PUBLIC_SP_COMMIT;
afterEach(() => {
  if (originalBuildId === undefined) delete process.env.NEXT_PUBLIC_SP_BUILD_ID;
  else process.env.NEXT_PUBLIC_SP_BUILD_ID = originalBuildId;
  if (originalCommit === undefined) delete process.env.NEXT_PUBLIC_SP_COMMIT;
  else process.env.NEXT_PUBLIC_SP_COMMIT = originalCommit;
  vi.unstubAllEnvs();
});

it("keeps cache and telemetry build identities public without widening Next env inlining", () => {
  const config = nextConfig(PHASE_PRODUCTION_BUILD);
  expect(config.env).toBeUndefined();
  expect(process.env.NEXT_PUBLIC_SP_COMMIT).toBeTruthy();
  expect(process.env.NEXT_PUBLIC_SP_BUILD_ID).toMatch(
    new RegExp(`^${process.env.NEXT_PUBLIC_SP_COMMIT}-[a-z0-9]+$`),
  );
});
