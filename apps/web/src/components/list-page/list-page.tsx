"use client";

/**
 * ListPage — shared search, add, filters, selection, export and paging. Callers
 * may lead with a visual summary and opt into compact rows (SP-0371).
 *
 * URL state is owned by the caller (use `?q`, `?page`, `?filter`-style params) so
 * reload/back/forward work; ListPage only renders and reports changes.
 *
 *   <ListPage
 *     noun={{ one: "store", many: "stores" }}
 *     rows={data?.rows ?? null} total={data?.total ?? null}
 *     page={readPage(params)} onPage={(n) => set({ page: n > 1 ? String(n) : null })}
 *     q={params.get("q") ?? ""} onSearch={(q) => set({ q: q || null, page: null }, { replace: true })}
 *     searchPlaceholder="Search by store name or code"
 *     onAdd={canAdd ? (name) => openAddSheet(name) : undefined}   // name = the search text on an empty result
 *     columns={[{ key: "name", label: "Store", primary: true, render: (r) => r.name, text: (r) => r.name }, …]}
 *     rowKey={(r) => r.id} rowHref={(r) => `/customers/customer?storeId=${r.id}`}
 *     bulkActions={[{ label: "Archive", run: (rows) => … }]}        // "Export selected" is built in
 *   />
 *
 * Phone width: rows become cards and Add floats above the phone tab bar.
 */

import { actionErrorMessage } from "../../lib/api/errors";
import { formatDate } from "../../lib/format";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { reportCsv, type ReportColumn } from "../../lib/report-csv";
import { downloadCsv } from "../../lib/import-csv-export";
import { usePageSelection } from "./selection";
import { TableDownloadButton, type TableDownload } from "./table-download";
import {
  filterTableRows,
  sortTableRows,
  type TableFilter,
  type ActiveFilter,
} from "./table-model";
import { useTableLocation, setTableLocation } from "./table-location";

export type ListColumn<T> = {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  /** Plain text for Export selected; columns without it are left out of the file. */
  text?: (row: T) => string;
  /** Raw numeric/date/text value, before formatting, for whole-result sorting. */
  sortValue?: (row: T) => string | number | null | undefined;
  /** The row title (bold, first on a phone card). */
  primary?: boolean;
  align?: "left" | "right";
  /**
   * Row buttons. The column grows to fit its buttons (wrapping them only when
   * the window is narrow) and is never cut off. Columns with an empty label
   * are treated as button columns.
   */
  actions?: boolean;
  /** Grid track for this column from sm up, e.g. "minmax(18rem,auto)". */
  width?: string;
};

/** Button columns size to their buttons instead of clipping them. */
export function isActionColumn<T>(column: ListColumn<T>) {
  return column.actions ?? column.label === "";
}

export type ListFilter = { id: string; label: string; count?: number | null };

export type BulkAction<T> = {
  label: string;
  run: (rows: T[]) => void | Promise<void>;
};

export const PAGE_SIZE = 50;

/** ?page= as a whole number from 1; anything else is page 1. */
export function readPage(params: URLSearchParams): number {
  const n = Number(params.get("page") ?? "1");
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

/**
 * The L1 count line. With a known total: "Showing 1–50 of 312 stores". Cursor
 * lists that do not know the total pass `range` instead: "Showing 26–50
 * products · more on the next page" (or "of 50" once the last page is reached).
 */
export function countLine(
  noun: { one: string; many: string },
  total: number | null,
  page: number,
  pageSize: number,
  range?: { from: number; to: number; more: boolean } | null,
): string | null {
  if (range) {
    if (range.to < range.from) return null;
    const word = !range.more && range.to === 1 ? noun.one : noun.many;
    return range.more
      ? `Showing ${range.from}–${range.to} ${word} · more on the next page`
      : `Showing ${range.from}–${range.to} of ${range.to.toLocaleString("en-PH")} ${word}`;
  }
  if (!total) return total === 0 ? `0 ${noun.many}` : null;
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return `Showing ${from}–${to} of ${total.toLocaleString("en-PH")} ${total === 1 ? noun.one : noun.many}`;
}

/** The `range` a cursor list passes to ListPage (page is 1-based; null until the page has loaded). */
export function cursorRange(
  page: number,
  pageSize: number,
  page_?: { page: unknown[]; isDone: boolean } | null,
): { from: number; to: number; more: boolean } | null {
  if (!page_) return null;
  return {
    from: (page - 1) * pageSize + 1,
    to: (page - 1) * pageSize + page_.page.length,
    more: !page_.isDone,
  };
}

/** Page numbers to show: first, last, and one either side of the current page. */
export function pageNumbers(page: number, pages: number): Array<number | "…"> {
  const out: Array<number | "…"> = [];
  for (let n = 1; n <= pages; n++) {
    if (n === 1 || n === pages || Math.abs(n - page) <= 1) out.push(n);
    else if (out[out.length - 1] !== "…") out.push("…");
  }
  return out;
}

/** CSV text of the chosen rows, using each column's `text`. */
export function toCsv<T>(columns: ListColumn<T>[], rows: T[]): string {
  return reportCsv(
    columns
      .filter((column) => column.text)
      .map((column) => ({
        label: column.label,
        text: column.text!,
      })),
    rows,
  );
}

export function PlusIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="M10 4v12M4 10h12" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      <circle cx="9" cy="9" r="5.5" />
      <path d="m13.2 13.2 3.3 3.3" />
    </svg>
  );
}

/** Search box that reports after 250ms of no typing (Enter reports at once). Shared by lists outside ListPage. */
export function SearchBox({
  q,
  placeholder,
  onSearch,
}: {
  q: string;
  placeholder: string;
  onSearch: (q: string) => void;
}) {
  const [text, setText] = useState(q);
  const last = useRef(q);
  useEffect(() => {
    if (q !== last.current) {
      last.current = q;
      setText(q);
    }
  }, [q]);
  useEffect(() => {
    const next = text.trim();
    if (next === last.current) return;
    const id = setTimeout(() => {
      last.current = next;
      onSearch(next);
    }, 250);
    return () => clearTimeout(id);
  }, [text, onSearch]);
  return (
    <div
      data-telemetry="off"
      role="search"
      className="relative col-span-2 min-w-0 flex-1"
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        // Tables can be inside an editor. Searching must never submit its form.
        event.preventDefault();
        last.current = text.trim();
        onSearch(text.trim());
      }}
    >
      <SearchIcon />
      <input
        type="search"
        aria-label={placeholder}
        data-testid="list-search"
        placeholder={placeholder}
        value={text}
        autoComplete="off"
        onChange={(event) => setText(event.target.value)}
        className="h-12 w-full !rounded-xl !pl-11 !text-[16px]"
      />
    </div>
  );
}

export function ListPageFailure({
  noun,
  onRetry,
  detail,
}: {
  noun: string;
  onRetry?: () => void;
  detail?: string;
}) {
  return (
    <div role="alert" className="rounded-xl border border-border p-4">
      <p>Could not load {noun}. Try again.</p>
      {detail ? <p className="mt-1 text-sm text-muted">{detail}</p> : null}
      {onRetry ? (
        <button
          type="button"
          className="mt-2 h-11 rounded-lg border border-border px-4"
          onClick={onRetry}
        >
          Try again
        </button>
      ) : (
        <p>Refresh this page to try again.</p>
      )}
    </div>
  );
}

export function ListPage<T>({
  noun,
  rows,
  total,
  page,
  pageSize = PAGE_SIZE,
  onPage,
  q,
  onSearch,
  searchPlaceholder,
  onAdd,
  addLabel,
  filters,
  filterLabel = "Status",
  allCount,
  filter = null,
  onFilter,
  onClearFilters,
  onClearAll,
  columns,
  exportColumns,
  rowKey,
  rowHref,
  rowEnd,
  bulkActions = [],
  exportName,
  onExportAll,
  selectionScope,
  loading = false,
  range,
  filterPanel,
  compactRow,
  empty,
  paginate = false,
  stateKey,
  initialSort,
  tableFilters = [],
  activeFilters = [],
  download,
  onRow,
  error,
  onRetry,
  totals,
  children,
  legacySelectedExport = true,
  pageOwnsSearch = false,
  sortPrefix = "",
  pageQueryKey,
}: {
  noun: { one: string; many: string };
  rows: T[] | null;
  total: number | null;
  page: number;
  pageSize?: number;
  onPage: (page: number) => void;
  q: string;
  onSearch: (q: string) => void;
  searchPlaceholder: string;
  /** Opens the add form; gets the search text when offered from an empty result. Omit to hide Add. */
  onAdd?: (name: string) => void;
  addLabel?: string;
  filters?: ListFilter[];
  filterLabel?: string;
  /** Count shown on the "All" chip (WEB-040). */
  allCount?: number | null;
  filter?: string | null;
  onFilter?: (id: string | null) => void;
  /** Clears caller-owned dropdown filters as well as the status chip. */
  onClearFilters?: () => void;
  /** Atomic URL update for search plus every filter. */
  onClearAll?: () => void;
  columns: ListColumn<T>[];
  /** Separate report fields when a display cell groups several values. */
  exportColumns?: ReportColumn<T>[];
  rowKey: (row: T) => string;
  rowHref?: (row: T) => string | null;
  /** Always-visible control at the row end (e.g. an Edit button); sits outside the row link. */
  rowEnd?: (row: T) => ReactNode;
  bulkActions?: BulkAction<T>[];
  exportName?: string;
  /** Downloads the complete filtered list, independently of the visible page. */
  onExportAll?: () => Promise<void>;
  /** Opt in to cross-page selection; change this key when filters or access change. */
  selectionScope?: string;
  loading?: boolean;
  /** Cursor lists without a total: the rows shown and whether more follow (L1). */
  range?: { from: number; to: number; more: boolean } | null;
  /**
   * Extra filter controls (dropdowns). They fold behind a
   * "Filters" toggle so the search and the rows stay on the first screen.
   */
  filterPanel?: { node: ReactNode; active: number };
  /** Presentation only; retain columns for the unchanged selection/export contract. */
  compactRow?: (row: T) => ReactNode;
  /** Default empty queue guidance; never replaces a filtered or paged result. */
  empty?: { title: string; detail: string; action?: ReactNode };
  /** Complete authorized result. Shared sorting/filtering runs BEFORE paging. */
  paginate?: boolean;
  /** Independent URL state for pages with several tables. Existing lists keep their keys. */
  stateKey?: string;
  initialSort?: { key: string; direction: "asc" | "desc" };
  tableFilters?: TableFilter<T>[];
  activeFilters?: ActiveFilter[];
  download?: TableDownload<T>;
  onRow?: (row: T) => void;
  error?: string;
  onRetry?: () => void;
  /** Full-result report totals, supplied by the report authority, not a page sum. */
  totals?: ReactNode;
  /** Summary tiles/charts stay above the toolbar and table. */
  children?: ReactNode;
  /** The page already has the search box and filters; do not show a second set. */
  pageOwnsSearch?: boolean;
  /** Legacy page-local CSV is disabled by complete-report adapters. */
  legacySelectedExport?: boolean;
  /** Embedded adapters retain their existing URL keys. stateKey takes priority. */
  sortPrefix?: string;
  pageQueryKey?: string;
}) {
  const location = useTableLocation();
  const sortKey = stateKey ? `${stateKey}.sortBy` : `${sortPrefix}sortBy`;
  const directionKey = stateKey
    ? `${stateKey}.sortDirection`
    : `${sortPrefix}sortDirection`;
  const pageKey = stateKey
    ? `${stateKey}.page`
    : (pageQueryKey ?? `${sortPrefix}page`);
  const sort = {
    key: location.get(sortKey) ?? initialSort?.key ?? "",
    direction: location.has(directionKey)
      ? location.get(directionKey) === "desc"
        ? ("desc" as const)
        : ("asc" as const)
      : (initialSort?.direction ?? ("asc" as const)),
  };
  const filteredRows = rows ? filterTableRows(rows, tableFilters) : null;
  if (paginate) {
    total = filteredRows?.length ?? null;
    const sorted = filteredRows
      ? sortTableRows(filteredRows, columns, sort)
      : null;
    rows = sorted?.slice((page - 1) * pageSize, page * pageSize) ?? null;
  }
  if (error) {
    rows = null;
    total = null;
  }
  const tags = [
    ...activeFilters,
    ...tableFilters
      .filter((f) => f.value)
      .map((f) => ({
        key: f.key,
        label: `${f.label}: ${f.type === "date" ? formatDate(f.value) : (f.options?.find((o) => o.value === f.value)?.label ?? f.value)}`,
        clear: () => f.onChange(""),
      })),
    ...(q
      ? [{ key: "search", label: `Search: ${q}`, clear: () => onSearch("") }]
      : []),
    ...(filter
      ? [
          {
            key: "status",
            label: filters?.find((f) => f.id === filter)?.label ?? filter,
            clear: () => onFilter?.(null),
          },
        ]
      : []),
  ];
  const hasFilterControls =
    !!filterPanel || !!filters?.length || !!tableFilters.length;
  const [filtersOpen, setFiltersOpen] = useState(false);
  // Coming back to a searched or filtered list must not find its section shut.
  const root = useRef<HTMLDivElement>(null);
  const inUse = tags.length > 0 || page > 1 || location.has(sortKey);
  useEffect(() => {
    if (!inUse) return;
    let section = root.current?.closest("details");
    while (section) {
      section.open = true;
      section = section.parentElement?.closest("details");
    }
  }, [inUse]);
  // Existing lists stay page-local unless they explicitly opt in.
  const { picked, chosen, setPicked, allPicked, togglePage, toggle } =
    usePageSelection(
      rows ?? [],
      rowKey,
      selectionScope ?? (rows ?? []).map(rowKey).join("|"),
    );
  const [exportState, setExportState] = useState({ busy: false, error: "" });
  async function exportAll() {
    if (!onExportAll || exportState.busy) return;
    setExportState({ busy: true, error: "" });
    try {
      await onExportAll();
      setExportState({ busy: false, error: "" });
    } catch (error) {
      setExportState({
        busy: false,
        error: actionErrorMessage(
          error,
          "Could not download the list. No file was downloaded. Try again.",
        ),
      });
    }
  }
  const add = addLabel ?? `Add ${noun.one}`;
  const query = q.trim();
  const emptyQueue =
    page === 1 &&
    !total &&
    !query &&
    !filter &&
    !filterPanel?.active &&
    !range?.more
      ? empty
      : undefined;
  const pages = total ? Math.max(1, Math.ceil(total / pageSize)) : 1;
  const actions: BulkAction<T>[] = [
    ...(!download &&
    legacySelectedExport &&
    (exportColumns?.length ?? columns.some((c) => c.text))
      ? [
          {
            label: "Export selected",
            run: (list: T[]) =>
              downloadCsv(
                `${exportName ?? noun.many}.csv`,
                exportColumns
                  ? reportCsv(exportColumns, list)
                  : toCsv(columns, list),
              ),
          },
        ]
      : []),
    ...bulkActions,
  ];
  const primary = columns.find((c) => c.primary) ?? columns[0]!;
  const rest = columns.filter((c) => c !== primary);
  // Preserve readable columns from sm up. Zero-minimum tracks squeezed wide
  // lists into the viewport, so there was no overflow for the bottom slider to
  // discover even when labels and row actions obscured neighbouring columns.
  // Button columns take an `auto` track: they get their full width first and
  // are never clipped. Header and rows share one grid (subgrid), so every row
  // lines up, and the table is as wide as its columns need: when that is wider
  // than the window the table scrolls sideways with a normal scrollbar.
  const grid = `2.5rem minmax(12rem,2fr) ${rest.map((c) => c.width ?? (isActionColumn(c) ? "auto" : "minmax(9rem,1fr)")).join(" ")}${rowEnd ? " minmax(max-content,1fr)" : ""}`;
  const subgrid = "sm:col-span-full sm:[grid-template-columns:subgrid]";

  return (
    <div
      ref={root}
      data-testid="list-page"
      data-table-id={stateKey ?? exportName ?? noun.many}
      className="grid gap-4 pb-20 text-foreground sm:pb-0"
    >
      {children}
      <div className="grid grid-cols-2 items-center gap-3 sm:flex">
        {pageOwnsSearch ? null : (
          <SearchBox
            q={q}
            placeholder={searchPlaceholder}
            onSearch={onSearch}
          />
        )}
        {hasFilterControls ? (
          <button
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((o) => !o)}
            className="h-12 shrink-0 rounded-xl border border-border px-5 font-medium"
          >
            Filters{tags.length ? ` (${tags.length})` : ""}
          </button>
        ) : null}
        {download ? (
          <TableDownloadButton
            config={{
              ...download,
              scope: `${download.scope}|${sort.key}|${sort.direction}`,
              load: async (scope, signal) =>
                sortTableRows(
                  await download.load(scope, signal),
                  columns,
                  sort,
                ),
            }}
            columns={
              exportColumns ??
              [primary, ...rest]
                .filter((c) => c.text)
                .map((c) => ({ label: c.label, text: c.text! }))
            }
            chosen={chosen}
            rowKey={rowKey}
            name={exportName ?? noun.many}
            disabled={loading || !!error}
          />
        ) : null}
        {onExportAll && !download ? (
          <button
            type="button"
            disabled={loading || exportState.busy}
            onClick={() => void exportAll()}
            className="h-12 shrink-0 rounded-xl border border-border px-5 text-[15px] font-medium disabled:opacity-40"
          >
            {exportState.busy ? "Preparing CSV…" : "Export all"}
          </button>
        ) : null}
        {onAdd ? (
          <button
            type="button"
            data-testid="list-add"
            onClick={() => onAdd("")}
            className={`${paginate ? "col-span-2" : "fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30"} inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl bg-foreground px-5 text-[15px] font-semibold text-background hover:opacity-90 sm:static`}
          >
            <PlusIcon />
            {add}
          </button>
        ) : null}
      </div>

      {onExportAll && !download ? (
        <p className="text-[13px] text-muted">
          Export all includes every page in this list. Selections stay as you
          change pages.
        </p>
      ) : null}
      {exportState.error ? (
        <p role="alert" className="text-sm text-danger">
          {exportState.error}
        </p>
      ) : null}

      {hasFilterControls ? (
        <div className="grid gap-2" data-testid="list-filter-panel">
          <div
            className={
              filtersOpen
                ? "grid gap-3 sm:grid-cols-3 lg:grid-cols-4 [&>div]:contents [&>form]:col-span-full [&_label]:min-w-0 [&_select]:!min-w-0 [&_select]:!w-full [&_input]:!min-w-0 [&_input]:!w-full [&_label]:!text-[13px] [&_label]:!font-medium [&_label]:!text-foreground [&_select]:!h-12 [&_select]:!rounded-xl [&_select]:!border-border [&_select]:!px-3 [&_select]:!text-[15px] [&_input]:!h-12 [&_input]:!rounded-xl [&_input]:!border-border [&_input]:!px-3 [&_input]:!text-[15px]"
                : "hidden"
            }
          >
            {filterPanel?.node}
            {!!tableFilters.length && (
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {tableFilters.map((f) => (
                  <label key={f.key} className="grid gap-1 text-sm">
                    {f.label}
                    {f.type === "date" ? (
                      <input
                        type="date"
                        aria-label={f.label}
                        value={f.value}
                        onChange={(e) => f.onChange(e.target.value)}
                      />
                    ) : (
                      <select
                        aria-label={f.label}
                        value={f.value}
                        onChange={(e) => f.onChange(e.target.value)}
                      >
                        <option value="">All</option>
                        {f.options?.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </label>
                ))}
              </div>
            )}
            {!!filters?.length && (
              <label className="grid gap-1 text-sm">
                {filterLabel}
                <select
                  value={filter ?? ""}
                  onChange={(e) => onFilter?.(e.target.value || null)}
                >
                  <option value="">
                    All{allCount != null ? ` (${allCount})` : ""}
                  </option>
                  {filters.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                      {f.count != null ? ` (${f.count})` : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>
      ) : null}
      {tags.length ? (
        <div aria-label="Active filters" className="flex flex-wrap gap-2">
          {tags.map((tag) => (
            <button
              type="button"
              key={tag.key}
              onClick={tag.clear}
              className="min-h-9 rounded-full border border-border px-3 text-sm"
              aria-label={`Remove ${tag.label}`}
            >
              {tag.label} ×
            </button>
          ))}
          <button
            type="button"
            className="min-h-9 px-3 text-sm underline"
            onClick={() => {
              if (onClearAll) {
                onClearAll();
                return;
              }
              onSearch("");
              onFilter?.(null);
              onClearFilters?.();
              for (const f of tableFilters) f.onChange("");
            }}
          >
            Clear all
          </button>
        </div>
      ) : null}
      {error ? (
        <ListPageFailure noun={noun.many} onRetry={onRetry} detail={error} />
      ) : null}

      <div className="flex min-h-6 items-center gap-3 text-[13px] text-muted tabular-nums">
        <p data-testid="list-count" aria-live="polite">
          {loading && rows === null
            ? `Loading ${noun.many}… Please wait.`
            : countLine(noun, total, page, pageSize, range)}
        </p>
        {chosen.length ? (
          <div
            className="flex flex-wrap items-center gap-2"
            data-testid="list-bulk"
          >
            <span className="font-medium text-foreground">
              {chosen.length} selected
            </span>
            {actions.map((a) => (
              <button
                key={a.label}
                type="button"
                disabled={exportState.busy}
                onClick={() => a.run(chosen)}
                className="h-8 rounded-lg border border-border px-3 font-medium text-foreground hover:bg-default-soft"
              >
                {a.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPicked(new Set())}
              className="h-8 px-2 hover:text-foreground"
            >
              Clear
            </button>
          </div>
        ) : null}
      </div>

      {paginate && (
        <label className="grid gap-1 text-sm sm:hidden">
          Sort by
          <select
            value={sort.key ? `${sort.key}:${sort.direction}` : ""}
            onChange={(e) => {
              const [key, direction] = e.target.value.split(":");
              setTableLocation({
                [sortKey]: key ?? null,
                [directionKey]: direction ?? null,
                [pageKey]: null,
              });
            }}
          >
            <option value="">Default order</option>
            {columns
              .filter((c) => !isActionColumn(c) && (c.text || c.sortValue))
              .flatMap((c) =>
                ["asc", "desc"].map((d) => (
                  <option key={`${c.key}:${d}`} value={`${c.key}:${d}`}>
                    {c.label} · {d === "asc" ? "ascending" : "descending"}
                  </option>
                )),
              )}
          </select>
        </label>
      )}
      {rows && rows.length === 0 && !loading ? (
        <div
          className="grid justify-items-start gap-3 rounded-xl border border-border px-5 py-8"
          data-testid="list-empty"
        >
          <p className="text-[17px] font-semibold text-foreground">
            {emptyQueue?.title ??
              (query
                ? `No ${noun.one} named “${query}”`
                : tags.length
                  ? `No ${noun.many} match these filters`
                  : range?.more
                    ? `No ${noun.many} on this page`
                    : `No ${noun.many} yet`)}
          </p>
          <p className="text-sm text-muted">
            {emptyQueue?.detail ??
              (range?.more
                ? "Try the next page or change your search."
                : onAdd
                  ? `Add ${/^[aeiou]/i.test(noun.one) ? "an" : "a"} ${noun.one} to get started, or change your search.`
                  : "Try another search or return to the previous view.")}
          </p>
          <div className="flex flex-wrap gap-2">
            {emptyQueue?.action}
            {onAdd ? (
              <button
                type="button"
                data-testid="list-add-named"
                onClick={() => onAdd(query)}
                className="inline-flex h-12 items-center gap-2 rounded-xl bg-foreground px-5 text-[15px] font-semibold text-background hover:opacity-90"
              >
                <PlusIcon />
                {query ? `Add “${query}” as a new ${noun.one}` : add}
              </button>
            ) : null}
            {query ? (
              <button
                type="button"
                onClick={() => onSearch("")}
                className="inline-flex h-12 items-center rounded-xl border border-border px-5 text-[15px] font-medium text-foreground hover:bg-default-soft"
              >
                Clear search
              </button>
            ) : null}
            {tags.length ? (
              <button
                type="button"
                className="inline-flex h-12 items-center rounded-xl border border-border px-5 text-[15px] font-medium"
                onClick={() => {
                  if (onClearAll) {
                    onClearAll();
                    return;
                  }
                  onFilter?.(null);
                  onClearFilters?.();
                  for (const f of tableFilters) f.onChange("");
                }}
              >
                Clear all
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {rows?.length && compactRow ? (
        <section
          aria-label={noun.many}
          data-testid="list-compact"
          className="overflow-hidden rounded-xl border border-border bg-surface"
        >
          <label className="flex h-9 items-center gap-3 border-b border-separator px-4 text-[12px] text-muted">
            <input
              type="checkbox"
              aria-label={`Select all ${noun.many} on this page`}
              checked={allPicked}
              onChange={togglePage}
              className="size-4"
            />
            Select all
          </label>
          <ul className="divide-y divide-separator">
            {rows.map((row) => (
              <li
                key={rowKey(row)}
                className={`grid ${rowEnd ? "grid-cols-[1.25rem_minmax(0,1fr)_auto]" : "grid-cols-[1.25rem_minmax(0,1fr)]"} items-start pl-4`}
              >
                <input
                  type="checkbox"
                  aria-label={`Select ${primary.text?.(row) ?? rowKey(row)}`}
                  checked={picked.has(rowKey(row))}
                  onChange={() => toggle(rowKey(row))}
                  className="mt-5 size-4"
                />
                {compactRow(row)}
                {rowEnd ? (
                  <div className="px-3 pt-3" data-testid="compact-row-action">
                    {rowEnd(row)}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {rows && rows.length && !compactRow ? (
        <div
          className="min-w-0 overflow-x-auto rounded-xl border border-border bg-surface"
          data-testid="list-table"
          role="table"
          aria-label={noun.many}
        >
          <div
            data-testid="list-grid"
            className="sm:grid sm:w-fit sm:min-w-full sm:gap-x-4"
            style={{ gridTemplateColumns: grid }}
          >
            <div
              role="row"
              className={`hidden items-center gap-x-4 border-b border-separator px-4 py-2 text-[12px] font-medium text-muted sm:grid ${subgrid}`}
            >
              <span role="columnheader">
                <input
                  type="checkbox"
                  aria-label={`Select all ${noun.many} on this page`}
                  checked={allPicked}
                  onChange={togglePage}
                  className="size-4"
                />
              </span>
              {[primary, ...rest].map((c) => (
                <span
                  key={c.key}
                  role="columnheader"
                  className={`${c.align === "right" ? "text-right" : ""} ${c === primary ? "sm:sticky sm:left-0 sm:z-20 sm:bg-surface" : ""}`}
                  aria-sort={
                    sort.key === c.key
                      ? sort.direction === "asc"
                        ? "ascending"
                        : "descending"
                      : undefined
                  }
                >
                  {paginate && !isActionColumn(c) && (c.sortValue || c.text) ? (
                    <button
                      type="button"
                      className="min-h-10 text-left font-medium"
                      onClick={() => {
                        setTableLocation({
                          [sortKey]: c.key,
                          [directionKey]:
                            sort.key === c.key && sort.direction === "asc"
                              ? "desc"
                              : "asc",
                          [pageKey]: null,
                        });
                      }}
                    >
                      {c.label}{" "}
                      {sort.key === c.key
                        ? sort.direction === "asc"
                          ? "↑"
                          : "↓"
                        : "↕"}
                    </button>
                  ) : (
                    c.label
                  )}
                </span>
              ))}
              {rowEnd ? <span role="columnheader" /> : null}
            </div>
            <ul className={`divide-y divide-separator sm:grid ${subgrid}`}>
              {rows.map((r) => {
                const key = rowKey(r);
                const href = rowHref?.(r);
                const body = (
                  <>
                    <span className="col-span-2 min-w-0 break-words text-[15px] font-medium text-foreground sm:col-span-1 sm:sticky sm:left-0 sm:z-10 sm:bg-surface">
                      <span className="block text-xs font-normal text-muted sm:hidden">
                        {primary.label}
                      </span>
                      {href ? (
                        <Link href={href} className="hover:underline">
                          {primary.render(r)}
                        </Link>
                      ) : onRow ? (
                        <button
                          type="button"
                          className="text-left hover:underline"
                          onClick={() => onRow(r)}
                        >
                          {primary.render(r)}
                        </button>
                      ) : (
                        primary.render(r)
                      )}
                    </span>
                    {rest.map((c) => (
                      <span
                        key={c.key}
                        className={`min-w-0 break-words text-[13px] text-foreground ${c.align === "right" ? "sm:text-right" : ""}`}
                      >
                        <span className="block text-xs text-muted sm:hidden">
                          {c.label}
                        </span>
                        {c.render(r)}
                      </span>
                    ))}
                  </>
                );
                const cls = "grid min-w-0 grid-cols-2 gap-3 sm:contents";
                return (
                  <li
                    key={key}
                    data-row-key={key}
                    role="row"
                    className={`grid grid-cols-[1.25rem_minmax(0,1fr)] min-h-14 items-start sm:items-center gap-x-3 sm:gap-x-4 px-4 py-3 hover:bg-default-soft ${rowHref || onRow ? "cursor-pointer" : ""} ${subgrid}`}
                    onClick={(event) => {
                      if (
                        (event.target as HTMLElement).closest(
                          "a,button,input,select,textarea,label,summary,[role=button]",
                        )
                      )
                        return;
                      if (href)
                        event.currentTarget
                          .querySelector<HTMLAnchorElement>("a")
                          ?.click();
                      else if (onRow) onRow(r);
                    }}
                  >
                    <input
                      type="checkbox"
                      aria-label={`Select ${primary.text?.(r) ?? key}`}
                      checked={picked.has(key)}
                      onChange={() => toggle(key)}
                      className="size-4"
                    />
                    <span className={cls}>{body}</span>
                    {rowEnd ? (
                      <span className="col-start-2 mt-3 justify-self-start sm:col-start-auto sm:mt-0 sm:justify-self-end">
                        {rowEnd(r)}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      ) : null}

      {totals ? (
        <div
          aria-label="Table totals"
          className="rounded-xl border border-border p-4"
        >
          {totals}
        </div>
      ) : null}
      {total && rows?.length ? (
        <nav
          aria-label="Pages"
          className="flex flex-wrap items-center justify-center gap-1"
          data-testid="list-pages"
        >
          <PageButton disabled={page <= 1} onClick={() => onPage(page - 1)}>
            Prev
          </PageButton>
          {pageNumbers(page, pages).map((n, i) =>
            n === "…" ? (
              <span key={`gap${i}`} className="px-1 text-muted">
                …
              </span>
            ) : (
              <PageButton
                key={n}
                current={n === page}
                onClick={() => onPage(n)}
              >
                {n}
              </PageButton>
            ),
          )}
          <PageButton disabled={page >= pages} onClick={() => onPage(page + 1)}>
            Next
          </PageButton>
        </nav>
      ) : null}
    </div>
  );
}

function PageButton({
  children,
  onClick,
  disabled,
  current,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  current?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-current={current ? "page" : undefined}
      onClick={onClick}
      className={`h-10 min-w-10 rounded-lg px-3 text-[14px] font-medium tabular-nums disabled:opacity-40 ${current ? "bg-foreground text-background" : "text-foreground hover:bg-default-soft"}`}
    >
      {children}
    </button>
  );
}
