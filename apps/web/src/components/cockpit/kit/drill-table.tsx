"use client";

import Link from "next/link";
import { isValidElement, type ReactNode } from "react";
import { apiFetch } from "../../../lib/api";
import { humanize } from "../format";
import { StatusChip } from "./status";
import { ReportTable, type ReportFilter } from "../../list-page/report-table";
import { useFreshRows } from "../../list-page/fresh-rows";

export type DrillColumn<T> = {
  key: string;
  label: string;
  align?: "left" | "right";
  render: (row: T) => ReactNode;
  sort?: (row: T) => number | string | null;
  /** Plain formatted cell, required for rich components without literal children. */
  text?: (row: T) => string;
  primary?: boolean;
  wrap?: boolean;
};
export type Crumb = { label: string; href: string; current: boolean };
export function Breadcrumbs({ items }: { items: Crumb[] }) {
  if (items.length <= 1) return null;
  return (
    <nav aria-label="Drill path" className="text-[13px]">
      <ol className="flex flex-wrap items-center gap-1 text-muted">
        {items.map((item, index) => (
          <li key={item.href} className="inline-flex items-center gap-1">
            {index ? <span aria-hidden>›</span> : null}
            {item.current ? (
              <span aria-current="page" className="font-medium text-foreground">
                {item.label}
              </span>
            ) : (
              <Link href={item.href} className="hover:text-foreground">
                {item.label}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
const toolClass =
  "inline-flex h-8 items-center rounded-lg border border-border bg-surface px-3 text-[13px] font-medium text-foreground hover:bg-default-soft";
/** Kept for non-table, multi-sheet report exports. Tables own their Download control. */
export function ExportTools({ csvHref }: { csvHref: string }) {
  return (
    <span className="ck-noprint inline-flex gap-2">
      <a
        href={csvHref.replace(/([?&])format=csv(?=&|$)/, "$1format=xlsx")}
        download
        data-xlsx
        className={toolClass}
      >
        Download Excel
      </a>
      <button
        type="button"
        onClick={() => window.print()}
        className={toolClass}
      >
        Print
      </button>
    </span>
  );
}

/** Read literal presentation only. Never execute a component to extract its text. */
export function literalCellText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean")
    return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(literalCellText).join("");
  if (
    isValidElement<{ status?: string; label?: string }>(node) &&
    node.type === StatusChip
  )
    return node.props.label ?? humanize(node.props.status);
  if (
    isValidElement<{ children?: ReactNode; "aria-hidden"?: boolean | "true" }>(
      node,
    )
  ) {
    if (
      node.props["aria-hidden"] === true ||
      node.props["aria-hidden"] === "true"
    )
      return "";
    return literalCellText(node.props.children);
  }
  return "";
}

/** A fresh authorized JSON read of the same report period and scope. */
export async function readReportRows<T>(
  href: string,
  signal: AbortSignal,
): Promise<T[]> {
  const url = new URL(href, window.location.origin);
  url.searchParams.delete("format");
  const data = await apiFetch<{ rows: T[]; truncated?: boolean }>(
    `${url.pathname}${url.search}`,
    { signal },
  );
  if (!Array.isArray(data.rows) || data.truncated)
    throw new Error(
      "The complete list is unavailable. Change the period and try again.",
    );
  return data.rows;
}

/** Compatibility adapter; rendering, state, paging and downloads belong to SP-0421. */
export function SharedDrillTable<T>({
  label,
  columns,
  rows,
  rowKey,
  rowHref,
  csvHref,
  empty,
  initialSort,
  footer,
  loadRows,
  filters,
  scope,
}: {
  label: string;
  columns: DrillColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  rowHref?: (row: T) => string | null;
  csvHref?: string;
  empty?: ReactNode;
  initialSort?: { key: string; dir: "asc" | "desc" };
  footer?: ReactNode;
  loadRows?: (signal: AbortSignal) => Promise<T[]>;
  filters?: ReportFilter<T>[];
  scope?: string;
}) {
  const reread = useFreshRows(rows);
  const adapted = columns.map((c) => ({
    ...c,
    sortValue: c.sort,
    text: c.text ?? ((row: T) => literalCellText(c.render(row))),
  }));
  const choices =
    filters ??
    adapted
      .filter((c) =>
        /^(status|territory|branch|channel|agent|seller|person|category|outcome|plan)$/.test(
          c.key,
        ),
      )
      .map((c) => ({ key: c.key, label: c.label, text: c.text }));
  return (
    <div className="min-w-0 p-4 sm:p-5">
      <ReportTable
        id={`report-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
        label={label}
        rows={rows}
        columns={adapted}
        rowKey={rowKey}
        rowHref={rowHref}
        initialSort={
          initialSort
            ? { key: initialSort.key, direction: initialSort.dir }
            : undefined
        }
        loadRows={
          loadRows ??
          (csvHref ? (signal) => readReportRows<T>(csvHref, signal) : reread)
        }
        scope={scope ?? csvHref}
        filters={choices}
      />
      {!rows.length && empty ? <div className="mt-3">{empty}</div> : null}
      {footer}
    </div>
  );
}
