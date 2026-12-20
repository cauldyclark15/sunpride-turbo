import { expect, test } from "bun:test";
import { FIELDS, validateCustomer, validateEnrollment } from "../src/index.js";

for (const level of /** @type {const} */ (["field", "complete"])) {
  test(`SP-0384 ${level}: names alone need no location or other answers`, () => {
    const input = {
      registeredName: "SAMPLE name-only shop",
      customerName: "SAMPLE Owner",
    };
    const result = validateCustomer(input, { level, lists: [] });
    expect(result.errors).toEqual([]);
    expect(result.value.latitude).toBeNull();
    expect(result.value.longitude).toBeNull();
    expect(result.value.mobileNo).toBeNull();
    expect(result.value.taxClassificationCode).toBeNull();
    expect(result.value.countryCode).toBeNull();
    expect(result.value.shipTos).toEqual([]);
  });
}
test("SP-0384 only name fields carry required marks; old additional requirements cannot block", () => {
  expect(FIELDS.filter((f) => f.required).map((f) => f.key)).toEqual([
    "registeredName",
    "customerName",
  ]);
  expect(
    validateEnrollment(
      [
        {
          key: "cf_" + "0".repeat(32),
          label: "Extra",
          kind: "text",
          choices: [],
          requiredChannels: ["41"],
          requiredTypes: ["Sole"],
        },
      ],
      {},
      { distributionChannelCode: "41", typeOfBusiness: "Sole" },
    ).errors,
  ).toEqual([]);
  expect(
    validateCustomer({}, { lists: [] }).errors.map((e) => e.field),
  ).toEqual(["registeredName", "customerName"]);
});
