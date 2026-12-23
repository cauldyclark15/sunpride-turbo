import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { apiFetch } from "../../lib/api";
import {
  readPartnerOrders,
  PartnerDocumentsTable,
  PartnerDocumentReceipts,
  PartnerHealthTable,
} from "./detail-tables";
import type { DocumentList } from "./detail-tables";
import type { Health } from "./types";

vi.mock("../../lib/api", () => ({ apiFetch: vi.fn() }));
beforeEach(() => {
  vi.mocked(apiFetch).mockReset();
});
describe("SP-0424 distributor detail lists", () => {
  it("walks every order page, including an empty continuing page, through the partner authority", async () => {
    const first = Array.from({ length: 51 }, (_, i) => ({ id: `sample-${i}` }));
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ rows: first, next: "next-1" })
      .mockResolvedValueOnce({ rows: [], next: "next-2" })
      .mockResolvedValueOnce({ rows: [{ id: "sample-last" }], next: null });
    const signal = new AbortController().signal;
    expect(await readPartnerOrders("partner-a", signal)).toEqual([
      ...first,
      { id: "sample-last" },
    ]);
    expect(
      vi.mocked(apiFetch).mock.calls.map(([, options]) => options?.query),
    ).toEqual([
      { distributorId: "partner-a", after: null },
      { distributorId: "partner-a", after: "next-1" },
      { distributorId: "partner-a", after: "next-2" },
    ]);
    for (const [path, options] of vi.mocked(apiFetch).mock.calls) {
      expect(path).toBe("/api/v1/distributors/orders");
      expect(options?.signal).toBe(signal);
    }
  });
  it("refuses a partial history if the later page loses permission", async () => {
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({ rows: [{ id: "sample-1" }], next: "next" })
      .mockRejectedValueOnce(new Error("Permission withdrawn"));
    await expect(
      readPartnerOrders("partner-a", new AbortController().signal),
    ).rejects.toThrow("Permission withdrawn");
  });
  it("separates document versions, dates and readers and rechecks every download", async () => {
    const data: DocumentList = {
      rows: [
        {
          id: "d",
          title: "Sample agreement",
          kind: "agreement",
          version: 2,
          created_at: "2026-12-23",
          published: true,
          read: true,
          sha256: "test-only",
        },
      ],
      receipts: [
        {
          id: "r",
          document_id: "d",
          name: "Sample reader",
          created_at: "2026-12-23",
        },
      ],
    };
    const table = PartnerDocumentsTable({
      id: "partner-a",
      data,
      rowEnd: () => null,
    });
    vi.mocked(apiFetch).mockResolvedValue(data);
    expect(await table.props.load(new AbortController().signal)).toEqual(
      data.rows,
    );
    expect(vi.mocked(apiFetch).mock.calls[0]![1]?.query).toEqual({
      distributorId: "partner-a",
    });
    const receipts = renderToStaticMarkup(
      <PartnerDocumentReceipts id="partner-a" data={data} />,
    );
    for (const value of [
      "Sample agreement",
      "Version",
      "Sample reader",
      "Read by",
      "Download",
    ])
      expect(receipts).toContain(value);
    vi.mocked(apiFetch).mockRejectedValue(new Error("Access changed"));
    await expect(
      table.props.load(new AbortController().signal),
    ).rejects.toThrow("Access changed");
  });
  it("keeps stock batches and dates separately readable instead of merging them into a product cell", () => {
    const health = {
      rows: [
        {
          productId: "p",
          name: "Sample cans",
          code: "SKU",
          status: "understock",
          onHandBase: 24,
          onHand: { cases: 1, pieces: 0 },
          daysOfInventory: 1,
          targetDays: { min: 7, max: 45 },
          nearExpiryBase: 2,
          expiredBase: 1,
          nextAction: "Replenish",
          locations: [
            {
              locationId: "l",
              locationName: "Sample depot",
              batch: "B1",
              expiry: "2026-12-31",
              quantityBase: 24,
            },
          ],
        },
      ],
    } as Health;
    const table = PartnerHealthTable({ id: "partner-a", data: health });
    const detail = renderToStaticMarkup(table.props.record!(health.rows[0]!));
    for (const value of ["Sample depot", "Batch", "Expiry", "Pieces", "B1"])
      expect(detail).toContain(value);
  });
});
