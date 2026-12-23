import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SetupTable, setupColumn, searchSetupRows } from "./setup-table";
import {
  readAfterRows,
  readOffsetRows,
  readSetupRows,
  readSetupValue,
} from "./setup-reader";

const state = vi.hoisted(() => ({ search: "" }));
const fetcher = vi.hoisted(() => vi.fn());
vi.mock("../../lib/api", () => ({ apiFetch: fetcher }));
vi.mock("./table-location", () => ({
  useTableLocation: () => new URLSearchParams(state.search),
  setTableLocation: vi.fn(),
}));

type Row = {
  id: string;
  name: string;
  status: string;
  quantity: number;
  at: number;
};
const rows: Row[] = Array.from({ length: 56 }, (_, i) => ({
  id: String(i),
  name: `Sample store ${i}`,
  status: i % 2 ? "Active" : "Inactive",
  quantity: i * 100,
  at: Date.parse(`2026-12-${String(1 + (i % 22)).padStart(2, "0")}T04:00:00Z`),
}));
const columns = [
  setupColumn<Row>("name", "Store", (r) => r.name, { primary: true }),
  setupColumn<Row>("status", "Status", (r) => r.status, { filter: true }),
  setupColumn<Row>("quantity", "Quantity", (r) => r.quantity),
  setupColumn<Row>("date", "Updated", (r) => r.at, { filter: "date" }),
];
const html = () =>
  renderToStaticMarkup(
    createElement(SetupTable<Row>, {
      id: "stores",
      noun: { one: "store", many: "stores" },
      rows,
      columns,
      rowKey: (r) => r.id,
      load: async () => rows,
    }),
  );

beforeEach(() => {
  state.search = "";
  fetcher.mockReset();
});
describe("SP-0422 Setup uses the complete shared table", () => {
  it("shows one search, Filters and Download, the complete count, cards and fixed first column", () => {
    const out = html();
    expect(out.match(/role="search"/g)).toHaveLength(1);
    expect(out).toContain(">Filters<");
    expect(out).toContain(">Download<");
    expect(out).toContain("56 stores");
    expect(out).toContain("sticky");
    expect(out).toContain("sm:hidden");
    expect(out).toContain("Select Sample store 0");
  });
  it("pages the complete result and leaves other table parameters alone", () => {
    state.search = "stores.page=2&teams.page=4&teams.q=unrelated";
    const out = html();
    expect(out).toContain("Sample store 55");
    expect(out).not.toContain("Sample store 0</");
    expect(out).toContain("51–56");
  });
  it("sorts raw numeric values before paging, using namespaced sort keys", () => {
    state.search =
      "stores.sortBy=quantity&stores.sortDirection=desc&sortBy=name&sortDirection=asc";
    const out = html();
    expect(out.indexOf("Sample store 55")).toBeLessThan(
      out.indexOf("Sample store 54"),
    );
    expect(out).not.toContain("Sample store 0</");
  });
  it("searches every detail and filters before paging, with removable tags and Clear all", () => {
    state.search =
      "stores.q=store&stores.status=Active&stores.date.from=2026-12-20";
    const out = html();
    expect(out).toContain("Clear all");
    expect(out).toContain("Remove Status: Active");
    expect(out).toContain("Sample store 19");
    expect(out).not.toContain("Sample store 18</");
    expect(out).not.toContain("Sample store 1</");
    expect(searchSetupRows(rows, columns, "5500").map((r) => r.id)).toEqual([
      "55",
    ]);
  });
  it("clamps an old page after the authorized result shrinks", () => {
    state.search = "stores.page=999&stores.status=Active";
    const out = html();
    expect(out).toContain("28 stores");
    expect(out).toContain("Sample store 1</");
    expect(out).not.toContain("No stores on this page");
  });
  it("honors a page's initial numeric sort without changing URL keys", () => {
    const out = renderToStaticMarkup(
      createElement(SetupTable<Row>, {
        id: "stores",
        noun: { one: "store", many: "stores" },
        rows,
        columns,
        rowKey: (r) => r.id,
        load: async () => rows,
        initialSort: { key: "quantity", direction: "desc" },
      }),
    );
    expect(out.indexOf("Sample store 55")).toBeLessThan(
      out.indexOf("Sample store 54"),
    );
    expect(out).not.toContain("Sample store 0</");
  });
  it("keeps zero real, empty dates explicit and numeric sort values unformatted", () => {
    expect(columns[2]!.text!(rows[0]!)).toBe("0");
    expect(columns[2]!.sortValue!(rows[55]!)).toBe(5500);
    const missing = setupColumn<Row>("missing", "Date", () => null, {
      filter: "date",
    });
    expect(missing.text!(rows[0]!)).toBe("Not recorded");
  });
});
describe("SP-0422 complete authorized readers", () => {
  it("reauthorizes detail reads without serializing missing optional dates", async () => {
    fetcher.mockResolvedValueOnce([]);
    const signal = new AbortController().signal;
    await readSetupValue(
      "outlets/assignments/route-stops",
      { routeId: "sample-route", asOf: undefined, profileId: null },
      signal,
    );
    expect(fetcher).toHaveBeenCalledWith(
      "/api/v1/outlets/assignments/route-stops",
      { signal, query: { routeId: "sample-route", complete: "true" } },
    );
  });
  it("follows Setup cursors, including an empty page, and sends filters on each page", async () => {
    fetcher
      .mockResolvedValueOnce({
        page: rows.slice(0, 50),
        isDone: false,
        continueCursor: "second",
      })
      .mockResolvedValueOnce({
        page: [],
        isDone: false,
        continueCursor: "third",
      })
      .mockResolvedValueOnce({
        page: rows.slice(50),
        isDone: true,
        continueCursor: "",
      });
    expect(await readSetupRows("people/list", { status: "active" })).toEqual(
      rows,
    );
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const [, options] of fetcher.mock.calls)
      expect(options.query.status).toBe("active");
    expect(
      JSON.parse(fetcher.mock.calls[2]![1].query.paginationOpts).cursor,
    ).toBe("third");
  });
  it("advances offsets by received rows and refuses an incomplete or changed count", async () => {
    fetcher
      .mockResolvedValueOnce({ rows: rows.slice(0, 40), total: 56 })
      .mockResolvedValueOnce({ rows: rows.slice(40), total: 56 });
    expect(await readOffsetRows<Row>("/rows", {}, 50, (r) => r.id)).toEqual(
      rows,
    );
    expect(fetcher.mock.calls[1]![1].query.offset).toBe(40);
    fetcher.mockReset().mockResolvedValueOnce({
      rows: rows.slice(0, 50),
      total: 56,
      hasMore: false,
    });
    await expect(
      readOffsetRows<Row>("/rows", {}, 50, (r) => r.id),
    ).rejects.toThrow("changed");
    fetcher
      .mockReset()
      .mockResolvedValueOnce({ rows: rows.slice(0, 50), total: 56 })
      .mockResolvedValueOnce({ rows: rows.slice(50), total: 57 });
    await expect(
      readOffsetRows<Row>("/rows", {}, 50, (r) => r.id),
    ).rejects.toThrow("changed");
  });
  it("collects partner after-pages and rejects denial or duplicates rather than returning a partial file", async () => {
    fetcher
      .mockResolvedValueOnce({ rows: rows.slice(0, 50), next: "after50" })
      .mockResolvedValueOnce({ rows: rows.slice(50), next: null });
    expect(await readAfterRows<Row>("/partners")).toEqual(rows);
    expect(fetcher.mock.calls[1]![1].query.after).toBe("after50");
    fetcher
      .mockReset()
      .mockResolvedValueOnce({ rows: [rows[0]], next: "next" })
      .mockRejectedValueOnce(new Error("No access"));
    await expect(readAfterRows<Row>("/partners")).rejects.toThrow("No access");
    fetcher
      .mockReset()
      .mockResolvedValueOnce({ rows: [rows[0]], next: "next" })
      .mockResolvedValueOnce({ rows: [rows[0]], next: null });
    await expect(readAfterRows<Row>("/partners")).rejects.toThrow("changed");
  });
  it("does not fetch after cancellation", async () => {
    const c = new AbortController();
    c.abort();
    await expect(readSetupRows("people/list", {}, c.signal)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
