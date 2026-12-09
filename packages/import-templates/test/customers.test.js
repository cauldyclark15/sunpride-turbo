// SP-0170 customer template parity with Sunpride's own workbook, the .xlsx/.csv readers, the
// dropdown/PSGC resolution and the update rule — the shared code the web app and API both run.
import { describe, expect, test } from "bun:test";
import ExcelJS from "exceljs";
import { FIELDS } from "@sunpride/customer-master";
import {
  CLIENT_REMARKS,
  CUSTOMER_COLUMNS,
  CUSTOMER_HEADERS,
  EXAMPLE,
  LIST_FIRST_ROW,
  customerTemplateCsv,
  geoLookup,
  listSheets,
  mapHeader,
  parseCustomerCsv,
  parseCustomerFile,
  resolveOption,
  validateCustomerRows,
  writerInput,
} from "../src/customers.js";
import {
  buildCustomerTemplateWorkbook,
  cellText,
  customerTemplateXlsx,
} from "../src/customers-xlsx.js";
import { referenceIndex } from "@sunpride/customer-master";

const root = new URL("../../../", import.meta.url).pathname;
const CLIENT_XLSX = `${root}docs/requirements/client-customer-information-template-2026-11-10.xlsx`;
const CLIENT_JSON = `${root}packages/db/reference/sunpride-customer-master-2026-11-10.json`;

/** The client's workbook, opened once. */
const client = new ExcelJS.Workbook();
await client.xlsx.readFile(CLIENT_XLSX);
/** Flatten the client JSON exactly as packages/db does for customer_reference_values. */
const { referenceRows } = await import(
  `${root}packages/db/src/customer-reference.js`
);
const REFERENCE = referenceRows(JSON.parse(await Bun.file(CLIENT_JSON).text()));

/** @param {ExcelJS.Worksheet} ws @param {number} from */
function grid(ws, from = 1) {
  /** @type {string[][]} */ const out = [];
  ws.eachRow((row, n) => {
    if (n < from) return;
    const values = /** @type {any[]} */ (row.values);
    out.push(values.slice(1).map((v) => cellText(v).trim()));
  });
  return out;
}

test("SP-0317 customer price-list code is an optional exact-text office extension", async () => {
  const oldHeaders = CUSTOMER_HEADERS.filter((h) => h !== "Price list code");
  expect(mapHeader([...oldHeaders]).missing).toEqual([]);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Customers");
  ws.addRow([...CUSTOMER_HEADERS]);
  ws.addRow(
    CUSTOMER_COLUMNS.map((c) =>
      c.id === "priceListCode" ? "0007" : (EXAMPLE[c.id] ?? ""),
    ),
  );
  const parsed = await parseCustomerFile(
    "sample.xlsx",
    new Uint8Array(await wb.xlsx.writeBuffer()),
  );
  expect(parsed.fileErrors).toEqual([]);
  expect(parsed.rows[0].values.priceListCode).toBe("0007");
  const checked = validateCustomerRows(parsed.rows, referenceIndex(REFERENCE));
  const item = checked.items.get(parsed.rows[0].rowNumber);
  if (!item) throw new Error("Sample customer row missing");
  expect(item.customer.priceListCode).toBe("0007");
  expect(
    writerInput(item, parsed.rows[0], referenceIndex(REFERENCE), {})
      .priceListCode,
  ).toBe("0007");
});

describe("SP-0170 template = the client's Customer Information template", () => {
  test("Customer Code + every source field, with optional Street 1 (SP-0255)", () => {
    const sections = new Set([
      "Customer General Information",
      "Customer Location",
      "Customer Assignment",
      "Payment Arrangement",
      "Delivery Arrangement",
      "ADP Specific",
    ]);
    /** @type {{label:string,required:boolean,remark:string}[]} */
    const sheet = [];
    for (const r of grid(
      /** @type {any} */ (client.getWorksheet("source")),
      2,
    )) {
      const [label, req, remark] = r;
      if (!label || sections.has(label)) continue;
      // SP-0220: the separate Customer Address column was removed (client decision).
      if (label === "Customer Address") continue;
      // SP-0255 restores optional Street 1; Postal Code is also optional.
      sheet.push({
        label,
        required: !["Street 1", "Postal Code"].includes(label) && req === "Y",
        remark: remark ?? "",
      });
    }
    expect(sheet.length).toBe(50);
    expect(CUSTOMER_HEADERS).not.toContain("Customer Address");
    expect(CUSTOMER_HEADERS[0]).toBe("Customer Code");
    expect(
      CUSTOMER_COLUMNS.filter((c) => c.section !== "Office pricing")
        .slice(1, -1)
        .map((c) => ({
          label: c.label,
          required: c.required,
          remark: c.remark,
        })),
    ).toEqual(sheet);
    expect(CLIENT_REMARKS.length).toBe(FIELDS.length);
  });
  test("first ship-to inline after Delivering Plant; ADP Specific block last", () => {
    const labels = [...CUSTOMER_HEADERS];
    const plant = labels.indexOf("Delivering Plant");
    expect(labels.slice(plant + 1, plant + 6)).toEqual([
      "Ship-to Party",
      "Ship-to Address",
      "Contact Person",
      "Mobile No.",
      "Email Address",
    ]);
    expect(
      CUSTOMER_COLUMNS.filter((c) => c.section !== "Office pricing")
        .slice(-14, -1)
        .every((c) => c.when === "adp"),
    ).toBe(true);
  });
  test("every list sheet equals the reference rows, with the client's tab names and headings", async () => {
    const sheets = listSheets(REFERENCE);
    const clientTabs = client.worksheets.map((w) => w.name).slice(1);
    expect(sheets.map((s) => s.name)).toEqual(clientTabs);
    /** @param {string} list */
    const codes = (list) =>
      REFERENCE.filter((/** @type {any} */ r) => r.list === list).map(
        (/** @type {any} */ r) => `${r.code}|${r.name}`,
      );
    /** @param {string} name */
    const sheet = (name) =>
      /** @type {import("../src/customers.js").ListSheet} */ (
        sheets.find((s) => s.name === name)
      );
    const pair = (/** @type {string} */ name, a = 0, b = 1) =>
      sheet(name).rows.map((r) => `${r[a]}|${r[b]}`);
    expect(pair("Sales Organization")).toEqual(codes("sales_organization"));
    expect(pair("Customer Groups")).toEqual(codes("customer_group"));
    expect(pair("Distribution Channel", 2, 3)).toEqual(
      codes("distribution_channel"),
    );
    expect(pair("Sales Office", 2, 3)).toEqual(codes("sales_office"));
    expect(pair("Delivering Plant", 2, 3)).toEqual(codes("delivering_plant"));
    expect(pair("Payment Terms")).toEqual(codes("payment_terms"));
    expect(pair("Tax Class")).toEqual(codes("tax_classification"));
    expect(pair("Pricing Procedure")).toEqual(codes("pricing_procedure"));
    expect(sheet("Type of Business").rows.map((r) => r[0])).toEqual(
      REFERENCE.filter(
        (/** @type {any} */ r) => r.list === "type_of_business",
      ).map((/** @type {any} */ r) => r.name),
    );
    expect(sheet("List of Agents").rows).toEqual([]);
    // Chain: every (org, channel, Grp1, Grp2) of the client's tab.
    const chain = sheet("Cust. Grp. 1&2").rows.filter((r) => r[2]);
    const json = JSON.parse(await Bun.file(CLIENT_JSON).text());
    expect(chain.length).toBe(
      json.customer_group_chain.filter((/** @type {any} */ c) => c.group1)
        .length,
    );
    expect(chain[0]?.slice(0, 4)).toEqual([
      "SFI (1000)",
      "Key Accounts (10)",
      "Key Accounts 1 (KAS1)",
      "Key Accts. National (KAN)",
    ]);
    // Same codes as the client's own tabs (codes are text: "0002", "ZC03").
    const terms = grid(
      /** @type {any} */ (client.getWorksheet("Payment Terms")),
      3,
    ).map((r) => r[0]);
    expect(sheet("Payment Terms").rows.map((r) => r[0])).toEqual(terms);
  });
  test("the .xlsx: Instructions, Customers (required marked, remarks as comments, dropdowns), list sheets", async () => {
    const bytes = await customerTemplateXlsx(REFERENCE);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(/** @type {any} */ (bytes));
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      "Instructions",
      "Customers",
      ...client.worksheets.map((w) => w.name).slice(1),
    ]);
    const ws = /** @type {ExcelJS.Worksheet} */ (wb.getWorksheet("Customers"));
    expect(grid(ws)[0]).toEqual([...CUSTOMER_HEADERS]);
    const reg = ws.getCell(1, 2);
    expect(reg.font?.bold).toBe(true);
    expect(JSON.stringify(reg.note)).toContain("Sunpride remark: manual input");
    expect(ws.getCell(1, 3).font?.bold).toBeFalsy(); // Trade Name optional
    const grp2 = ws.getCell(1, CUSTOMER_HEADERS.indexOf("Customer Grp 2") + 1);
    expect(JSON.stringify(grp2.note)).toContain(
      "Required when the chosen Customer Grp 1",
    );
    // Dropdowns point at the list sheets.
    const model = /** @type {any} */ (
      buildCustomerTemplateWorkbook(REFERENCE).getWorksheet("Customers")
    ).dataValidations.model;
    const col = (/** @type {string} */ label) =>
      String.fromCharCode(65 + CUSTOMER_HEADERS.indexOf(label));
    expect(
      model[`${col("Tax Classification")}2:${col("Tax Classification")}5001`]
        .formulae[0],
    ).toBe(`'Tax Class'!$C$${LIST_FIRST_ROW}:$C$${LIST_FIRST_ROW + 4}`);
    // 12 client list columns plus the office visit-frequency choices.
    expect(Object.keys(model).length).toBe(13);
    const tab = /** @type {ExcelJS.Worksheet} */ (
      wb.getWorksheet("Payment Terms")
    );
    expect(tab.getCell(LIST_FIRST_ROW, 3).value).toBe(
      "Cash upon delivery (ZC03)",
    );
    // The template reads back as a valid empty template.
    const parsed = await parseCustomerFile("t.xlsx", bytes);
    expect(parsed.header).toEqual([...CUSTOMER_HEADERS]);
    expect(parsed.fileErrors.map((e) => e.code)).toEqual(["empty_file"]);
  });
});

describe("SP-0223 visit frequency in customer uploads", () => {
  test("keeps old templates compatible and normalizes the office requirement", () => {
    expect(mapHeader(CUSTOMER_HEADERS.slice(0, -1)).missing).toEqual([]);
    const row = {
      rowNumber: 2,
      values: { ...EXAMPLE, visitFrequency: "  4 times a month  " },
    };
    const checked = validateCustomerRows([row], REFERENCE);
    expect(checked.errors).toEqual([]);
    const item = checked.items.get(2);
    if (!item) throw new Error("Expected a parsed customer row");
    expect(item.customer.visitFrequency).toBe("4 times a month");
    expect(
      writerInput(item, row, referenceIndex(REFERENCE), { shipTos: [] })
        .visitFrequency,
    ).toBe("4 times a month");
    const blank = { rowNumber: 2, values: { ...EXAMPLE, visitFrequency: "" } };
    const empty = validateCustomerRows([blank], REFERENCE).items.get(2);
    if (!empty) throw new Error("Expected a parsed blank-frequency row");
    expect(
      writerInput(empty, blank, referenceIndex(REFERENCE), { shipTos: [] }),
    ).not.toHaveProperty("visitFrequency");
    const invalid = validateCustomerRows(
      [
        {
          rowNumber: 2,
          values: { ...EXAMPLE, visitFrequency: "0 times a month" },
        },
      ],
      REFERENCE,
    );
    expect(invalid.errors).toEqual([
      expect.objectContaining({
        column: "visitFrequency",
        code: "invalid_visit_frequency",
      }),
    ]);
  });
  test("an actual workbook round-trips an exact monthly frequency", async () => {
    const wb = buildCustomerTemplateWorkbook(REFERENCE);
    const ws = wb.getWorksheet("Customers");
    if (!ws) throw new Error("Expected Customers sheet");
    for (const [i, col] of CUSTOMER_COLUMNS.entries())
      ws.getCell(2, i + 1).value =
        col.id === "visitFrequency"
          ? "7 times a month"
          : (EXAMPLE[col.id] ?? "");
    const parsed = await parseCustomerFile(
      "frequency.xlsx",
      new Uint8Array(await wb.xlsx.writeBuffer()),
    );
    expect(parsed.fileErrors).toEqual([]);
    const checked = validateCustomerRows(parsed.rows, REFERENCE);
    expect(checked.errors).toEqual([]);
    expect(checked.items.get(2)?.customer.visitFrequency).toBe(
      "7 times a month",
    );
  });
});

describe("SP-0170 reading files", () => {
  test("CSV: BOM, quotes, CRLF; repeated labels map by occurrence; column order may differ", () => {
    const header = [...CUSTOMER_HEADERS];
    const { ids } = mapHeader(header);
    expect(ids.filter((x) => x === "mobileNo").length).toBe(1);
    expect(ids).toContain("shipTo.mobileNo");
    const reordered = [header[3], ...header.slice(0, 3), ...header.slice(4)];
    expect(mapHeader(/** @type {string[]} */ (reordered)).missing).toEqual([]);
    const line = CUSTOMER_COLUMNS.map((c) => {
      const v = EXAMPLE[c.id] ?? "";
      return /[",]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
    }).join(",");
    const parsed = parseCustomerCsv(`${customerTemplateCsv()}${line}\r\n\r\n`);
    expect(parsed.fileErrors).toEqual([]);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.values.customerAddress).toBeUndefined();
    expect(parsed.rows[0]?.values.street1).toBe(EXAMPLE.street1);
  });
  test("SP-0220 older files with a Customer Address column still read; the column is ignored", () => {
    const header = [...CUSTOMER_HEADERS, "Customer Address *"];
    const { ids, missing, unknown } = mapHeader(header);
    expect(missing).toEqual([]);
    expect(unknown).toEqual([]);
    expect(ids.at(-1)).toBeNull();
  });
  test("missing / unknown columns are listed", () => {
    const parsed = parseCustomerCsv(
      `${CUSTOMER_HEADERS.filter((h) => h !== "Region").join(",")},Area\r\n`,
    );
    expect(parsed.fileErrors[0]?.code).toBe("header_mismatch");
    expect(parsed.fileErrors[0]?.message).toContain("missing columns: Region");
    expect(parsed.fileErrors[0]?.message).toContain("unknown columns: Area");
    const noShip = parseCustomerCsv(
      `${CUSTOMER_HEADERS.slice(0, CUSTOMER_HEADERS.indexOf("Delivering Plant") + 2).join(",")}\r\n`,
    );
    expect(noShip.fileErrors[0]?.message).toContain(
      "Mobile No. (Delivery Arrangement)",
    );
  });
  test("xlsx: numbers that lost leading zeros, rich text and a renamed sheet still read", async () => {
    const wb = buildCustomerTemplateWorkbook(REFERENCE);
    const ws = /** @type {ExcelJS.Worksheet} */ (wb.getWorksheet("Customers"));
    CUSTOMER_COLUMNS.forEach((c, i) => {
      ws.getCell(2, i + 1).value = EXAMPLE[c.id] ?? null;
    });
    const at = (/** @type {string} */ id) =>
      CUSTOMER_COLUMNS.findIndex((c) => c.id === id) + 1;
    ws.getCell(2, at("mobileNo")).value = 9171234567;
    ws.getCell(2, at("paymentTermsCode")).value = 3; // "0003" typed as a number
    ws.getCell(2, at("registeredName")).value = {
      richText: [{ text: "Tindahan ni " }, { text: "Aling Rosa Inc." }],
    };
    ws.name = "My customers";
    const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const parsed = await parseCustomerFile("mine.xlsx", bytes);
    expect(parsed.fileErrors).toEqual([]);
    const { errors, items } = validateCustomerRows(parsed.rows, REFERENCE);
    expect(errors).toEqual([]);
    const c = /** @type {any} */ (items.get(2)).customer;
    expect(c.mobileNo).toBe("09171234567");
    expect(c.paymentTermsCode).toBe("0003");
    expect(c.registeredName).toBe("Tindahan ni Aling Rosa Inc.");
  });
  test("not an xlsx/csv, or a broken xlsx, is a clear file error", async () => {
    expect(
      (await parseCustomerFile("a.pdf", new Uint8Array())).fileErrors[0]?.code,
    ).toBe("unreadable_file");
    expect(
      (await parseCustomerFile("a.xlsx", new Uint8Array([1, 2, 3])))
        .fileErrors[0]?.code,
    ).toBe("unreadable_file");
  });
});

describe("SP-0170 values", () => {
  const index = referenceIndex(REFERENCE);
  test("dropdown cells accept 'Description (Code)', the code or the description", () => {
    const all = index.all("payment_terms");
    for (const t of ["Due in 7 days (0003)", "0003", "3", "due in 7 DAYS"])
      expect(resolveOption(t, all, all).code).toBe("0003");
    expect(resolveOption("Weekly", all, all).code).toBe("Weekly");
    // Dependent: the same description under another parent still resolves for the rules.
    const ari = index.options("distribution_channel", { salesOrgCode: "2000" });
    expect(
      resolveOption("General Trade", ari, index.all("distribution_channel"))
        .code,
    ).toBe("30");
  });
  test("PSGC names (case/accents/'City of') or codes", () => {
    const geo = geoLookup({
      regions: [{ code: "1300000000", name: "National Capital Region (NCR)" }],
      provinces: [
        {
          code: "1307500000",
          name: "NCR, Fourth District",
          regionCode: "1300000000",
        },
      ],
      municipalities: [
        {
          code: "1307501000",
          name: "City of Las Piñas",
          provinceCode: "1307500000",
          regionCode: "1300000000",
        },
      ],
      barangays: [
        {
          code: "1307501001",
          name: "Almanza Uno",
          municipalityCode: "1307501000",
        },
      ],
      postalCodes: new Map([["1307501000", ["1740"]]]),
    });
    const g = geo.resolve({
      regionCode: "ncr",
      provinceCode: "1307500000",
      municipalityCode: "las pinas city",
      barangayCode: "ALMANZA UNO",
    });
    expect(g.region?.code).toBe("1300000000");
    expect(g.municipality?.code).toBe("1307501000");
    expect(g.barangay?.code).toBe("1307501001");
    expect(g.postalCodes).toEqual(["1740"]);
    expect(geo.resolve({ regionCode: "307500000" }).region).toBeNull();
  });
  test("conditional required: Grp 1/2 by the chain, ADP only for channel 40", () => {
    /** @param {Record<string,string>} over */
    const check = (over) =>
      validateCustomerRows(
        [{ rowNumber: 2, values: { ...EXAMPLE, ...over } }],
        index,
      ).errors.map((e) => `${e.label}:${e.code}`);
    expect(check({ customerGroup1Code: "" })).toEqual([
      "Customer Grp 1:required",
      "Customer Grp 2:choose_parent_first",
    ]);
    expect(
      check({
        distributionChannelCode: "Food Service (20)",
        customerGroup1Code: "Restaurant (FRT)",
        customerGroup2Code: "",
      }),
    ).toEqual([]);
    expect(
      check({
        distributionChannelCode: "Food Service (20)",
        customerGroup1Code: "FRT",
      }),
    ).toEqual(["Customer Grp 2:not_applicable"]);
    expect(
      check({
        distributionChannelCode: "Services (50)",
        customerGroup1Code: "",
        customerGroup2Code: "",
      }),
    ).toEqual([]);
    const adp = check({
      distributionChannelCode: "40",
      customerGroup1Code: "ADP",
      customerGroup2Code: "DGS",
    });
    expect(adp.length).toBe(13);
    expect(adp.every((x) => x.endsWith(":required"))).toBe(true);
    expect(check({ salesOrgCode: "2000" })).toEqual(
      expect.arrayContaining([
        "Sales Office:not_for_sales_org",
        "Distribution Channel:not_for_sales_org",
        "Delivering Plant:not_for_sales_org",
      ]),
    );
  });
  test("SP-0260 upload guidance and validation accept 3 to 5-digit TIN branches", () => {
    expect(CUSTOMER_COLUMNS.find((c) => c.key === "tin")?.hint).toContain(
      "3 to 5-digit branch code",
    );
    for (const tin of [
      "001-002-003",
      "001-002-003-001",
      "001-002-003-0012",
      "0010020030012",
      "001-002-003-00123",
      "00100200300123",
    ]) {
      const r = validateCustomerRows(
        [{ rowNumber: 2, values: { ...EXAMPLE, tin } }],
        index,
      );
      expect(r.errors).toEqual([]);
      // The upload keeps the entered text; the canonical writer formats it on save.
      expect(r.items.get(2)?.customer.tin).toBe(tin);
    }
  });
  test("SP-0255 marks Street 1 optional and accepts blank uploads", () => {
    expect(CUSTOMER_COLUMNS.find((c) => c.key === "street1")?.required).toBe(
      false,
    );
    for (const street1 of ["", " \t "]) {
      const r = validateCustomerRows(
        [{ rowNumber: 2, values: { ...EXAMPLE, street1 } }],
        index,
      );
      expect(r.errors).toEqual([]);
    }
    expect(
      validateCustomerRows([{ rowNumber: 2, values: { ...EXAMPLE } }], index)
        .errors,
    ).toEqual([]);
  });
  test("SP-0220 accepts address punctuation without changing the uploaded addresses", () => {
    for (const address of [
      "Blk 5, Lot 3. Brgy. Guadalupe",
      "#5-A / Lot 3. Brgy. Guadalupe, Cebu",
    ]) {
      const row = {
        rowNumber: 2,
        values: {
          ...EXAMPLE,
          street1: address,
          customerAddress: address,
          "shipTo.shipToAddress": address,
        },
      };
      const result = validateCustomerRows([row], index);
      expect(result.errors).toEqual([]);
      const item = result.items.get(2);
      expect(item).toBeDefined();
      if (!item) throw new Error("Expected a valid address row");
      const input = writerInput(item, row, index, null);
      expect(input).toMatchObject({ street1: address });
      // SP-0220: the server builds Customer Address from Street 1 and the location.
      expect(input.customerAddress).toBeUndefined();
      expect(input.shipTos[0].shipToAddress).toBe(address);
    }
  });
  test("updates send only filled cells; the first ship-to keeps blank cells, others stay", () => {
    const row = {
      rowNumber: 2,
      values: {
        ...EXAMPLE,
        tradeName: "",
        creditLimit: "",
        "shipTo.email": "",
      },
    };
    const { items } = validateCustomerRows([row], index);
    const item = /** @type {any} */ (items.get(2));
    const input = writerInput(item, row, index, {
      shipTos: [
        { shipToParty: "Old", email: "old@x.ph", contactPerson: "Old" },
        { shipToParty: "Second", email: "s@x.ph" },
      ],
    });
    expect("tradeName" in input).toBe(false);
    expect("creditLimit" in input).toBe(false);
    expect(input.customerName).toBe("Aling Rosa Store");
    expect(input.shipTos[0]).toMatchObject({
      shipToParty: "Aling Rosa Store",
      email: "old@x.ph",
      contactPerson: "Rosa Dela Cruz",
    });
    expect(input.shipTos[1]).toMatchObject({ shipToParty: "Second" });
    expect(writerInput(item, row, index, null).tradeName).toBeNull();
  });
});

describe("Customer Enrollment Form layout (client's own Template tab)", () => {
  // Row 1 = section titles, row 2 = labels with blank separator columns, no Customer Code,
  // Longitude and Latitude as two columns — exactly as in Sunpride's Customer_Enrollment.xlsx.
  const SECTIONS = [
    " A. Customer General Information",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    " B. Customer Location",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    " C. Customer Assignment",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    " D. Payment Arrangement ",
    "",
    "",
    "",
    " E. Delivery Arrangement",
    "",
    "",
    "",
    "",
    "",
    "",
    "  F.  ADP Specific",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
    "",
  ];
  const LABELS = [
    "",
    "Registered Name",
    "Trade Name",
    "Customer Name",
    "Customer Address",
    "Email Address",
    "Mobile No.",
    "Tel. No.",
    "TIN number",
    "Tax Classification",
    "",
    "Country",
    "Region",
    "Province",
    "Municipality",
    "Barangay",
    "House No.",
    "Street 1",
    "Street 2",
    "Floor",
    "Room No. / Stall No.",
    "Postal Code",
    "Longitude",
    "Latitude",
    "",
    "Sales Organization",
    "Sales Office",
    "Distribution Channel",
    "Customer Grp 1",
    "Customer Grp 2",
    "Customer Group",
    "Type of Business",
    "Sales Partner",
    "",
    "Terms of payment",
    "Credit Limit",
    "Customer Pricing Procedure",
    "",
    "Delivering Plant",
    "Ship-to Party",
    "Ship-to Address",
    "Contact Person ",
    "Mobile No.",
    "Email Address",
    "",
    "Distributor Code",
    "Distributor Name",
    "Distributor Customer Code",
    "Distribution Mode",
    "Sub-Distributor Code",
    "Sub-Distributor Name",
    "Distributor Salesman",
    "Distributor Salesman Code",
    "Truck Serving",
    "Truck Code",
    "Distributor Hub",
    "Cluster #",
    "Cluster Name",
  ];
  /** Values by label occurrence from the template example. */
  function exampleRow() {
    /** @type {Map<string, number>} */ const seen = new Map();
    return LABELS.map((label) => {
      const k = label.trim();
      if (!k) return "";
      if (k === "Latitude") return "10.3312";
      if (k === "Longitude") return "123.9056";
      const n = seen.get(k) ?? 0;
      seen.set(k, n + 1);
      const col = CUSTOMER_COLUMNS.filter((c) => c.label === k)[n];
      return col ? (EXAMPLE[col.id] ?? "") : "";
    });
  }
  test("xlsx 'Template' sheet with section titles reads with no header errors", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("source").addRow(["FIELD NAME", "REQUIRED", "Remarks"]);
    const ws = wb.addWorksheet("Template");
    ws.addRow(SECTIONS);
    ws.addRow(LABELS);
    ws.addRow(exampleRow());
    const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const parsed = await parseCustomerFile("Customer_Enrollment.xlsx", bytes);
    expect(parsed.fileErrors).toEqual([]);
    expect(parsed.rows).toHaveLength(1);
    const row = /** @type {any} */ (parsed.rows[0]);
    expect(row.rowNumber).toBe(3);
    expect(row.values.coordinates).toBe("10.3312, 123.9056");
    expect(row.values.clusterName).toBe(EXAMPLE.clusterName ?? "");
    expect(row.values["shipTo.contactPerson"]).toBe(
      EXAMPLE["shipTo.contactPerson"] ?? "",
    );
    const { errors, items } = validateCustomerRows(parsed.rows, REFERENCE);
    expect(errors).toEqual([]);
    const item = /** @type {any} */ (items.get(3));
    expect(item.code).toBe("");
    expect(item.customer.latitude).toBe(10.3312);
    expect(item.customer.longitude).toBe(123.9056);
  });
  test("Customer Code is optional: blank = new customer numbered automatically", () => {
    const { missing } = mapHeader(LABELS);
    expect(missing).toEqual([]);
    const half = mapHeader(LABELS.filter((l) => l !== "Latitude"));
    expect(half.missing).toContain(
      "Geographical Coordinates (or Latitude and Longitude)",
    );
  });
});
