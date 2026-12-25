"use client";

import { isValidElement, type ReactNode } from "react";
import type { ReportColumn } from "../../lib/report-csv";
import type { ListColumn } from "./list-page";
import { RecordTable, type RecordFilter } from "./record-table";
import type { ActiveFilter } from "./table-model";
import { useFreshRows } from "./fresh-rows";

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

const words = <Row,>(column: DataColumn<Row>) =>
  column.text ?? ((row: Row) => cellText(column.render(row)).trim() || EMPTY);

/** Every screen column, then facts that belong to the whole report. */
export function withReportFacts<Row>(
  columns: DataColumn<Row>[],
  facts: [label: string, value: string | number | null | undefined][],
): ReportColumn<Row>[] {
  return [
    ...columns.map((column) => ({
      label: column.label,
      text: words(column),
    })),
    ...facts.map(([label, value]) => ({ label, text: () => value })),
  ];
}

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
  fileName,
  truncated,
  externalFilters,
  onClearExternal,
  search,
  filterPanel,
}: {
  id: string;
  noun: string;
  many?: string;
  columns: DataColumn<Row>[];
  rows: Row[];
  /**
   * A fresh, complete read for downloads. Without one, everything on screen is
   * read again first, so only pass rows that are the whole list.
   */
  load?: (signal: AbortSignal, scope: "all" | "filtered") => Promise<Row[]>;
  onRow?: (row: Row) => void;
  rowHref?: (row: Row) => string;
  totals?: ReactNode;
  /** When a file must carry more than the screen (report date, filters). */
  downloadColumns?: ReportColumn<Row>[];
  fileName?: string;
  /** The server cut this list short: refuse to download it as if complete. */
  truncated?: boolean;
  /** Filters the page applies itself, shown as tags beside the table's own. */
  externalFilters?: ActiveFilter[];
  onClearExternal?: () => void;
  search?: {
    value: string;
    onSearch: (value: string) => void;
    placeholder: string;
  };
  filterPanel?: { node: ReactNode; active: number };
}) {
  const reread = useFreshRows(rows, truncated);
  const adapted: ListColumn<Row>[] = columns.map((column) => {
    if (column.label === "") return { ...column, actions: true };
    return {
      ...column,
      text: words(column),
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
        load={load ?? reread}
        externalFilters={externalFilters}
        onClearExternal={onClearExternal}
        search={search}
        filterPanel={filterPanel}
        onRow={onRow ? (row) => onRow(row) : undefined}
        rowHref={rowHref}
        totals={totals}
        downloadColumns={downloadColumns}
        fileName={fileName}
      />
    </div>
  );
}
