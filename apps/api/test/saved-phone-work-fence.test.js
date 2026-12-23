import { test, expect } from "bun:test";
import { savedPhoneIdentity } from "../src/core/saved-phone-work.js";

// Unit checks for the development fence only, not saved-work acceptance proof.
for (const setting of [undefined, "", "0", "true"])
  test(`SP-0419 recovery refuses without the exact opt-in (${String(setting)})`, async () => {
    let reads = 0;
    const ctx = /** @type {any} */ ({
      env: { SP419_RECOVERY_PROOF_ONLY: setting },
      db: () => {
        reads++;
        throw new Error("The default path must not load a saved identity");
      },
    });
    await expect(savedPhoneIdentity(ctx)).rejects.toMatchObject({
      status: 401,
      code: "unauthenticated",
    });
    expect(reads).toBe(0);
  });

for (const name of [
  "sunpride",
  "sunpride_lane_sp418",
  "sunpride_lane_sp419_extra",
  "sunpride_lane_sp419_t123",
  "sunpride_lane_sp419_tabcdef123456_extra",
])
  test(`SP-0419 exact opt-in cannot enable recovery in ${name}`, async () => {
    let reads = 0;
    const ctx = /** @type {any} */ ({
      env: { SP419_RECOVERY_PROOF_ONLY: "1" },
      db: (/** @type {TemplateStringsArray} */ query) => {
        reads++;
        expect(query.join("")).toBe("select current_database() as name");
        return [{ name }];
      },
    });
    await expect(savedPhoneIdentity(ctx)).rejects.toMatchObject({
      status: 401,
      code: "unauthenticated",
    });
    expect(reads).toBe(1);
  });
