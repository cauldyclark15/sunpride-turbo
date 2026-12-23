import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "../../lib/api/fetch";
import { readTableResult } from "./read-table";
import { RecordTable, dateFilters, fact } from "./record-table";
import { sortTableRows } from "./table-model";

vi.mock("../../lib/api/fetch", () => ({ apiFetch: vi.fn() }));
const request = vi.mocked(apiFetch);
beforeEach(() => request.mockReset());

describe("complete table readers", () => {
  it("walks past an empty page and preserves first-page report context", async () => {
    request
      .mockResolvedValueOnce({ rows: [{ id: "one" }], next: "a", asOf: 10 })
      .mockResolvedValueOnce({ rows: [], next: "b", asOf: 10 })
      .mockResolvedValueOnce({ rows: [{ id: "two" }], next: null, asOf: 10 });
    const controller = new AbortController();
    const result = await readTableResult<
      { rows: { id: string }[]; next: string | null; asOf: number },
      { id: string }
    >(
      "/api/v1/sample",
      { parent: "sample" },
      (page) => page,
      (row) => row.id,
      controller.signal,
    );
    expect(result.rows.map((r) => r.id)).toEqual(["one", "two"]);
    expect(result.asOf).toBe(10);
    expect(result.next).toBeNull();
    expect(
      request.mock.calls.map(([, options]) => options?.query?.cursor),
    ).toEqual([null, "a", "b"]);
    expect(
      request.mock.calls.every(
        ([, options]) =>
          options?.signal === controller.signal &&
          options.query?.parent === "sample",
      ),
    ).toBe(true);
  });
  it("refuses a duplicated identity rather than silently deduplicating a changed read", async () => {
    request
      .mockResolvedValueOnce({ rows: [{ id: "one" }], next: "a" })
      .mockResolvedValueOnce({ rows: [{ id: "one" }], next: null });
    await expect(
      readTableResult<
        { rows: { id: string }[]; next: string | null },
        { id: string }
      >(
        "/api/v1/sample",
        {},
        (p) => p,
        (r) => r.id,
      ),
    ).rejects.toThrow("The list changed");
  });
  it("refuses repeated cursors and aborts before another request", async () => {
    request.mockResolvedValue({ rows: [], next: "same" });
    await expect(
      readTableResult<
        { rows: { id: string }[]; next: string | null },
        { id: string }
      >(
        "/api/v1/sample",
        {},
        (p) => p,
        (r) => r.id,
      ),
    ).rejects.toThrow("Could not finish");
    request.mockClear();
    const controller = new AbortController();
    controller.abort();
    await expect(
      readTableResult<
        { rows: { id: string }[]; next: string | null },
        { id: string }
      >(
        "/api/v1/sample",
        {},
        (p) => p,
        (r) => r.id,
        controller.signal,
      ),
    ).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
  });
});

type Sample = {
  id: string;
  name: string;
  status: string;
  amount: number;
  at: string;
};
const rows: Sample[] = Array.from({ length: 56 }, (_, i) => ({
  id: `sample-${i}`,
  name: `Sample ${i}`,
  status: i % 2 ? "Active" : "Inactive",
  amount: i * 100,
  at: i % 2 ? "2026-12-22T00:00:00Z" : "2026-12-21T00:00:00Z",
}));
const columns = [
  fact<Sample>("name", "Name", (r) => r.name),
  fact<Sample>(
    "amount",
    "Amount",
    (r) => `₱${r.amount / 100}`,
    (r) => r.amount,
  ),
];
const html = (query: string) =>
  renderToStaticMarkup(
    createElement(RecordTable<Sample>, {
      id: "samples",
      noun: { one: "record", many: "records" },
      rows,
      columns,
      rowKey: (r) => r.id,
      load: async () => rows,
      initialParams: new URLSearchParams(query),
      filters: [
        { key: "status", label: "Status", value: (r) => r.status },
        ...dateFilters<Sample>((r) => r.at),
      ],
    }),
  );
describe("shared table adapter", () => {
  it("keeps real record links and a detail-button fallback without nested links inside buttons", () => {
    const markup = renderToStaticMarkup(
      createElement(RecordTable<Sample>, {
        id: "links",
        noun: { one: "record", many: "records" },
        rows: rows.slice(0, 2),
        columns,
        rowKey: (r) => r.id,
        load: async () => rows,
        rowHref: (r) => (r.id === "sample-0" ? "/records/sample-0" : null),
      }),
    );
    expect(markup).toContain('href="/records/sample-0"');
    expect(markup).toMatch(/<button[^>]*>Sample 1<\/button>/);
    expect(markup).not.toMatch(/<button[^>]*>\s*<a\b/);
  });
  it("hides retained rows and detail facts when the current read is refused", () => {
    const refused = renderToStaticMarkup(
      createElement(RecordTable<Sample>, {
        id: "refused",
        noun: { one: "record", many: "records" },
        rows,
        columns,
        rowKey: (r) => r.id,
        load: async () => rows,
        error: "Sign in again to view these records.",
        filters: [{ key: "status", label: "Status", value: (r) => r.status }],
      }),
    );
    expect(refused).toContain("Sign in again");
    expect(refused).not.toContain('data-row-key="sample-0"');
    expect(refused).not.toContain("Sample 0");
    expect(refused).not.toContain("56 records");
  });
  it("pages complete results and clamps a removed final page without a dead end", () => {
    const page = html("samples_page=2");
    expect(page).toContain("Showing 51–56 of 56 records");
    expect(page).toContain('data-row-key="sample-55"');
    expect(page).not.toContain('data-row-key="sample-0"');
    expect(html("samples_page=999")).toContain("Showing 51–56 of 56 records");
  });
  it("searches and combines independent filters before counting and paging", () => {
    const filtered = html(
      "samples_status=Active&samples_date_from=2026-12-22&samples_q=Sample&samples_page=2",
    );
    expect(filtered).toContain("28 records");
    expect(filtered).toContain('data-row-key="sample-55"');
    expect(filtered).not.toContain('data-row-key="sample-0"');
    expect(filtered).toContain("Clear all");
    expect(filtered).toContain("Remove Status: Active");
    expect(filtered).toContain("Remove From: Dec 22, 2026");
    expect(filtered).not.toContain("Remove From: 2026-12-22");
  });
  it("sorts numeric values instead of formatted money strings", () => {
    const ordered = sortTableRows(
      [
        { ...rows[0]!, amount: 1000 },
        { ...rows[1]!, amount: 200 },
        { ...rows[2]!, amount: 0 },
      ],
      columns,
      { key: "amount", direction: "asc" },
    );
    expect(ordered.map((r) => r.amount)).toEqual([0, 200, 1000]);
  });
  it("uses inclusive Manila calendar dates across the UTC day boundary", () => {
    const [from, to] = dateFilters<Sample>((r) => r.at);
    const sample = { ...rows[0]!, at: "2026-12-21T16:00:00Z" };
    expect(from!.value(sample)).toBe("2026-12-22");
    expect(from!.match!(sample, "2026-12-22")).toBe(true);
    expect(to!.match!(sample, "2026-12-21")).toBe(false);
    expect(to!.match!(sample, "2026-12-22")).toBe(true);
  });
});
