import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DayVisits, OfficeAuditForm, officeMoney } from "./office-week";
import type { OfficeAuditData, OfficeDay } from "./office-week";

vi.mock("../../lib/api", () => ({ mutate: vi.fn(), useApi: vi.fn() }));

const line = {
  productId: "sample-product",
  name: "Sample packs",
  code: "SAMPLE383",
  uom: "PC",
  quantityScale: "1",
  loadedBase: 20,
  soldBase: 3,
  returnedBase: 17,
  salesmanBase: 17,
  checkerBase: 16,
};
const audit: OfficeAuditData = {
  weekId: "sample-week",
  locked: false,
  status: "Count checked",
  basisHash: "sample-basis",
  canCheck: true,
  canReceive: true,
  canClose: true,
  check: { id: "sample-check" },
  basis: { lines: [line], cashMinor: "400" },
  facts: { lines: [line], cashMinor: "400" },
  cashReceipt: {
    expectedMinor: "400",
    receivedMinor: "400",
    receivedBy: "Sample cashier",
    note: "Sample cash received",
  },
};
const day: OfficeDay = {
  day: "2026-12-23",
  totals: {
    visits: 3,
    salesMinor: "400",
    collectionsMinor: "200",
    returnedBase: "1",
  },
  visits: [
    {
      id: "v1",
      order: 1,
      store: "Sample Z store",
      startedAt: 1797976800000,
      endedAt: 1797976860000,
      status: "completed",
      salesMinor: "200",
      collectionsMinor: "0",
      returnedBase: "1",
      noSaleReason: null,
      notes: ["Sample sale and return"],
    },
    {
      id: "v2",
      order: 2,
      store: "Sample A store",
      startedAt: 1797976900000,
      endedAt: 1797976960000,
      status: "completed",
      salesMinor: "200",
      collectionsMinor: "200",
      returnedBase: "0",
      noSaleReason: null,
      notes: ["Sample collection"],
    },
    {
      id: "v3",
      order: 3,
      store: "Sample third store",
      startedAt: 1797977000000,
      endedAt: 1797977060000,
      status: "completed",
      salesMinor: "0",
      collectionsMinor: "0",
      returnedBase: "0",
      noSaleReason: "Store closed",
      notes: ["Sample no sale"],
    },
  ],
};

describe("SP-0383 office week", () => {
  it("keeps all three stores in visit order and shows sale, collection, return and no-sale facts without plan warnings", () => {
    const html = renderToStaticMarkup(<DayVisits data={day} />);
    const table = html.slice(html.indexOf('data-testid="list-table"'));
    expect(table.indexOf("Sample Z store")).toBeLessThan(
      table.indexOf("Sample A store"),
    );
    expect(table.indexOf("Sample A store")).toBeLessThan(
      table.indexOf("Sample third store"),
    );
    for (const text of [
      "₱4.00",
      "Collections",
      "₱2.00",
      "Returns",
      "Store closed",
      "Sample sale and return",
      "Sample collection",
      "Sample no sale",
    ])
      expect(html).toContain(text);
    expect(html).not.toMatch(/unplanned|off-plan|exception|warning/i);
  });
  it("keeps salesman and checker counts separate and shows the shortage alongside received cash", () => {
    const html = renderToStaticMarkup(<OfficeAuditForm audit={audit} />);
    for (const text of [
      "Salesman count",
      "Checker count",
      "1 PC missing",
      "Sample cashier",
      "Cash sales + collections − refunds",
      "₱4.00",
    ])
      expect(html).toContain(text);
    expect(html).toContain('aria-label="Counted Sample packs"');
    expect(html).toContain("Update cash");
    expect(html).toContain("Close week");
  });
  it("keeps closed facts and differences visible without count, cash or close actions", () => {
    const html = renderToStaticMarkup(
      <OfficeAuditForm audit={{ ...audit, locked: true }} />,
    );
    for (const text of [
      "Closed",
      "1 PC missing",
      "Checker count</span>16 PC",
      "Sample cashier",
      "₱4.00",
      "₱0.00",
    ])
      expect(html).toContain(text);
    expect(html).not.toContain('aria-label="Counted Sample packs"');
    expect(html).not.toContain('inputMode="decimal"');
    expect(html).not.toContain('aria-label="Received cash"');
    expect(html).not.toContain("Close week");
    expect(html).not.toContain("Receive cash");
  });
  it("reopens the saved stock left and reason for correction and retains them when closed", () => {
    const saved = {
      ...line,
      checkerBase: 17,
      remainingBase: 17,
      reason: "Sample sealed carry-over",
    };
    const a = {
      ...audit,
      basis: { ...audit.basis!, lines: [saved] },
      facts: { ...audit.facts!, lines: [saved] },
    };
    const html = renderToStaticMarkup(<OfficeAuditForm audit={a} />);
    expect(html).toContain('aria-label="Left on van Sample packs"');
    expect(html).toContain('aria-label="Reason Sample packs"');
    expect(html).toContain(">Sample sealed carry-over</textarea>");
    expect(html).toContain("Checker count includes unloaded stock");
    const closed = renderToStaticMarkup(
      <OfficeAuditForm audit={{ ...a, locked: true }} />,
    );
    expect(closed).toContain("Left on van</span>17 PC");
    expect(closed).toContain("Sample sealed carry-over");
    expect(closed).not.toContain('aria-label="Left on van Sample packs"');
    expect(closed).not.toContain('aria-label="Reason Sample packs"');
  });
  it("preserves exact minor units and distinguishes missing cash from zero", () => {
    expect(officeMoney(null)).toBe("—");
    expect(officeMoney("0")).toBe("₱0.00");
    expect(officeMoney("-1")).toBe("−₱0.01");
    expect(officeMoney("9007199254740993")).toBe("₱90,071,992,547,409.93");
  });
});
