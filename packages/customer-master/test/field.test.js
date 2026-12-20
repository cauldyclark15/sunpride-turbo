import { expect, test } from "bun:test";
import {
  CUSTOMER_FIELDS,
  FIELD_CAPTURE,
  validateCustomer,
} from "../src/index.js";
import { buildParity } from "../scripts/android-parity.js";

const fixture = await buildParity();
const sample = fixture.cases.find(
  (c) => c.name === "field complete for CDM review",
);
if (!sample) throw new Error("Missing field fixture");
/** @param {Record<string, any>} input */
const validate = (input) =>
  validateCustomer(input, {
    level: "field",
    lists: fixture.lists,
    geography: sample.geography,
  });
const formerlyRequired = [
  "registeredName",
  "customerName",
  "mobileNo",
  "taxClassificationCode",
  "countryCode",
  "salesOfficeCode",
  "paymentTermsCode",
  "pricingProcedureCode",
  "deliveringPlantCode",
  "regionCode",
  "provinceCode",
  "municipalityCode",
  "barangayCode",
  "salesOrgCode",
  "distributionChannelCode",
  "customerGroup1Code",
  "customerGroup2Code",
  "customerGroupCode",
  "typeOfBusiness",
];

test("SP-0220 field save no longer requires the separate Customer Address", () => {
  for (const blank of [undefined, null, "", " \t "])
    expect(
      validate({ ...sample.input, customerAddress: blank }).errors.map(
        (e) => e.field,
      ),
    ).not.toContain("customerAddress");
});
for (const key of formerlyRequired) {
  test(`SP-0384 missing, empty and whitespace ${key} follows name-only requirements`, () => {
    for (const blank of [undefined, null, "", " \t "]) {
      const r = validate({ ...sample.input, [key]: blank });
      const errors = r.errors.filter(
        (e) => e.field === key && e.code === "required",
      );
      expect(errors.length).toBe(
        ["registeredName", "customerName"].includes(key) ? 1 : 0,
      );
    }
  });
}
test("SP-0184 field capture covers the full sheet and uses complete-level checks", () => {
  expect(FIELD_CAPTURE).toEqual(CUSTOMER_FIELDS.map((f) => f.key));
  for (const example of fixture.cases.filter((c) => c.level === "field")) {
    const ctx = { lists: fixture.lists, geography: example.geography };
    const field = validateCustomer(example.input, { ...ctx, level: "field" });
    const complete = validateCustomer(example.input, {
      ...ctx,
      level: "complete",
    });
    expect(field).toEqual({ ...complete, level: "field" });
  }
});
test("SP-0384 location and former office fields can be collected later", () => {
  expect(validate(sample.input).errors).toEqual([]);
  expect(
    validate({ ...sample.input, latitude: null, longitude: null }).errors,
  ).toEqual([]);
  expect(FIELD_CAPTURE).toContain("taxClassificationCode");
  expect(
    fixture.cases.find((c) => c.name === "field complete without office fields")
      ?.expected.ok,
  ).toBe(true);
  expect(
    validateCustomer(sample.input, { level: "complete", lists: fixture.lists })
      .ok,
  ).toBe(true);
  expect(
    validateCustomer(
      { customerName: "Office draft" },
      { level: "draft", lists: [] },
    ).ok,
  ).toBe(true);
});
test("SP-0384 groups and ADP fields are optional for every channel", () => {
  for (const channel of ["50", "20", "40"]) {
    const c = {
      ...sample.input,
      distributionChannelCode: channel,
      customerGroup1Code: null,
      customerGroup2Code: null,
    };
    expect(validate(c).errors).toEqual([]);
  }
  const adp = fixture.cases.find((c) => c.name === "field complete ADP");
  if (!adp) throw new Error("Missing ADP fixture");
  for (const f of fixture.fields.filter((f) => f.adp))
    for (const blank of [undefined, null, "", " "])
      expect(validate({ ...adp.input, [f.key]: blank }).errors).toEqual([]);
});
test("SP-0384 delivery entries may be omitted or left blank; supplied formats still checked", () => {
  for (const shipTos of [undefined, null, [], [{}]])
    expect(validate({ ...sample.input, shipTos }).errors).toEqual([]);
  expect(
    validate({ ...sample.input, shipTos: [{ mobileNo: "123" }] }).errors,
  ).toContainEqual(
    expect.objectContaining({
      field: "shipTos[0].mobileNo",
      code: "invalid_mobile",
    }),
  );
});
