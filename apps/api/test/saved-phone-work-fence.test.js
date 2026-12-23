import { test, expect } from "bun:test";
import { savedPhoneIdentity } from "../src/core/saved-phone-work.js";

// The private experiment fence was retired only after the H10 before/after
// withdrawal proof passed. Identity remains narrowly bound, never a bearer grant.
for (const deviceId of [undefined, "", "not-a-uuid", 123, {}])
  test(`SP-0419 recovery refuses malformed phone identity (${String(deviceId)})`, async () => {
    let reads = 0;
    const ctx = /** @type {any} */ ({
      env: {},
      body: { deviceId, app: "field-android" },
      db: () => {
        reads++;
        throw new Error("Malformed identity must not reach storage");
      },
    });
    await expect(savedPhoneIdentity(ctx)).rejects.toMatchObject({
      status: 401,
      code: "unauthenticated",
    });
    expect(reads).toBe(0);
  });

const deviceId = "01234567-89ab-4cde-8f01-23456789abcd";
test("SP-0419 an unknown phone has no upload-only identity", async () => {
  const ctx = /** @type {any} */ ({
    env: {},
    body: { deviceId, app: "field-android" },
    db: () => [],
  });
  await expect(savedPhoneIdentity(ctx)).rejects.toMatchObject({
    status: 401,
    code: "unauthenticated",
  });
});
for (const app of ["van-android", "field-ios", undefined])
  test(`SP-0419 upload-only identity refuses a different app (${String(app)})`, async () => {
    let reads = 0;
    const ctx = /** @type {any} */ ({
      env: {},
      body: { deviceId, app },
      db: (/** @type {TemplateStringsArray} */ query) => {
        reads++;
        expect(query.join("")).toContain("phone_upload_cutoffs");
        return [{ app: "field-android" }];
      },
    });
    await expect(savedPhoneIdentity(ctx)).rejects.toMatchObject({
      status: 401,
      code: "unauthenticated",
    });
    expect(reads).toBe(1);
  });
