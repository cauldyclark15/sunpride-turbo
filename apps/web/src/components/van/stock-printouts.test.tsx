import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { RequestEditor } from "./stock-requests";
import { OfficeAuditForm, type OfficeAuditData } from "./office-week";
import { VarianceFacts, WeeklyAudit, type WeekAudit } from "./weekly-audit";
import {
  stockQuantity,
  stockDifference,
  stockCountBase,
  stockMoney,
  type TruckWeek,
} from "./weekly-truck-stock-model";
import { loadingLines, LoadingForm } from "./stock-loading";
import { channelLabel } from "../remittances/channels";
import { useApi } from "../../lib/api";
vi.mock("../../lib/api", () => ({ useApi: vi.fn(), mutate: vi.fn() }));
const line = {
  productId: "p",
  name: "Sample stock",
  code: "SAMPLE",
  uom: "KG",
  quantityScale: "1000",
  requestedBase: 12000,
  approvedBase: 10000,
  servedBase: 9000,
  loadedBase: 9000,
  soldBase: 3000,
  returnedBase: 5000,
  remainingBase: 0,
  unsoldBase: 5000,
  damagedBase: 0,
  expiredBase: 0,
  customerReturnsBase: 0,
  empties: 0,
  salesmanBase: 6000,
  checkerBase: 5000,
  varianceBase: 1000,
};
const week = {
  id: "w",
  seller: "Sample salesman",
  weekStart: "2026-12-21",
  requestStatus: "approved",
  status: "open",
  updatedAt: "v",
  lines: [line],
  requestFacts: {
    trips: [],
    vehicle: "Sample van",
    depot: "Sample depot",
    sapOrderReference: "",
  },
  loading: {
    number: "SAMPLE-LOAD",
    status: "closed",
    lines: [
      {
        productId: "p",
        approvedBase: 10000,
        loadedBase: 9000,
        confirmedBase: 8000,
        varianceBase: -1000,
        vanOnHandBase: 9000,
      },
    ],
  },
} as unknown as TruckWeek;
const facts = {
  lines: [line],
  cashMinor: "2400489",
  seller: "Sample salesman",
  weekStart: week.weekStart,
  remittances: [
    {
      id: "r1",
      channel: "palawan",
      channel_other: null,
      reference_number: "SAMPLE-P",
      amount_minor: "2400000",
    },
    {
      id: "r2",
      channel: "gcash",
      channel_other: null,
      reference_number: "SAMPLE-G",
      amount_minor: "489",
    },
  ],
};
const office: OfficeAuditData = {
  weekId: "w",
  locked: true,
  status: "Closed",
  basisHash: null,
  canCheck: true,
  canReceive: true,
  canClose: true,
  check: { id: "c" },
  basis: null,
  facts,
  cashReceipt: {
    expectedMinor: "2400489",
    receivedMinor: "2400000",
    receivedBy: "Sample cashier",
    note: "",
  },
};
it("SP-0427 shows Approved as the main quantity while retaining Asked and the real units", () => {
  const html = renderToStaticMarkup(
    <RequestEditor
      week={week}
      permissions={{ canEncode: true, canApprove: false, canManage: false }}
    />,
  );
  expect(html).toContain("Approved</span><strong>10 KG");
  expect(html).toContain("Asked</span>12 KG");
  expect(html).toMatch(/Approved<\/span><strong>10 KG<\/strong>/);
  expect(html).not.toMatch(/scale 1000|12000/);
  const increased = renderToStaticMarkup(
    <RequestEditor
      week={{
        ...week,
        lines: [{ ...week.lines[0]!, requestedBase: 0, approvedBase: 5000 }],
      }}
      permissions={{ canEncode: false, canApprove: false, canManage: false }}
    />,
  );
  expect(increased).toContain("Approved</span><strong>5 KG");
  expect(increased).toContain("Asked</span>0 KG");
});
it("SP-0427 office check shows peso cash, signed payment names and separate scaled counts", () => {
  const html = renderToStaticMarkup(<OfficeAuditForm audit={office} />);
  for (const text of [
    "₱24,004.89",
    "₱24,000.00",
    "−₱4.89",
    "Palawan Express",
    "GCash",
    "6 KG",
    "Checker count</span>5 KG",
    "1 KG missing",
    "Print weekly check",
  ])
    expect(html).toContain(text);
  expect(html).not.toMatch(/centavos|6000|5000/);
  const editable = renderToStaticMarkup(
    <OfficeAuditForm audit={{ ...office, locked: false, basis: facts }} />,
  );
  expect(editable).toContain('value="5"');
  expect(editable).toContain("Checker count (KG)");
});
it("SP-0427 readable decimals round-trip exactly without floating point or silently rounding entry", () => {
  expect(stockQuantity(1250, line)).toBe("1.25 KG");
  expect(stockQuantity(-1250, line)).toBe("−1.25 KG");
  expect(stockDifference(-1250, line)).toBe("1.25 KG extra");
  expect(stockCountBase("0.29", "100")).toBe(29);
  expect(stockCountBase("1.25", "1000")).toBe(1250);
  expect(stockCountBase("1.001", "100")).toBeNull();
  expect(stockCountBase("", "1000")).toBeNull();
  expect(loadingLines({ p: "1.25" }, {}, { p: "1000" })).toEqual([
    { productId: "p", loadedBase: 1250 },
  ]);
  expect(stockMoney("2400489")).toBe("₱24,004.89");
});
it("SP-0427 loading uses decimal units for requested, approved, actual and salesman figures", () => {
  const html = renderToStaticMarkup(
    <LoadingForm week={week} canManage={false} canApprove={false} />,
  );
  for (const text of ["12 KG", "10 KG", "9 KG", "8 KG"])
    expect(html).toContain(text);
  expect(html).not.toMatch(/10000|12000|9000/);
});
it("SP-0427 retained weekly check and unlocked payment choices format pesos and human payment names", () => {
  const signed = {
    weekId: "w",
    locked: true,
    status: "Approved",
    canLock: true,
    facts,
    basis: null,
    check: null,
    remittances: [],
    amendments: [],
    remittancesTruncated: false,
    contentHash: null,
  } as unknown as WeekAudit;
  const html = renderToStaticMarkup(<VarianceFacts audit={signed} />);
  for (const text of ["₱24,004.89", "Palawan Express", "GCash", "9 KG", "5 KG"])
    expect(html).toContain(text);
  expect(html).not.toMatch(/centavos|KG \/ 1000/);
  vi.mocked(useApi).mockReturnValue({
    data: {
      ...signed,
      locked: false,
      check: { id: "c" },
      remittances: [
        {
          id: "r",
          channel: "palawan",
          reference: "SAMPLE-OPEN",
          amountMinor: "2400489",
        },
      ],
    },
    error: undefined,
    status: "success",
    isLoading: false,
    isFetching: false,
    refetch: async () => {},
  });
  const open = renderToStaticMarkup(<WeeklyAudit weekId="w" />);
  expect(open).toContain("Palawan Express · SAMPLE-OPEN · ₱24,004.89");
  expect(open).not.toContain("centavos");
  expect(
    channelLabel({ channel: "other", channelOther: " Sample centre " }),
  ).toBe("Sample centre");
});
