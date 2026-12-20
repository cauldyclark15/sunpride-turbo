import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { canAccessWebModule } from "../../lib/module-access";
import type { TruckWeek } from "./weekly-truck-stock-model";
vi.mock("../../lib/api", () => ({
  mutate: vi.fn(),
  useLive: vi.fn(),
  useApi: () => ({
    data: {
      id: "w1",
      number: "SAMPLE request",
      seller: "SAMPLE salesman",
      vehicle: "SAMPLE van",
      weekStart: "2026-12-21",
      status: "submitted",
      revision: 1,
      rejectionReason: null,
      canDecide: true,
      lines: [
        {
          productId: "p1",
          name: "SAMPLE beef",
          code: "A",
          uom: "PC",
          quantityScale: "1",
          requestedBase: 80,
          approvedBase: null,
          servedBase: 0,
          countedBase: null,
        },
      ],
    },
  }),
}));
import { RequestEditor, LeftoverTable } from "./stock-requests";
const week: TruckWeek = {
  salespersonProfileId: "s1",
  countedAt: null,
  reviewedAt: null,
  reviewNote: null,
  totals: {
    requestedBase: 80,
    servedBase: 0,
    shortfallBase: 80,
    soldBase: 0,
    countedBase: null,
    varianceBase: null,
    missingReasons: 0,
  },
  id: "w1",
  weekStart: "2026-12-21",
  seller: "SAMPLE salesman",
  status: "open",
  updatedAt: "v1",
  requestStatus: "approved",
  stockTransferNumber: "STR-D1-261218-0001",
  requestFacts: {
    vehicleId: "van",
    vehicle: "SAMPLE van",
    depot: "SAMPLE depot",
    priceChannel: null,
    sapOrderReference: "",
    trips: [],
  },
  requestApproval: { name: "SAMPLE approver", at: 1 },
  lines: [
    {
      productId: "p1",
      name: "SAMPLE beef",
      code: "A",
      uom: "PC",
      requestedBase: 80,
      quantityScale: "1",
      servedBase: 0,
      shortfallBase: 80,
      soldBase: 0,
      expectedLeftBase: 30,
      countedBase: null,
      varianceBase: null,
      reasonId: null,
      reasonName: null,
      note: null,
      needsReason: false,
    },
  ],
  leftoverFacts: {
    sourceWeekId: "old",
    countedAt: 1,
    lines: [
      {
        productId: "p1",
        code: "A",
        name: "SAMPLE beef",
        uom: "PC",
        quantityScale: "1",
        totalBase: 30,
        targetBase: 100,
        suggestedBase: 80,
        quantities: { unsold: 20, damaged: 5, expired: 3, customerReturns: 2 },
      },
    ],
  },
} as TruckWeek;

describe("SP-0374 stock request", () => {
  it("gives Sales encoder the request page without inventory or approval access", () => {
    expect(canAccessWebModule("stock-requests", "sales_encoder")).toBe(true);
    for (const page of [
      "admin",
      "inventory",
      "today",
      "workflows",
      "van-trips",
    ])
      expect(canAccessWebModule(page, "sales_encoder")).toBe(false);
  });
  it("shows one form with the new load and the four carried-over quantities", () => {
    const html = renderToStaticMarkup(
      <RequestEditor
        week={week}
        permissions={{ canEncode: true, canApprove: false, canManage: false }}
      />,
    );
    for (const label of [
      "Additional stock",
      "Leftover / carried over",
      "Unsold",
      "Damaged",
      "Expired",
      "Customer returns",
      "SAP SO number",
      "Save number",
      "Print form",
      week.stockTransferNumber!,
    ])
      expect(html).toContain(label);
    expect(html).not.toContain("Approve request");
    expect(html).not.toContain("Submit request");
    expect(html).toContain("format=print&amp;report=request");
  });
  it("keeps SAP preparation separate from approval and submission", () => {
    const html = renderToStaticMarkup(
      <RequestEditor
        week={{ ...week, requestStatus: "submitted" }}
        permissions={{ canEncode: true, canApprove: true, canManage: true }}
      />,
    );
    expect(html).toContain(">Approve</button>");
    expect(html).toContain("Rejection reason");
    expect(html).toContain("Approve SAMPLE beef");
    expect(html.match(/Remaining stock to pull out/g)).toHaveLength(1);
    expect(html.match(/>Print form<\/a>/g)).toHaveLength(1);
    expect(html).not.toContain("No earlier count");
    expect(html).not.toContain("Save number");
  });
  it("does not invent condition splits for older unclassified counts", () => {
    const html = renderToStaticMarkup(
      <LeftoverTable
        facts={{
          ...week.leftoverFacts!,
          lines: [{ ...week.leftoverFacts!.lines[0]!, quantities: null }],
        }}
      />,
    );
    expect(html).toContain("Unclassified");
    expect(html).toContain("30");
  });
  it("shows who prepared the saved order number", () => {
    const html = renderToStaticMarkup(
      <RequestEditor
        week={{
          ...week,
          encoderFacts: {
            name: "SAMPLE encoder",
            at: 1,
            sapOrderReference: "0000123456",
          },
        }}
        permissions={{ canEncode: true, canApprove: false, canManage: false }}
      />,
    );
    expect(html).toContain("SAMPLE encoder");
    expect(html).toContain("0000123456");
  });
});
