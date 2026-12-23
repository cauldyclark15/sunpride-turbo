"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { isValidElement, useMemo, useState, type ReactNode } from "react";
import { apiFetch } from "../../../lib/api";
import { humanize } from "../format";
import { StatusChip } from "./status";
import { ReportTable, type ReportFilter } from "../../list-page/report-table";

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

/** Unmigrated callers retain their existing phone folding until their source adapter is ready. */
export const PHONE_CARD_FIGURES = 4;
export function phoneExtra(index: number, count: number) {
  return index > PHONE_CARD_FIGURES && index < count - 1;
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
  const adapted = columns.map((c) => ({
    ...c,
    sortValue: c.sort,
    text: c.text ?? ((row: T) => literalCellText(c.render(row))),
  }));
  const choices =
    filters ??
    adapted
      .filter((c) =>
        /^(status|territory|branch|channel|agent|seller|person|category)$/.test(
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
          (csvHref ? (signal) => readReportRows<T>(csvHref, signal) : undefined)
        }
        scope={scope ?? csvHref}
        filters={choices}
      />
      {!rows.length && empty ? <div className="mt-3">{empty}</div> : null}
      {footer}
    </div>
  );
}

function compare(a: number | string | null, b: number | string | null) {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b));
}

/** Existing callers remain unchanged until their complete-report read is wired. */
export function DrillTable<T>({
  label,
  columns,
  rows,
  rowKey,
  rowHref,
  csvHref,
  empty,
  initialSort,
  footer,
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
}) {
  const router = useRouter();
  const [sort, setSort] = useState(initialSort ?? null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const folds = columns.length > PHONE_CARD_FIGURES + 2;
  const toggle = (key: string) =>
    setExpanded((prior) => {
      const next = new Set(prior);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const column = columns.find((c) => c.key === sort.key);
    if (!column?.sort) return rows;
    const pick = column.sort;
    const out = [...rows].sort((a, b) => compare(pick(a), pick(b)));
    return sort.dir === "desc" ? out.reverse() : out;
  }, [rows, columns, sort]);
  return (
    <div className="min-w-0">
      {csvHref ? (
        <div className="ck-noprint mb-2 flex justify-end px-4 sm:px-5">
          <ExportTools csvHref={csvHref} />
        </div>
      ) : null}
      {sorted.length === 0 && empty ? (
        <div className="px-4 pb-4 sm:px-5">{empty}</div>
      ) : (
        <div className="ck-scroll overflow-x-auto">
          <table
            className="ck-table w-full border-collapse text-[13px]"
            aria-label={label}
          >
            <thead>
              <tr className="border-y border-separator text-left">
                {columns.map((column) => {
                  const active = sort?.key === column.key;
                  return (
                    <th
                      key={column.key}
                      scope="col"
                      aria-sort={
                        active
                          ? sort?.dir === "asc"
                            ? "ascending"
                            : "descending"
                          : undefined
                      }
                      className={`${column.wrap ? "" : "whitespace-nowrap"} px-3 py-2 align-bottom text-[11px] font-semibold uppercase leading-tight tracking-wider text-muted first:min-w-44 first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5 ${column.align === "right" ? "text-right" : ""}`}
                    >
                      {column.sort ? (
                        <button
                          type="button"
                          className={`inline-flex items-center gap-1 uppercase hover:text-foreground ${column.align === "right" ? "flex-row-reverse text-right" : "text-left"}`}
                          onClick={() =>
                            setSort((prior) => ({
                              key: column.key,
                              dir:
                                prior?.key === column.key &&
                                prior.dir === "desc"
                                  ? "asc"
                                  : "desc",
                            }))
                          }
                        >
                          {column.label}
                          {active ? (
                            <span aria-hidden className="text-[10px]">
                              {sort?.dir === "asc" ? "▲" : "▼"}
                            </span>
                          ) : null}
                        </button>
                      ) : (
                        column.label
                      )}
                    </th>
                  );
                })}
                {folds ? <th data-phone-more="" aria-hidden /> : null}
              </tr>
            </thead>
            <tbody>
              {sorted.map((row) => {
                const href = rowHref?.(row) ?? null,
                  key = rowKey(row),
                  open = expanded.has(key);
                return (
                  <tr
                    key={key}
                    data-href={href ?? undefined}
                    data-expanded={open ? "" : undefined}
                    onClick={
                      href
                        ? (event) => {
                            if (
                              (event.target as HTMLElement).closest("a,button")
                            )
                              return;
                            router.push(href, { scroll: false });
                          }
                        : undefined
                    }
                    className={`border-b border-separator align-top last:border-b-0 ${href ? "cursor-pointer hover:bg-default-soft/60" : ""}`}
                  >
                    {columns.map((column, index) => (
                      <td
                        key={column.key}
                        data-label={column.label}
                        data-primary={column.primary ? "" : undefined}
                        data-extra={
                          folds && phoneExtra(index, columns.length)
                            ? ""
                            : undefined
                        }
                        className={`px-3 py-2.5 tabular-nums first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5 ${column.align === "right" ? "text-right" : ""} ${index === 0 || column.wrap ? "" : "sm:whitespace-nowrap"}`}
                      >
                        {index === 0 && href ? (
                          <Link
                            href={href}
                            scroll={false}
                            className="font-medium text-foreground hover:underline"
                          >
                            {column.render(row)}
                          </Link>
                        ) : (
                          column.render(row)
                        )}
                      </td>
                    ))}
                    {folds ? (
                      <td data-phone-more="" data-label="">
                        <button
                          type="button"
                          aria-expanded={open}
                          onClick={() => toggle(key)}
                          className="text-left text-[13px] font-medium text-muted underline-offset-2 hover:text-foreground hover:underline"
                        >
                          {open
                            ? "Show fewer figures"
                            : `Show all ${columns.length - 1} figures`}
                        </button>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {footer}
    </div>
  );
}
