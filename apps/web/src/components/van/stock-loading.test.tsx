import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { loadingLines, loadDifference, LoadingForm } from "./stock-loading";
import type { TruckWeek } from "./weekly-truck-stock-model";
vi.mock("../../lib/api", () => ({ mutate: vi.fn(), useApi: vi.fn() }));
const week = {
  id: "sample",
  seller: "SAMPLE seller",
  updatedAt: "v1",
  status: "open",
  requestFacts: { vehicle: "SAMPLE van", depot: "SAMPLE depot", trips: [] },
  lines: [
    {
      productId: "a",
      name: "SAMPLE corned beef",
      code: "SAMPLE-A",
      uom: "PC",
      requestedBase: 10,
      quantityScale: "1",
    },
    {
      productId: "b",
      name: "SAMPLE meat loaf",
      code: "SAMPLE-B",
      uom: "PC",
      requestedBase: 10,
      quantityScale: "1",
    },
  ],
  loading: {
    number: "TRF-SMP-261218-0001",
    status: "loading",
    approver: "SAMPLE manager",
    tripId: "t",
    closedAt: null,
    lines: [
      {
        productId: "a",
        approvedBase: 10,
        loadedBase: 8,
        varianceBase: -2,
        vanOnHandBase: 8,
        photoFileId: null,
      },
      {
        productId: "b",
        approvedBase: 10,
        loadedBase: null,
        varianceBase: null,
        vanOnHandBase: 0,
        photoFileId: null,
      },
    ],
  },
} as unknown as TruckWeek;
it("blank lines stay unentered, explicit zero is sent, bad quantities are refused", () => {
  expect(loadingLines({ a: "8", b: "" })).toEqual([
    { productId: "a", loadedBase: 8 },
  ]);
  expect(loadingLines({ a: "0", b: " " }, { a: "photo" })).toEqual([
    { productId: "a", loadedBase: 0, photoFileId: "photo" },
  ]);
  for (const value of ["-1", "1.5", "no", "100000001"])
    expect(() => loadingLines({ a: value })).toThrow();
  expect(() => loadingLines({ a: "" })).toThrow("Enter at least one");
});
it("partial loading shows posted stock and leaves only the missing line editable", () => {
  const html = renderToStaticMarkup(
    <LoadingForm week={week} canManage canApprove={false} />,
  );
  expect(html).toContain("Part loaded");
  expect(html).toContain("Van stock</span>8 PC</span>");
  expect(html).toContain("2 PC less");
  expect(html).toContain('aria-label="Loaded SAMPLE meat loaf"');
  expect(html).not.toContain('aria-label="Loaded SAMPLE corned beef"');
  expect(html).toContain('capture="environment"');
  expect(html).toContain("Save load");
});
it("a closed request is read-only including its zero line", () => {
  const closed = {
    ...week,
    loading: {
      ...week.loading!,
      status: "closed" as const,
      lines: week.loading!.lines.map((l) =>
        l.productId === "b" ? { ...l, loadedBase: 0, varianceBase: -10 } : l,
      ),
    },
  };
  const html = renderToStaticMarkup(
    <LoadingForm week={closed} canManage canApprove />,
  );
  expect(html).toContain("Loaded");
  expect(html).not.toContain("Request closed");
  expect(html).toContain(">Loaded</span>0 PC</span>");
  expect(html).not.toContain("Save load");
  expect(html).not.toContain('type="file"');
  expect(loadDifference(0)).toBe("As approved");
  expect(loadDifference(2)).toBe("2 more");
  expect(loadDifference(null)).toBe("Not entered");
});
it("readers cannot enter loads or approve requests", () => {
  const html = renderToStaticMarkup(
    <LoadingForm week={week} canManage={false} canApprove={false} />,
  );
  expect(html).not.toContain("Save load");
  expect(html).not.toContain("Approve load");
  expect(html).not.toContain('inputMode="numeric"');
});
