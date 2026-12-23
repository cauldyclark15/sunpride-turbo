import { describe, expect, it } from "vitest";
import { officeCountLines } from "./office-count";
import type { OfficeAuditLine } from "./office-week";

const line: OfficeAuditLine = {
  productId: "sample",
  name: "Sample packs",
  code: "SAMPLE",
  quantityScale: "1000",
  uom: "KG",
  loadedBase: 10000,
  soldBase: 2000,
  returnedBase: 0,
  salesmanBase: 8000,
};
describe("office count with stock left on the van (SP-0383)", () => {
  it("separates a total checker count from stock left without counting it twice", () => {
    expect(
      officeCountLines(
        [line],
        { sample: "8" },
        { sample: "3.25" },
        { sample: "Sample carry-over" },
      ),
    ).toEqual([
      {
        productId: "sample",
        countedBase: 4750,
        remainingBase: 3250,
        unsoldBase: 0,
        damagedBase: 0,
        expiredBase: 0,
        customerReturnsBase: 0,
        empties: 0,
        reason: "Sample carry-over",
      },
    ]);
  });
  it("retains an existing reason and remainder on an unchanged resave", () => {
    const saved = { ...line, remainingBase: 8000, reason: "Sample held stock" };
    expect(
      officeCountLines([saved], { sample: "8" }, { sample: "8" }, {})[0],
    ).toMatchObject({
      countedBase: 0,
      remainingBase: 8000,
      reason: saved.reason,
    });
  });
  it("does not require a new reason for an ordinary fully unloaded count", () => {
    expect(officeCountLines([line], { sample: "8" }, {}, {})[0]).toMatchObject({
      countedBase: 8000,
      remainingBase: 0,
      reason: "",
    });
  });
  it("preserves an explicit zero and a shortage instead of forcing the count to expected", () => {
    expect(
      officeCountLines([line], { sample: "0" }, {}, {})[0]!.countedBase,
    ).toBe(0);
    expect(
      officeCountLines([line], { sample: "7.999" }, { sample: "3" }, {})[0],
    ).toMatchObject({ countedBase: 4999, remainingBase: 3000 });
  });
  it.each(["", "no", "-1", "0.0001"])(
    "keeps invalid total %s out of the count request",
    (count) => {
      expect(() =>
        officeCountLines([line], { sample: count }, {}, {}),
      ).toThrow();
    },
  );
  it.each(["no", "-1", "0.0001", "9"])(
    "does not turn invalid remainder %s into returned stock",
    (left) => {
      expect(() =>
        officeCountLines([line], { sample: "8" }, { sample: left }, {}),
      ).toThrow();
    },
  );
});
