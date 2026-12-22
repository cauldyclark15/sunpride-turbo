import { expect, test } from "bun:test";
import { enrollmentFields, validateEnrollment } from "../src/enrollment.js";

test("SP-0403 preserves hidden choice names without offering or accepting them on new answers", () => {
  const fields = enrollmentFields([
    {
      key: "cf_00000000000000000000000000000403",
      label: "SAMPLE size",
      kind: "choice",
      choices: ["Large"],
      hiddenChoices: ["Small"],
      requiredChannels: [],
      requiredTypes: [],
    },
  ]);
  expect(fields[0].hiddenChoices).toEqual(["Small"]);
  expect(fields[0].choices).toEqual(["Large"]);
  expect(validateEnrollment(fields, {}, {}).errors).toEqual([]);
  expect(
    validateEnrollment(fields, { [fields[0].key]: "Small" }, {}).errors,
  ).toHaveLength(1);
  expect(
    enrollmentFields([
      { ...fields[0], choices: [], hiddenChoices: ["Small", "Large"] },
    ])[0].choices,
  ).toEqual([]);
  const hidden = enrollmentFields(
    [{ ...fields[0], choices: [], hiddenChoices: [] }],
    fields,
  );
  expect(hidden[0].choices).toEqual([]);
  expect(hidden[0].hiddenChoices).toEqual(["Large", "Small"]);
  expect(() =>
    enrollmentFields([{ ...fields[0], choices: [], hiddenChoices: [] }]),
  ).toThrow();
});
