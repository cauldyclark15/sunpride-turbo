import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RecordsTable, fact, dateFact, matchRecords } from "./records-table";
import { PAGE_SIZE } from "./list-page";
import { sortTableRows } from "./table-model";

type Row = {
  id: string;
  name: string;
  status: string;
  branch: string;
  amount: number;
  date: string;
};
const rows: Row[] = Array.from({ length: PAGE_SIZE * 4 + 3 }, (_, i) => ({
  id: `row-${i + 1}`,
  name: `Sample ${i + 1}`,
  status: i % 2 ? "Active" : "Inactive",
  branch: i < PAGE_SIZE * 3 ? "Cebu" : "Davao",
  amount: i - 30,
  date: `2026-12-${String((i % 23) + 1).padStart(2, "0")}`,
}));
const columns = [
  fact<Row>("name", "Name", (r) => r.name, { primary: true }),
  fact<Row>("status", "Status", (r) => r.status, { filter: "select" }),
  fact<Row>("branch", "Branch", (r) => r.branch, { filter: "select" }),
  fact<Row>("amount", "Amount", (r) => r.amount),
  dateFact<Row>("date", "Date", (r) => r.date),
];
function render(search = "", error?: string) {
  return renderToStaticMarkup(
    <RecordsTable
      id="sample"
      noun={{ one: "record", many: "records" }}
      rows={rows}
      columns={columns}
      rowKey={(r) => r.id}
      load={async () => rows}
      initialParams={new URLSearchParams(search)}
      error={error}
    />,
  );
}

describe("SP-0424 common records adapter", () => {
  it("paginates the complete permitted set with an exact count", () => {
    const html = render("sample.page=5");
    expect(html).toContain(rows.at(-1)!.name);
    expect(html).not.toContain(`>${rows[PAGE_SIZE * 4 - 1]!.name}<`);
    expect(html).toContain(`of ${rows.length} records`);
  });
  it("filters before paging, including legacy lower-case status links", () => {
    const html = render(
      "sample.branch=Cebu&sample.status=active&sample.page=2",
    );
    const matching = rows.filter(
      (r) => r.branch === "Cebu" && r.status === "Active",
    );
    expect(matching.length).toBeGreaterThan(PAGE_SIZE);
    expect(html).toContain(`of ${matching.length} records`);
    expect(html).toContain(matching[PAGE_SIZE]!.name);
    expect(html).toContain(matching.at(-1)!.name);
    expect(html).not.toContain(`>${matching[0]!.name}<`);
    expect(html).not.toContain(rows.find((r) => r.branch === "Davao")!.name);
    expect(html).toContain("Clear all");
  });
  it("searches separate detail columns and intersects every active filter", () => {
    const html = render("sample.q=Davao&sample.status=Active");
    const matching = rows.filter(
      (r) => r.branch === "Davao" && r.status === "Active",
    );
    expect(html).toContain(`of ${matching.length} records`);
    for (const row of matching) expect(html).toContain(row.name);
    for (const row of rows.filter(
      (r) => r.branch === "Davao" && r.status === "Inactive",
    ))
      expect(html).not.toContain(`>${row.name}<`);
  });
  it("keeps multiple table states independent", () => {
    expect(render("other.q=NoMatch&other.page=9")).toContain("Sample 1");
    expect(render("sample.q=NoMatch")).toContain("No record named");
  });
  it("opens a record from URL state without losing its filters or page", () => {
    const html = render(
      "sample.branch=Cebu&sample.page=2&sample.record=row-30",
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="Sample 30"');
    expect(html).toContain("Sample 30");
    expect(html).toContain(
      `of ${rows.filter((r) => r.branch === "Cebu").length} records`,
    );
  });
  it("does not retain rows or their filter options after a failed authorized read", () => {
    const html = render("sample.record=row-1", "Access changed. Try again.");
    expect(html).toContain("Try again");
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain("Sample 1");
    expect(html).not.toContain("Davao");
  });
  it("sorts signed amounts numerically before page slicing", () => {
    expect(
      sortTableRows(rows, columns, { key: "amount", direction: "desc" }).map(
        (r) => r.amount,
      ),
    ).toEqual(rows.map((r) => r.amount).reverse());
  });
  it("uses the same search/filter projection for downloads", () => {
    const hits = matchRecords(rows, columns, "Davao", [
      {
        key: "status",
        label: "Status",
        value: "Active",
        onChange: () => {},
        match: (r, value) => r.status === value,
      },
    ]);
    expect(hits.map((r) => r.id)).toEqual(
      rows
        .filter((r) => r.branch === "Davao" && r.status === "Active")
        .map((r) => r.id),
    );
  });
  it("restores namespaced heading sorting in the initial render", () => {
    const html = render("sample.sortBy=amount&sample.sortDirection=desc");
    const table = html.slice(html.indexOf('data-testid="list-table"'));
    expect(table.indexOf(rows.at(-1)!.name)).toBeLessThan(
      table.indexOf(rows.at(-2)!.name),
    );
    expect(table).toContain('aria-sort="descending"');
  });
  it("keeps an old page link within the current filtered result", () => {
    const html = render("sample.branch=Davao&sample.page=99");
    expect(html).toContain("Showing 51–53 of 53 records");
    expect(html).not.toContain("Showing 4901");
  });
  it("keeps shared paging, filters and downloads with compact drawer rows", () => {
    const html = renderToStaticMarkup(
      <RecordsTable
        id="sample"
        noun={{ one: "record", many: "records" }}
        rows={rows}
        columns={columns}
        rowKey={(r) => r.id}
        load={async () => rows}
        initialParams={new URLSearchParams("sample.branch=Davao&sample.page=2")}
        compactRow={(r) => (
          <div>
            {r.name}
            <button>Edit count</button>
          </div>
        )}
      />,
    );
    expect(html).toContain('data-testid="list-compact"');
    expect(html).not.toContain('data-testid="list-table"');
    expect(html).toContain("Showing 51–53 of 53 records");
    expect(html).toContain("Edit count");
    expect(html).toContain("Download");
    expect(html).toContain(rows.at(-1)!.name);
  });
  it("filters timestamp dates on the Manila date, retaining date-only values", () => {
    const column = dateFact<{ value: string | null }>(
      "date",
      "Date",
      (r) => r.value,
    );
    expect(column.filterValue!({ value: "2026-12-22T20:00:00Z" })).toBe(
      "2026-12-23",
    );
    expect(column.filterValue!({ value: "2026-12-22" })).toBe("2026-12-22");
    expect(column.filterValue!({ value: null })).toBe("");
    expect(column.filterValue!({ value: "invalid date" })).toBe("");
  });
});
