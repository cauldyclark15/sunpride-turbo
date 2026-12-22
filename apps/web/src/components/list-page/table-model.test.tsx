import { describe, expect, it } from "vitest";
import { readSheet } from "read-excel-file/node";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import {
  collectTablePages,
  filterTableRows,
  sortTableRows,
} from "./table-model";
import { ListPage, type ListColumn } from "./list-page";
import { tableWorkbook } from "./table-download";
import { reportCsv } from "../../lib/report-csv";

type Row = {
  id: string;
  name: string;
  amount: number | null;
  date: string;
  status: string;
};
const rows: Row[] = Array.from({ length: 123 }, (_, i) => ({
  id: String(i),
  name: `Store ${i}`,
  amount: i === 5 ? null : i * 100,
  date: `2026-12-${String(1 + (i % 22)).padStart(2, "0")}`,
  status: i % 2 ? "active" : "inactive",
}));
const columns: ListColumn<Row>[] = [
  {
    key: "name",
    label: "Name",
    primary: true,
    render: (r) => r.name,
    text: (r) => r.name,
  },
  {
    key: "amount",
    label: "Amount",
    render: (r) => r.amount,
    text: (r) =>
      r.amount === null ? "Unknown" : `₱${(r.amount / 100).toFixed(2)}`,
    sortValue: (r) => r.amount,
  },
  {
    key: "date",
    label: "Date",
    render: (r) => r.date,
    text: (r) => r.date,
    sortValue: (r) => r.date,
  },
];

describe("SP-0421 complete shared tables", () => {
  it("sorts all pages naturally and numerically, keeps zero real and missing last", () => {
    const names = sortTableRows(rows, columns, {
      key: "name",
      direction: "asc",
    });
    expect(names.slice(0, 12).map((r) => r.name)).toEqual(
      Array.from({ length: 12 }, (_, i) => `Store ${i}`),
    );
    const desc = sortTableRows(rows, columns, {
      key: "amount",
      direction: "desc",
    });
    expect(desc[0]?.amount).toBe(12200);
    expect(desc.at(-2)?.amount).toBe(0);
    expect(desc.at(-1)?.amount).toBeNull();
    expect(desc.slice(50, 100)).toHaveLength(50);
    expect(desc.slice(100)).toHaveLength(23);
    expect(rows[0]?.id).toBe("0");
  });
  it("sorts dates in calendar order, keeping equal values stable", () => {
    const sorted = sortTableRows(rows, columns, {
      key: "date",
      direction: "asc",
    });
    expect(sorted[0]?.date).toBe("2026-12-01");
    expect(sorted.at(-1)?.date).toBe("2026-12-22");
    expect(
      sorted.filter((r) => r.date === "2026-12-01").map((r) => r.id),
    ).toEqual(["0", "22", "44", "66", "88", "110"]);
  });
  it("combines filters before paging and removes them independently", () => {
    const status = {
      key: "status",
      label: "Status",
      value: "active",
      onChange: () => {},
      match: (r: Row, v: string) => r.status === v,
    };
    const date = {
      key: "date",
      label: "From",
      value: "2026-12-10",
      onChange: () => {},
      match: (r: Row, v: string) => r.date >= v,
    };
    expect(filterTableRows(rows, [status])).toHaveLength(61);
    const both = filterTableRows(rows, [status, date]);
    expect(both.length).toBeGreaterThan(0);
    expect(
      both.every((r) => r.status === "active" && r.date >= date.value),
    ).toBe(true);
    expect(
      filterTableRows(rows, [
        { ...status, value: "" },
        { ...date, value: "" },
      ]),
    ).toHaveLength(123);
  });
  it("collects every cursor including an empty filtered page", async () => {
    const seen: (string | null)[] = [];
    const all = await collectTablePages(
      async (cursor) => {
        seen.push(cursor);
        return cursor === null
          ? { rows: rows.slice(0, 50), next: "empty" }
          : cursor === "empty"
            ? { rows: [], next: "last" }
            : { rows: rows.slice(50), next: null };
      },
      (r) => r.id,
    );
    expect(all).toEqual(rows);
    expect(seen).toEqual([null, "empty", "last"]);
  });
  it("fails on duplicate records, stalled cursors, later denial and cancellation", async () => {
    await expect(
      collectTablePages(
        async (cursor) => ({
          rows: [rows[0]!],
          next: cursor === null ? "a" : null,
        }),
        (r) => r.id,
      ),
    ).rejects.toThrow("changed");
    await expect(
      collectTablePages(
        async () => ({ rows: [], next: "same" }),
        (r: Row) => r.id,
      ),
    ).rejects.toThrow("finish");
    await expect(
      collectTablePages(
        async (cursor) => {
          if (cursor) throw new Error("Refused");
          return { rows: [rows[0]!], next: "later" };
        },
        (r) => r.id,
      ),
    ).rejects.toThrow("Refused");
    const controller = new AbortController();
    controller.abort();
    await expect(
      collectTablePages(
        async () => ({ rows: [], next: null }),
        (r: Row) => r.id,
        controller.signal,
      ),
    ).rejects.toThrow();
  });
  it("uses the same headers and text values in real Excel and safe CSV, retaining zeroes and no formulas", async () => {
    const records = [
      {
        id: "0007",
        name: "=SUM(1,2)",
        amount: 0,
        date: "Dec 23, 2026",
        status: "active",
      },
    ];
    const report = [
      { label: "Code", text: (r: Row) => r.id },
      ...columns.map((c) => ({ label: c.label, text: c.text! })),
    ];
    const buffer = await tableWorkbook(report, records);
    expect(
      (await readSheet(Buffer.from(buffer))).map((r) => r.map(String)),
    ).toEqual([
      ["Code", "Name", "Amount", "Date"],
      ["0007", "=SUM(1,2)", "₱0.00", "Dec 23, 2026"],
    ]);
    const csv = reportCsv(report, records);
    expect(csv).toContain('"0007"');
    expect(csv).toContain('"\'=SUM(1,2)"');
    expect(csv).toContain('"₱0.00"');
    await expect(
      tableWorkbook(report, [{ ...records[0]!, name: "x".repeat(32768) }]),
    ).rejects.toThrow("CSV");
  });
  it("supports a report/record child table with full-result totals and all details on cards", () => {
    const html = renderToStaticMarkup(
      createElement(ListPage<Row>, {
        noun: { one: "line", many: "lines" },
        rows,
        total: rows.length,
        paginate: true,
        page: 3,
        pageSize: 50,
        onPage: () => {},
        q: "",
        onSearch: () => {},
        searchPlaceholder: "Search lines",
        columns,
        rowKey: (r) => r.id,
        totals: createElement("strong", null, "Full report total"),
        onRow: () => {},
      }),
    );
    expect(html).toContain("Showing 101–123 of 123 lines");
    expect(html).toContain("Store 122");
    expect(html).not.toContain(">Store 99<");
    expect(html).toContain("Full report total");
    expect(html).toContain("sm:sticky sm:left-0");
    expect(html).toContain("Sort by");
    expect(html).not.toContain("truncate");
    expect(html).not.toContain(">Open<");
  });
  it("provides one shared failure with a retry and never renders refused rows", () => {
    const html = renderToStaticMarkup(
      createElement(ListPage<Row>, {
        noun: { one: "line", many: "lines" },
        rows,
        total: rows.length,
        page: 1,
        onPage: () => {},
        q: "",
        onSearch: () => {},
        searchPlaceholder: "Search lines",
        columns,
        rowKey: (r) => r.id,
        error: "Refused",
        onRetry: () => {},
      }),
    );
    expect(html).toContain("Could not load lines. Try again.");
    expect(html).toContain(">Try again<");
    expect(html).not.toContain("Store 0");
  });
});
