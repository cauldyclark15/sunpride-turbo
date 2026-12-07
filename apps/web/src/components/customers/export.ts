import { apiFetch } from "../../lib/api";
import type { CustomerFilters } from "./customer-list";
import type { CustomerRow, CustomerStatus } from "./model";

export const CUSTOMER_EXPORT_LIMIT = 50_000;
const PAGE_LIMIT = 200;

/** Shared by the visible list and exports so every filter has the same meaning. */
export function customerListQuery(
  q: string,
  status: CustomerStatus | null,
  filters: CustomerFilters,
  awaitingApproval = false,
) {
  return {
    q: q || undefined,
    status: status ?? undefined,
    ...filters,
    awaitingApproval: awaitingApproval ? "true" : undefined,
  };
}

export type CustomerExportQuery = ReturnType<typeof customerListQuery>;
export type CustomerExportColumn = {
  label: string;
  text?: (row: CustomerRow) => string;
};
export type CustomerExportPage = {
  rows: CustomerRow[];
  nextCursor: string | null;
};

/** Use the same authorized reader, without the screen's page offset. Never download a partial list. */
export async function collectCustomers(
  query: CustomerExportQuery,
  signal?: AbortSignal,
  read = (cursor: string | null) =>
    apiFetch<CustomerExportPage>("/api/v1/customers", {
      query: { ...query, limit: PAGE_LIMIT, cursor },
      signal,
    }),
): Promise<CustomerRow[]> {
  const rows: CustomerRow[] = [];
  const ids = new Set<string>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  for (;;) {
    signal?.throwIfAborted();
    const page = await read(cursor);
    signal?.throwIfAborted();
    if (
      !Array.isArray(page.rows) ||
      page.rows.length > PAGE_LIMIT ||
      (page.nextCursor !== null && typeof page.nextCursor !== "string")
    )
      throw new Error("The customer list could not be read. Please try again.");
    for (const row of page.rows) {
      if (!row.id || ids.has(row.id))
        throw new Error(
          "The customer list changed. Please try exporting again.",
        );
      ids.add(row.id);
      rows.push(row);
    }
    if (
      rows.length > CUSTOMER_EXPORT_LIMIT ||
      (rows.length === CUSTOMER_EXPORT_LIMIT && page.nextCursor !== null)
    )
      throw new Error(
        "Export up to 50,000 customers at a time. Narrow the filters.",
      );
    if (page.nextCursor === null) return rows;
    if (!page.rows.length || !page.nextCursor || cursors.has(page.nextCursor))
      throw new Error("The customer list did not finish. Please try again.");
    cursors.add(page.nextCursor);
    cursor = page.nextCursor;
  }
}

export function customerExportGrid(
  columns: CustomerExportColumn[],
  rows: CustomerRow[],
): string[][] {
  const included = columns.filter((c) => c.text);
  return [
    included.map((c) => c.label),
    ...rows.map((row) => included.map((c) => c.text!(row))),
  ];
}

/** Lazy-loaded, as with the customer upload template. Strings stay text, never formulas. */
export async function customerExportXlsx(grid: string[][]) {
  if (grid.some((row) => row.some((value) => value.length > 32767)))
    throw new Error(
      "A value is too long for Excel. Choose Export CSV instead.",
    );
  const { default: ExcelJS } = await import("exceljs");
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Customers", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  for (const [i, label] of (grid[0] ?? []).entries()) {
    const column = sheet.getColumn(i + 1);
    column.numFmt = "@";
    column.width = Math.min(45, Math.max(18, label.length + 4));
  }
  sheet.addRows(grid);
  sheet.getRow(1).font = { bold: true };
  if (grid[0]?.length)
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: grid.length, column: grid[0].length },
    };
  return workbook.xlsx.writeBuffer();
}
