"use client";

import { isValidElement, type ReactNode } from "react";
import type { ReportColumn } from "../../lib/report-csv";
import type { ListColumn } from "./list-page";
import { RecordTable, type RecordFilter } from "./record-table";

export type DataColumn<Row> = {
  key: string;
  label: string;
  render: (row: Row) => ReactNode;
  align?: "left" | "right";
  primary?: boolean;
  /** Plain words for search, sorting and files, when the cell is not literal text. */
  text?: (row: Row) => string;
  sortValue?: ListColumn<Row>["sortValue"];
  /** Offer this column under Filters. */
  filter?: boolean;
};

/** The words a cell shows, read from its literal children (never by running components). */
export function cellText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) {
    let out = "";
    let element = false;
    for (const child of node) {
      const text = cellText(child);
      if (!text) continue;
      // "{done}/{planned}" stays together; separate blocks get a space.
      if (out && (element || isValidElement(child))) out += " ";
      out += text;
      element = isValidElement(child);
    }
    return out;
  }
  if (isValidElement<{ children?: ReactNode }>(node))
    return cellText(node.props.children);
  return "";
}

const EMPTY = "Not set";

/** One fact per column, shown in the shared table (SP-0426). */
export function DataTable<Row extends { id: string }>({
  id,
  noun,
  many,
  columns,
  rows,
  load,
  onRow,
  rowHref,
  totals,
  downloadColumns,
}: {
  id: string;
  noun: string;
  many?: string;
  columns: DataColumn<Row>[];
  rows: Row[];
  /** A fresh read for downloads; without one the live list on screen is used. */
  load?: (signal: AbortSignal) => Promise<Row[]>;
  onRow?: (row: Row) => void;
  rowHref?: (row: Row) => string;
  totals?: ReactNode;
  /** When a file must carry more than the screen (report date, filters). */
  downloadColumns?: ReportColumn<Row>[];
}) {
  const adapted: ListColumn<Row>[] = columns.map((column) => {
    if (column.label === "") return { ...column, actions: true };
    return {
      ...column,
      text:
        column.text ??
        ((row: Row) => cellText(column.render(row)).trim() || EMPTY),
    };
  });
  const filters: RecordFilter<Row>[] = adapted.flatMap((column, index) =>
    columns[index]!.filter
      ? [{ key: column.key, label: column.label, value: column.text! }]
      : [],
  );
  return (
    <div className="min-w-0 p-3">
      <RecordTable<Row>
        id={id}
        noun={{ one: noun, many: many ?? `${noun}s` }}
        rows={rows}
        columns={adapted}
        rowKey={(row) => row.id}
        filters={filters}
        load={load ?? (async () => rows)}
        onRow={onRow ? (row) => onRow(row) : undefined}
        rowHref={rowHref}
        totals={totals}
        downloadColumns={downloadColumns}
      />
    </div>
  );
}
