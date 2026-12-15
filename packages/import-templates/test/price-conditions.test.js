import { expect, test } from "bun:test";
import {
  CONDITION_HEADERS,
  CONDITION_TEMPLATE,
  CONDITION_EXAMPLES,
  conditionInput,
  parseConditionCsv,
} from "../src/price-conditions.js";
const example = parseConditionCsv(CONDITION_EXAMPLES).rows[0].values;
test("blank template has exact headings; examples cover every level and VAT basis as sample text codes", () => {
  expect(CONDITION_TEMPLATE.replace(/^\uFEFF/, "").trim()).toBe(
    CONDITION_HEADERS.join(","),
  );
  const p = parseConditionCsv(CONDITION_EXAMPLES);
  expect(p.errors).toEqual([]);
  expect(p.rows).toHaveLength(8);
  expect(
    new Set(p.rows.map((r) => `${r.values.level}:${r.values.vat_basis}`)).size,
  ).toBe(8);
  expect(
    p.rows.every((r) => conditionInput(r.values).source === "sample"),
  ).toBe(true);
});
test("money uses exact centavos, codes retain leading zeros and dates are Philippine midnight with exclusive end", () => {
  const v = conditionInput({
    ...example,
    sales_org_code: "0010",
    customer_code: "0000123",
    price_pesos: "0.29",
    effective_to: "2026-12-16",
  });
  expect(v.unitPriceCentavos).toBe(29);
  expect(v.customerCode).toBe("0000123");
  expect(v.salesOrgCode).toBe("0010");
  expect(v.effectiveFrom).toBe(Date.parse("2026-12-15T00:00:00+08:00"));
  expect(v.effectiveTo).toBe(Date.parse("2026-12-16T00:00:00+08:00"));
  for (const price of ["-1", "1e3", "1,250", "12.501", "", "1000000000000.00"])
    expect(() => conditionInput({ ...example, price_pesos: price })).toThrow();
  expect(
    conditionInput({ ...example, price_pesos: "999999999999.99" })
      .unitPriceCentavos,
  ).toBe(99999999999999);
});
test("rejects ambiguous dates, invalid basis, keys belonging to another level and unmarked sources", () => {
  /** @type {Record<string,string>[]} */
  const patches = [
    { effective_from: "15/12/2026" },
    { effective_from: "2026-02-30" },
    { effective_to: "2026-12-15" },
    { vat_basis: "tax" },
    { level: "general" },
    { price_list_code: "unexpected" },
    { customer_code: "" },
    { source: "" },
  ];
  for (const patch of patches)
    expect(() => conditionInput({ ...example, ...patch })).toThrow();
});
test("CSV handles BOM, CRLF, escaped quotes, commas and physical row numbers, and refuses malformed CSV", () => {
  const cells = CONDITION_HEADERS.map((h) => example[h]);
  cells[6] = '"SAMPLE,\n""Material"""';
  const p = parseConditionCsv(
    CONDITION_TEMPLATE +
      cells.join(",") +
      "\r\n" +
      CONDITION_HEADERS.map((h) => example[h]).join(","),
  );
  expect(p.rows.map((r) => r.rowNumber)).toEqual([2, 4]);
  expect(p.rows[0].values.material_code).toBe('SAMPLE,\n"Material"');
  for (const csv of [
    '"unclosed',
    CONDITION_TEMPLATE + '"x"bad',
    CONDITION_TEMPLATE + 'bad"quote',
  ])
    expect(parseConditionCsv(csv).errors.length).toBeGreaterThan(0);
  expect(
    parseConditionCsv(CONDITION_TEMPLATE + "too,few").errors[0].rowNumber,
  ).toBe(2);
  expect(
    parseConditionCsv(CONDITION_TEMPLATE + cells.join(",") + ",extra").errors[0]
      .rowNumber,
  ).toBe(2);
});
test("file, header and row bounds are explicit", () => {
  const line = CONDITION_HEADERS.map((h) => example[h]).join(",") + "\n";
  for (const csv of [
    "",
    CONDITION_TEMPLATE,
    CONDITION_TEMPLATE + line.repeat(101),
    "x".repeat(256 * 1024 + 1),
    CONDITION_TEMPLATE.replace("unit,", "units,") + line,
    CONDITION_TEMPLATE.replace("level,vat_basis", '"level,vat_basis"') + line,
  ])
    expect(parseConditionCsv(csv).errors.length).toBeGreaterThan(0);
  expect(
    parseConditionCsv(CONDITION_TEMPLATE + line.repeat(100)).rows,
  ).toHaveLength(100);
});
