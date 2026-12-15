/** SP-0351: one CSV contract for the download and the authoritative upload. Codes stay text. */
export const CONDITION_HEADERS = [
  "level",
  "vat_basis",
  "sales_org_code",
  "distribution_channel_code",
  "customer_code",
  "price_list_code",
  "material_code",
  "plant_code",
  "unit",
  "price_pesos",
  "effective_from",
  "effective_to",
  "source",
];
export const CONDITION_FILE_LIMIT = 256 * 1024;
export const CONDITION_ROW_LIMIT = 100;
export const CONDITION_TEMPLATE =
  "\uFEFF" + CONDITION_HEADERS.join(",") + "\r\n";
export const CONDITION_EXAMPLES =
  CONDITION_TEMPLATE +
  ["inclusive", "exclusive"]
    .flatMap((vat) =>
      ["customer", "price_list", "material", "plant"].map((level) =>
        [
          level,
          vat,
          "SAMPLE-ORG",
          "SAMPLE-CHANNEL",
          level === "customer" ? "SAMPLE-CUSTOMER" : "",
          level === "price_list" ? "SAMPLE-LIST" : "",
          "SAMPLE-MATERIAL",
          level === "plant" ? "SAMPLE-PLANT" : "",
          "PC",
          "12.50",
          "2026-12-15",
          "",
          "sample",
        ].join(","),
      ),
    )
    .join("\r\n") +
  "\r\n";

/** Strict RFC-4180 reader, retaining physical line numbers even with quoted newlines.
 * @param {unknown} csv
 * @returns {{rows:{rowNumber:number,values:Record<string,string>}[],errors:{rowNumber:number,message:string}[]}}
 */
export function parseConditionCsv(csv) {
  const bad = (/** @type {string} */ message, rowNumber = 1) => ({
    rows: [],
    errors: [{ rowNumber, message }],
  });
  if (typeof csv !== "string" || !csv.trim())
    return bad("Choose a CSV file with a header and at least one price.");
  if (new TextEncoder().encode(csv).length > CONDITION_FILE_LIMIT)
    return bad("The file is too large. Use up to 100 prices and 256 KB.");
  const text = csv.replace(/^\uFEFF/, "");
  /** @type {{rowNumber:number,cells:string[]}[]} */ const records = [];
  let cells = [],
    field = "",
    quoted = false,
    closed = false,
    line = 1,
    start = 1;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === undefined)
        return bad(
          "A quoted cell is not closed. Save the file as CSV again.",
          start,
        );
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        field += ch;
        if (ch === "\n") line++;
      }
      continue;
    }
    if (ch === '"' && !field && !closed) {
      quoted = true;
      continue;
    }
    if (ch === "," || ch === "\n" || ch === "\r" || ch === undefined) {
      cells.push(field.trim());
      field = "";
      closed = false;
      if (ch === ",") continue;
      if (cells.some(Boolean)) records.push({ rowNumber: start, cells });
      cells = [];
      if (ch === "\r" && text[i + 1] === "\n") i++;
      line++;
      start = line;
      continue;
    }
    if (closed || ch === '"')
      return bad(
        "A cell has misplaced quotation marks. Save the file as CSV again.",
        start,
      );
    field += ch;
  }
  const header = records.shift();
  if (
    !header ||
    header.cells.length !== CONDITION_HEADERS.length ||
    header.cells.join(",") !== CONDITION_HEADERS.join(",")
  )
    return bad(
      "The headings do not match. Download the price conditions template and keep its columns in the same order.",
    );
  if (!records.length || records.length > CONDITION_ROW_LIMIT)
    return bad(
      "Include 1–100 prices below the headings. Split larger files before uploading.",
    );
  /** @type {{rowNumber:number,message:string}[]} */ const errors = [];
  const rows = records.map(({ rowNumber, cells }) => {
    if (cells.length !== CONDITION_HEADERS.length)
      errors.push({
        rowNumber,
        message: `Use all ${CONDITION_HEADERS.length} columns, including empty cells.`,
      });
    return {
      rowNumber,
      values: Object.fromEntries(
        CONDITION_HEADERS.map((h, i) => [h, cells[i] ?? ""]),
      ),
    };
  });
  return { rows, errors };
}

/** Convert the human spreadsheet to the existing condition writer; never guess dates or money.
 * @param {Record<string,string>} v */
export function conditionInput(v) {
  const level = {
    customer: "customer",
    price_list: "price_list",
    material: "general",
    plant: "plant",
  }[v.level];
  if (!level)
    throw new Error("Level must be customer, price_list, material or plant.");
  if (!["inclusive", "exclusive"].includes(v.vat_basis))
    throw new Error("VAT basis must be inclusive or exclusive.");
  for (const key of [
    "sales_org_code",
    "distribution_channel_code",
    "material_code",
    "unit",
  ])
    if (!v[key]) throw new Error(`Fill in ${key.replaceAll("_", " ")}.`);
  for (const [key, applies] of [
    ["customer_code", level === "customer"],
    ["price_list_code", level === "price_list"],
    ["plant_code", level === "plant"],
  ]) {
    if (applies && !v[String(key)])
      throw new Error(
        `Fill in ${String(key).replaceAll("_", " ")} for this level.`,
      );
    if (!applies && v[String(key)])
      throw new Error(
        `Leave ${String(key).replaceAll("_", " ")} empty for this level.`,
      );
  }
  if (!/^\d+(\.\d{1,2})?$/.test(v.price_pesos))
    throw new Error(
      "Enter price in pesos, such as 12.50, with no commas or currency sign and at most two decimal places.",
    );
  const [whole, fraction = ""] = v.price_pesos.split(".");
  const price = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (price > 99999999999999n)
    throw new Error(
      "The price is too large. Use at most 999999999999.99 pesos.",
    );
  const from = conditionDate(v.effective_from, "start"),
    to = v.effective_to ? conditionDate(v.effective_to, "end") : null;
  if (to !== null && to <= from)
    throw new Error(
      "End date must be after the start date; the end date is not included.",
    );
  if (!["office", "sample"].includes(v.source))
    throw new Error(
      "Source must be office for your prices or sample for example prices.",
    );
  return {
    combination: level,
    vatBasis: v.vat_basis,
    salesOrgCode: v.sales_org_code,
    distributionChannelCode: v.distribution_channel_code,
    customerCode: v.customer_code,
    priceListCode: v.price_list_code || null,
    productCode: v.material_code,
    plantCode: v.plant_code || null,
    uom: v.unit,
    unitPriceCentavos: Number(price),
    effectiveFrom: from,
    effectiveTo: to,
    source: v.source,
  };
}
/** @param {string} value @param {string} label */
function conditionDate(value, label) {
  const at = Date.parse(`${value}T00:00:00+08:00`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(at) ||
    new Date(at + 8 * 3600000).toISOString().slice(0, 10) !== value
  )
    throw new Error(
      `Use a real ${label} date in YYYY-MM-DD form, such as 2026-12-15.`,
    );
  return at;
}
