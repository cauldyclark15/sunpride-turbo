import { beforeEach, expect, it, vi } from "vitest";
import { readStoreTable } from "./store-table-reader";
import {
  customerListHref,
  customerRecordHref,
} from "../../customers/list-navigation";
import type { StoreRow } from "../types";
const fetch = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/api", async (original) => ({
  ...(await original<typeof import("../../../lib/api")>()),
  apiFetch: (...args: unknown[]) => fetch(...args),
}));
beforeEach(() => fetch.mockReset());
const row = (i: number) =>
  ({ storeId: String(i), name: `Sample store ${i}` }) as StoreRow;
it("reads more than 200 stores before sorting, paging or downloading, retaining period and scope", async () => {
  fetch
    .mockResolvedValueOnce({
      total: 251,
      kpis: ["same summary"],
      rows: Array.from({ length: 100 }, (_, i) => row(i)),
      next: "99",
    })
    .mockResolvedValueOnce({
      total: 151,
      rows: Array.from({ length: 100 }, (_, i) => row(i + 100)),
      next: "199",
    })
    .mockResolvedValueOnce({
      total: 51,
      rows: Array.from({ length: 51 }, (_, i) => row(i + 200)),
      next: null,
    });
  const signal = new AbortController().signal;
  const result = await readStoreTable(
    { from: "2026-12-01", to: "2026-12-23", unitId: "sample-unit" },
    signal,
  );
  expect(result.rows).toHaveLength(251);
  expect(result.rows.at(-1)?.storeId).toBe("250");
  expect(result.kpis).toEqual(["same summary"]);
  expect(fetch.mock.calls.map(([, o]) => o.query.cursor)).toEqual([
    undefined,
    "99",
    "199",
  ]);
  for (const [, options] of fetch.mock.calls)
    expect(options).toMatchObject({
      query: {
        from: "2026-12-01",
        to: "2026-12-23",
        unitId: "sample-unit",
        limit: "100",
      },
      signal,
    });
});
it("refuses incomplete or duplicate performance pages rather than displaying a partial list", async () => {
  fetch.mockResolvedValueOnce({ total: 2, rows: [row(1)], next: null });
  await expect(readStoreTable({})).rejects.toThrow("The list changed");
  fetch
    .mockResolvedValueOnce({ total: 2, rows: [row(1)], next: "1" })
    .mockResolvedValueOnce({ total: 1, rows: [row(1)], next: null });
  await expect(readStoreTable({})).rejects.toThrow("The list changed");
});
it("keeps performance filters, sort and page on record open and return without allowing an arbitrary return address", () => {
  const state = new URLSearchParams({
    tab: "performance",
    "performance.q": "Sample",
    "performance.page": "2",
    "performance.status": "Active",
    "performance.lastVisit.from": "2026-12-01",
    "performance.sortBy": "sales",
    "performance.sortDirection": "desc",
    redirect: "https://example.invalid",
    "performance.unrecognized": "ignored",
  });
  const record = new URL(
    customerRecordHref("sample-store", state),
    "http://local",
  );
  const back = new URL(customerListHref(record.searchParams), "http://local");
  for (const [key, value] of state)
    if (key !== "redirect" && key !== "performance.unrecognized")
      expect(back.searchParams.get(key)).toBe(value);
  expect(back.searchParams.has("redirect")).toBe(false);
  expect(back.searchParams.has("performance.unrecognized")).toBe(false);
});
