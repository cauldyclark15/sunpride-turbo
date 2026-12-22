import { test, expect } from "bun:test";
import { printStockRequest } from "../src/domains/truckweek/request-print.js";

const line = {
  productId: "sample-beef",
  code: "SAMPLE-BEEF",
  name: "SAMPLE beef",
  uom: "KG",
  quantityScale: "1000",
  requestedBase: 80000,
  approvedBase: 64250,
};
const request = {
  requestStatus: "approved",
  stockTransferNumber: "STR-SAMPLE-261223-0001",
  requestFacts: {
    depot: "SAMPLE depot",
    vehicle: "SAMPLE van",
    plate: "SAMPLE",
  },
  weekStart: "2026-12-28",
  seller: "SAMPLE salesman",
  requestApproval: { name: "SAMPLE CDM" },
  encoderFacts: { name: "SAMPLE encoder", sapOrderReference: "0000123456" },
  lines: [line],
  leftoverFacts: {
    countedAt: Date.parse("2026-12-19T00:00:00Z"),
    lines: [
      {
        ...line,
        totalBase: 30000,
        quantities: {
          unsold: 20000,
          damaged: 5000,
          expired: 3000,
          customerReturns: 2000,
        },
      },
    ],
  },
};

/** @param {string} html */
const additionalTable = (html) =>
  html.split("<h2>Additional stock</h2>")[1].split("</table>")[0];

test("SP-0374 approved A4 uses the approved scaled quantity and keeps leftover facts", () => {
  const html = printStockRequest(request);
  const additional = additionalTable(html);
  expect(additional).toContain("<th>Approved</th>");
  expect(additional).toContain("<td>KG</td><td>64.250</td><td>30.000</td>");
  expect(additional).not.toContain("80.000");
  expect(html).toContain(
    "<td>20.000</td><td>5.000</td><td>3.000</td><td>2.000</td><td>30.000</td>",
  );
  for (const fact of [
    request.stockTransferNumber,
    "SAMPLE CDM",
    "SAMPLE encoder",
    "0000123456",
    "A4 portrait",
    "signature",
  ])
    expect(html).toContain(fact);
});

for (const requestStatus of ["draft", "submitted", "rejected"])
  test(`SP-0374 ${requestStatus} A4 still identifies the requested quantity`, () => {
    const additional = additionalTable(
      printStockRequest({ ...request, requestStatus }),
    );
    expect(additional).toContain("<th>Requested</th>");
    expect(additional).toContain("<td>KG</td><td>80.000</td><td>30.000</td>");
    expect(additional).not.toContain("64.250");
  });

test("SP-0374 zero approval remains zero, and an increased zero-request line stays visible", () => {
  const html = printStockRequest({
    ...request,
    lines: [
      { ...line, approvedBase: 0 },
      {
        ...line,
        productId: "sample-loaf",
        code: "SAMPLE-LOAF",
        name: "SAMPLE loaf",
        quantityScale: "1",
        requestedBase: 0,
        approvedBase: 12,
      },
    ],
  });
  const additional = additionalTable(html);
  expect(additional).toContain("<td>KG</td><td>0.000</td><td>30.000</td>");
  expect(additional).toContain(
    "SAMPLE loaf</td><td>KG</td><td>12</td><td>0</td>",
  );
  expect(additional).not.toContain("80.000");
});

test("SP-0374 missing historical approved quantities are not replaced by requested quantities", () => {
  const html = printStockRequest({
    ...request,
    lines: [{ ...line, approvedBase: null }],
  });
  const additional = additionalTable(html);
  expect(additional).toContain("<td>KG</td><td>—</td><td>30.000</td>");
  expect(additional).not.toContain("80.000");
});
