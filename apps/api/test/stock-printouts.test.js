import { expect, test } from "bun:test";
import { printReport } from "../src/domains/truckweek/weekly-print.js";
import { printAudit } from "../src/domains/truckweek/audit-print.js";
import {
  quantityText,
  quantity,
  money,
  paymentName,
} from "../src/domains/truckweek/display.js";

const line = {
  productId: "sample",
  code: "SAMPLE",
  name: "Sample packs",
  uom: "PC",
  quantityScale: "1",
  requestedBase: 12,
  approvedBase: 10,
  servedBase: 9,
  soldBase: 3,
  countedBase: 6,
  accountableBase: 3,
  accountableMinor: "75000",
  unitPriceMinor: "25000",
};
const facts = {
  seller: "Sample salesman",
  weekStart: "2026-12-21",
  cashMinor: "2400489",
  cashReceipt: {
    expectedMinor: "2400489",
    receivedMinor: "2400000",
    receivedBy: "Sample cashier",
  },
  lines: [
    {
      ...line,
      loadedBase: 9,
      salesmanBase: 6,
      checkerBase: 5,
      returnedBase: 5,
      remainingBase: 0,
      varianceBase: 1,
      reason: "Sample shortage",
    },
  ],
  remittances: [
    {
      id: "palawan",
      channel: "palawan",
      channel_other: null,
      amount_minor: "2400000",
      reference_number: "SAMPLE-PAL",
    },
    {
      id: "gcash",
      channel: "gcash",
      channel_other: null,
      amount_minor: "489",
      reference_number: "SAMPLE-GC",
    },
  ],
};
const audit = {
  locked: true,
  facts,
  basis: null,
  status: "Approved",
  amendments: [],
  remittances: [
    {
      channel: "other",
      reference_number: "LATER-NOT-SIGNED",
      amount_minor: "99999",
    },
  ],
};
const detail = {
  seller: facts.seller,
  weekStart: facts.weekStart,
  status: "reviewed",
  stockTransferNumber: "STR-SAMPLE",
  requestStatus: "approved",
  requestFacts: {
    vehicle: "Sample van",
    depot: "Sample depot",
    sapOrderReference: "   ",
    products: [],
    trips: [],
  },
  lines: [line],
  cashier: { amountMinor: "75000" },
  audit,
  loading: {
    number: "LOAD-SAMPLE",
    lines: [
      {
        productId: line.productId,
        approvedBase: 10,
        loadedBase: 9,
        confirmedBase: 8,
        checker: "Sample checker",
      },
    ],
  },
};

test("SP-0427 quantities and pesos are exact, signed, and keep missing values distinct from zero", () => {
  expect(quantityText(103)).toBe("103");
  expect(quantityText(1250, "1000")).toBe("1.25");
  expect(quantityText(-1250, "1000")).toBe("−1.25");
  expect(quantity(0, line)).toBe("0 PC");
  expect(quantity(null, line)).toBe("Not counted");
  expect(money("2400489")).toBe("₱24,004.89");
  expect(money("-1")).toBe("−₱0.01");
  expect(money("9007199254740993")).toBe("₱90,071,992,547,409.93");
  expect(money(null)).toBe("Unavailable");
  expect(money("0")).toBe("₱0.00");
  expect(paymentName("palawan")).toBe("Palawan Express");
  expect(paymentName("gcash")).toBe("GCash");
  expect(paymentName("other", " Sample centre ")).toBe("Sample centre");
});
test("SP-0427 request keeps Asked 12 beside prominent Approved 10 and preserves zero/unknown approvals", () => {
  const html = printReport(detail, "request");
  expect(html).toContain('<th>Asked</th><th class="approved">Approved</th>');
  expect(html).toContain(
    '<td>12</td><td class="approved"><strong>10</strong></td>',
  );
  expect(html).toContain("SAP SO number: Not provided");
  const zero = printReport(
    { ...detail, lines: [{ ...line, approvedBase: 0 }] },
    "request",
  );
  expect(zero).toContain("<strong>0</strong>");
  const pending = printReport(
    { ...detail, lines: [{ ...line, approvedBase: null }] },
    "request",
  );
  expect(pending).toContain("<strong>Not approved</strong>");
  expect(pending).not.toContain("<strong>12</strong>");
  const increased = printReport(
    { ...detail, lines: [{ ...line, requestedBase: 0, approvedBase: 5 }] },
    "request",
  );
  expect(increased).toContain(
    '<td>0</td><td class="approved"><strong>5</strong></td>',
  );
});
test("SP-0427 loading is about approved versus actual load, not selling or cash", () => {
  const html = printReport(detail, "loading");
  for (const text of [
    "Asked",
    "Approved",
    "Actual loaded",
    "Salesman confirmed",
    "1 PC less",
    "8 PC",
    "Sample checker",
  ])
    expect(html).toContain(text);
  expect(html).not.toMatch(
    /<th>(Sold after returns|Checker count|Stock value|Price per unit)<\/th>/,
  );
  const pending = printReport(
    {
      ...detail,
      loading: {
        ...detail.loading,
        lines: [
          { productId: line.productId, approvedBase: 0, loadedBase: null },
        ],
      },
    },
    "loading",
  );
  expect(pending).toContain("0 PC");
  expect(pending).toContain("Not loaded");
});
test("SP-0427 Saturday print uses the independent checker count instead of repeating the salesman count", () => {
  const html = printReport(detail, "count");
  for (const text of [
    "Salesman count",
    "Checker count",
    "6 PC",
    "5 PC",
    "1 PC missing",
    "Sample shortage",
  ])
    expect(html).toContain(text);
  expect(html).not.toMatch(/<th>(Asked|Price per unit|Stock value)<\/th>/);
});
test("SP-0427 cashier print separates cash from stock value and reads signed payments, not later choices", () => {
  const html = printReport(detail, "cashier");
  for (const text of [
    "₱24,004.89",
    "₱24,000.00",
    "−₱4.89",
    "₱750.00",
    "Palawan Express",
    "GCash",
    "Stock to account for",
    "not cash due",
    "Sample cashier",
  ])
    expect(html).toContain(text);
  expect(html).not.toContain("LATER-NOT-SIGNED");
  expect(html).toContain("h2,h3,h2+p{break-after:avoid}");
  expect(html).not.toMatch(
    /<th>(Asked|Approved|Load difference|Checker count)<\/th>/,
  );
});
test("SP-0427 variance print and all weekly reports avoid internal quantity/cash terms and escape stored text", () => {
  const copy = structuredClone(detail);
  const before = JSON.stringify(copy);
  for (const kind of ["request", "loading", "count", "cashier"]) {
    const html = printReport(copy, kind);
    expect(html).toContain("SAP SO number: Not provided");
    expect(html).not.toMatch(
      /numerator|legacy weekly sheet|Unit \/ scale|centavos|103 \/ 1/,
    );
  }
  expect(JSON.stringify(copy)).toBe(before);
  const html = printAudit(audit);
  for (const text of ["₱24,004.89", "Palawan Express", "GCash", "9 PC", "5 PC"])
    expect(html).toContain(text);
  expect(html).not.toMatch(/centavos|Unit \/ scale/);
  expect(html).not.toContain("LATER-NOT-SIGNED");
  const confirmed = printAudit({
    ...audit,
    facts: {
      ...facts,
      checkerSignature: {
        confirmedBy: "sample-checker",
        name: "SAMPLE checker",
        at: 1,
      },
    },
  });
  expect(confirmed).toContain("Confirmed by SAMPLE checker");
  expect(confirmed).toContain("break-inside:avoid");
  const escaped = printReport(
    {
      ...detail,
      seller: "<script>bad</script>",
      lines: [{ ...line, name: "<img src=x>" }],
    },
    "cashier",
  );
  expect(escaped).toContain("&lt;script&gt;");
  expect(escaped).toContain("&lt;img src=x&gt;");
  expect(escaped).not.toContain("<script>");
});
test("SP-0427 retains the receipt supplied by the authorized reader for older signed weeks", () => {
  const receipt = {
    expectedMinor: "2400489",
    receivedMinor: "2400000",
    receivedBy: "Sample retained cashier",
  };
  const html = printReport(
    {
      ...detail,
      audit: {
        ...audit,
        facts: { ...facts, cashReceipt: null },
        cashReceipt: receipt,
      },
    },
    "cashier",
  );
  expect(html).toContain("Sample retained cashier");
  expect(html).toContain("₱24,000.00");
  expect(html).toContain("−₱4.89");
  expect(html).not.toContain("Not received");
});

test("SP-0427 decimal units are readable on each report, including negative differences", () => {
  const scaled = {
    ...detail,
    loading: null,
    audit: null,
    lines: [
      {
        ...line,
        quantityScale: "1000",
        uom: "KG",
        requestedBase: 1250,
        approvedBase: 1000,
        servedBase: 900,
        countedBase: 1250,
        accountableBase: null,
      },
    ],
  };
  for (const kind of ["request", "loading", "count", "cashier"]) {
    const html = printReport(scaled, kind);
    expect(html).toContain(kind === "request" ? "1.25" : "0.9 KG");
    expect(html).not.toMatch(/1250 \/ 1000|Scale 1000/);
  }
});
