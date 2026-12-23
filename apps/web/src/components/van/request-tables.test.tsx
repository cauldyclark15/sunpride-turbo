import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiFetch } from "../../lib/api";
import {
  RequestLinesTable,
  CarriedStockTable,
  loadingRows,
  loadingColumns,
} from "./request-tables";
import { previewOfficeLines, OfficeAuditTable } from "./office-tables";
import type { TruckWeek } from "./weekly-truck-stock-model";
import type { OfficeAuditData } from "./office-week";
vi.mock("../../lib/api", () => ({ apiFetch: vi.fn() }));
beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
});
const line = {
  productId: "p",
  code: "SKU",
  name: "Sample product",
  uom: "KG",
  quantityScale: "1000",
  requestedBase: 1250,
  approvedBase: 1000,
};
const week = {
  id: "w",
  requestStatus: "approved",
  lines: [line],
  leftoverFacts: { lines: [{ ...line, totalBase: 500, quantities: null }] },
} as unknown as TruckWeek;
const audit = {
  weekId: "w",
  locked: false,
  basisHash: "basis",
  canCheck: true,
  basis: {
    lines: [{ ...line, loadedBase: 2000, soldBase: 500, salesmanBase: 1500 }],
    cashMinor: "0",
  },
  facts: null,
} as unknown as OfficeAuditData;
describe("SP-0424 stock detail authorities", () => {
  it("keeps unapproved quantities distinct and refreshes saved request facts for downloads", async () => {
    const draft = RequestLinesTable({
      week: { ...week, requestStatus: "draft" },
    });
    expect(draft.props.rows![0]!.approvedBase).toBeNull();
    vi.mocked(apiFetch).mockResolvedValue({
      ...week,
      lines: [{ ...line, approvedBase: 0 }],
    });
    const table = RequestLinesTable({ week });
    expect(
      (await table.props.load(new AbortController().signal))[0]!.approvedBase,
    ).toBe(0);
    expect(vi.mocked(apiFetch).mock.calls[0]![1]?.query).toEqual({ id: "w" });
    vi.mocked(apiFetch).mockRejectedValue(new Error("Not allowed"));
    await expect(
      table.props.load(new AbortController().signal),
    ).rejects.toThrow("Not allowed");
  });
  it("never downloads a retained carried-stock copy without reauthorizing its parent", async () => {
    vi.mocked(apiFetch).mockResolvedValue(week);
    const table = CarriedStockTable({ facts: week.leftoverFacts, weekId: "w" });
    expect(await table.props.load(new AbortController().signal)).toEqual(
      week.leftoverFacts!.lines,
    );
    await expect(
      CarriedStockTable({ facts: week.leftoverFacts }).props.load(
        new AbortController().signal,
      ),
    ).rejects.toThrow("saved stock request");
  });
  it("uses approved loading facts, exact units, and plain differences rather than a requested fallback", () => {
    const w = {
      ...week,
      loading: {
        lines: [
          {
            productId: "p",
            approvedBase: 0,
            loadedBase: 0,
            varianceBase: 0,
            confirmedBase: null,
            vanOnHandBase: 0,
          },
        ],
      },
    } as TruckWeek;
    const row = loadingRows(w)[0]!;
    expect(row.approvedBase).toBe(0);
    expect(
      loadingColumns.find((c) => c.key === "varianceBase")!.text!(row),
    ).toBe("As approved");
    expect(loadingColumns.find((c) => c.key === "loadedBase")!.text!(row)).toBe(
      "0 KG",
    );
    expect(
      loadingColumns.find((c) => c.key === "confirmedBase")!.text!(row),
    ).toBe("Waiting");
  });
  it("keeps edited counts keyed to every product, including products outside the visible page", () => {
    const a = {
      ...audit,
      basis: {
        ...audit.basis!,
        lines: Array.from({ length: 55 }, (_, i) => ({
          ...audit.basis!.lines[0]!,
          productId: `p-${i}`,
        })),
      },
    };
    const counts = Object.fromEntries(
      a.basis.lines.map((r, i) => [r.productId, i === 54 ? "0.29" : "1.5"]),
    );
    const rows = previewOfficeLines(a, counts);
    expect(rows).toHaveLength(55);
    expect(rows[54]!.checkerBase).toBe(290);
    expect(rows[0]!.salesmanBase).toBe(1500);
    expect(
      previewOfficeLines(a, { ...counts, "p-54": "" })[54]!.checkerBase,
    ).toBeUndefined();
  });
  it("keeps the edited remainder and reason in the on-screen and downloaded count", async () => {
    const counts = { p: "1.5" },
      remaining = { p: "0.25" },
      reasons = { p: "Sample carry-over" };
    const rows = previewOfficeLines(audit, counts, remaining, reasons);
    expect(rows[0]).toMatchObject({
      checkerBase: 1500,
      remainingBase: 250,
      reason: "Sample carry-over",
    });
    vi.mocked(apiFetch).mockResolvedValue(audit);
    const table = OfficeAuditTable({ audit, counts, remaining, reasons });
    expect(await table.props.load(new AbortController().signal)).toEqual(rows);
  });
  it("does not export count edits against a changed basis or a newly closed week", async () => {
    const table = OfficeAuditTable({ audit, counts: { p: "1.5" } });
    vi.mocked(apiFetch).mockResolvedValue({ ...audit, locked: true });
    await expect(
      table.props.load(new AbortController().signal),
    ).rejects.toThrow("count changed");
    vi.mocked(apiFetch).mockResolvedValue({ ...audit, basisHash: "changed" });
    await expect(
      table.props.load(new AbortController().signal),
    ).rejects.toThrow("count changed");
    vi.mocked(apiFetch).mockResolvedValue(audit);
    expect(
      (await table.props.load(new AbortController().signal))[0]!.checkerBase,
    ).toBe(1500);
  });
});
