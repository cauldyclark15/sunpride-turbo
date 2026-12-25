"use client";

import { useState, type ReactNode } from "react";
import { ListPage, PAGE_SIZE, type ListColumn } from "./list-page";
import {
  filterTableRows,
  type TableFilter,
  type ActiveFilter,
} from "./table-model";
import { setTableLocation, useTableLocation } from "./table-location";
import { Drawer } from "../cockpit/kit/drawer";
import type { ReportColumn } from "../../lib/report-csv";

export type RecordFilter<T> = {
  key: string;
  label: string;
  value: (row: T) => string;
  options?: { value: string; label: string }[];
  type?: "date";
  match?: (row: T, value: string) => boolean;
};

/** A page adapter, not a second table: all presentation stays in ListPage.
 * rows/load must contain the COMPLETE permitted parent/report, never one page.
 * Each embedded table owns separate URL keys; opening a drawer changes none.
 */
export function RecordTable<T>({
  id,
  noun,
  rows,
  columns,
  rowKey,
  load,
  filters = [],
  onRow,
  rowHref,
  detail,
  actions,
  onAdd,
  error,
  onRetry,
  loading,
  children,
  totals,
  scope = "",
  filterPanel,
  queryKeys = {},
  initialParams,
  externalFilters = [],
  onClearExternal,
  search,
  downloadNote,
  downloadColumns,
  fileName,
}: {
  id: string;
  noun: { one: string; many: string };
  rows: T[] | null;
  columns: ListColumn<T>[];
  rowKey: (row: T) => string;
  /** Fresh authorized read at prepare AND download, including selected rows. */
  load: (signal: AbortSignal, scope: "all" | "filtered") => Promise<T[]>;
  filters?: RecordFilter<T>[];
  onRow?: (row: T, openDetails: () => void) => void;
  rowHref?: (row: T) => string | null;
  detail?: (row: T) => ReactNode;
  actions?: (row: T, open: () => void) => ReactNode;
  onAdd?: () => void;
  error?: string;
  onRetry?: () => void;
  loading?: boolean;
  children?: ReactNode | ((rows: T[] | null) => ReactNode);
  totals?: ReactNode;
  scope?: string;
  filterPanel?: { node: ReactNode; active: number };
  queryKeys?: Record<string, string>;
  initialParams?: { get(name: string): string | null };
  externalFilters?: ActiveFilter[];
  onClearExternal?: () => void;
  /** The page's own search, when the server does the matching. */
  search?: {
    value: string;
    onSearch: (value: string) => void;
    placeholder: string;
  };
  downloadNote?: string;
  downloadColumns?: ReportColumn<T>[];
  /** Names the file when the table id alone would not say whose it is. */
  fileName?: string;
}) {
  const location = useTableLocation();
  const [accessError, setAccessError] = useState("");
  const tableError = error || accessError;
  const permitted = tableError ? null : rows;
  const prefix = `${id}_`;
  const keyFor = (key: string) => queryKeys[key] ?? `${prefix}${key}`;
  const get = (key: string) =>
    typeof window === "undefined"
      ? (initialParams?.get(keyFor(key)) ?? location.get(keyFor(key)))
      : location.get(keyFor(key));
  const q = search?.value ?? get("q") ?? "";
  const requested = Number(get("page") ?? 1);
  const set = (values: Record<string, string | null>) =>
    setTableLocation(
      Object.fromEntries(
        Object.entries(values).map(([k, v]) => [keyFor(k), v]),
      ),
    );
  const tableFilters: TableFilter<T>[] = filters.map((f) => ({
    ...f,
    value: get(f.key) ?? "",
    onChange: (value) => set({ [f.key]: value || null, page: null }),
    match: f.match ?? ((row, value) => f.value(row) === value),
    options:
      f.options ??
      [...new Set((permitted ?? []).map(f.value).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, "en-PH", { numeric: true }))
        .map((value) => ({ value, label: value })),
  }));
  const matches = (source: T[]) =>
    filterTableRows(
      source.filter(
        (row) =>
          !!search ||
          !q.trim() ||
          columns.some((c) =>
            c
              .text?.(row)
              .toLocaleLowerCase()
              .includes(q.trim().toLocaleLowerCase()),
          ),
      ),
      tableFilters,
    );
  const filtered = permitted ? matches(permitted) : null;
  // A live change can remove the final page; do not leave an empty dead end.
  const page = Math.min(
    Number.isSafeInteger(requested) && requested > 0 ? requested : 1,
    Math.max(1, Math.ceil((filtered?.length ?? 0) / PAGE_SIZE)),
  );
  const clear = () => {
    set(
      Object.fromEntries(
        ["q", "page", ...filters.map((f) => f.key)].map((k) => [k, null]),
      ),
    );
    onClearExternal?.();
  };
  const [selected, setSelected] = useState<T | null>(null);
  const selectedKey = selected ? rowKey(selected) : null;
  const current = selectedKey
    ? permitted?.find((row) => rowKey(row) === selectedKey)
    : null;
  const primary = columns.find((c) => c.primary) ?? columns[0];
  return (
    <section data-record-table={id} aria-label={noun.many} className="min-w-0">
      <ListPage
        noun={noun}
        rows={filtered}
        total={filtered?.length ?? null}
        paginate
        page={page}
        onPage={(n) => set({ page: n > 1 ? String(n) : null })}
        sortPrefix={prefix}
        pageQueryKey={keyFor("page")}
        q={q}
        onSearch={(value) => {
          search?.onSearch(value);
          set({ q: search ? null : value || null, page: null });
        }}
        searchPlaceholder={search?.placeholder ?? `Search ${noun.many}`}
        columns={columns}
        exportColumns={downloadColumns}
        rowKey={rowKey}
        rowHref={rowHref}
        onRow={
          onRow ? (row) => onRow(row, () => setSelected(row)) : setSelected
        }
        rowEnd={
          actions
            ? (row) => (
                <div className="flex flex-wrap gap-2 [&_button]:min-h-12 [&_a]:min-h-12 sm:[&_button]:min-h-9 sm:[&_a]:min-h-9">
                  {actions(row, () => setSelected(row))}
                </div>
              )
            : undefined
        }
        onAdd={onAdd ? () => onAdd() : undefined}
        tableFilters={tableFilters}
        onClearAll={clear}
        filterPanel={filterPanel}
        activeFilters={externalFilters}
        selectionScope={`${id}|${scope}|${tableError ? "refused" : "permitted"}|${q}|${tableFilters.map((f) => `${f.key}=${f.value}`).join("|")}|${externalFilters.map((f) => `${f.key}=${f.label}`).join("|")}`}
        download={{
          scope: `${id}|${scope}|${q}|${tableFilters.map((f) => `${f.key}=${f.value}`).join("|")}|${externalFilters.map((f) => `${f.key}=${f.label}`).join("|")}`,
          filtered:
            !!q ||
            tableFilters.some((f) => !!f.value) ||
            !!externalFilters.length,
          note: downloadNote,
          load: async (scope, signal) => {
            try {
              const fresh = await load(signal, scope);
              signal.throwIfAborted();
              return scope === "all" ? fresh : matches(fresh);
            } catch (failure) {
              if (
                !signal.aborted &&
                failure &&
                typeof failure === "object" &&
                "status" in failure &&
                (failure.status === 401 || failure.status === 403)
              )
                setAccessError(
                  "Your access changed. Refresh this page to check what you can view.",
                );
              throw failure;
            }
          },
        }}
        exportName={fileName ?? id}
        error={tableError}
        onRetry={accessError ? () => window.location.reload() : onRetry}
        loading={loading ?? (rows === null && !tableError)}
        totals={totals}
      >
        {typeof children === "function" ? children(filtered) : children}
      </ListPage>
      <Drawer
        open={!!current}
        title={current ? (primary?.text?.(current) ?? noun.one) : noun.one}
        onClose={() => setSelected(null)}
        wide
      >
        {current ? (
          <div className="grid gap-4 [&_button]:min-h-12 [&_a]:min-h-12 sm:[&_button]:min-h-9 sm:[&_a]:min-h-9">
            <dl className="grid gap-4 sm:grid-cols-2">
              {columns
                .filter((c) => !c.actions && c.label)
                .map((c) => (
                  <div key={c.key} className="min-w-0 break-words">
                    <dt className="text-sm text-muted">{c.label}</dt>
                    <dd>{c.render(current)}</dd>
                  </div>
                ))}
            </dl>
            {detail?.(current)}
            {!detail && actions?.(current, () => setSelected(null))}
          </div>
        ) : null}
      </Drawer>
    </section>
  );
}

/** Plain fact with an optional raw numeric/date sort value. */
export function fact<T>(
  key: string,
  label: string,
  text: (row: T) => string,
  sortValue?: ListColumn<T>["sortValue"],
): ListColumn<T> {
  return { key, label, text, render: text, sortValue };
}

/** Inclusive Manila service dates, not formatted display-string comparisons. */
export function dateFilters<T>(
  value: (row: T) => string | number | null | undefined,
): RecordFilter<T>[] {
  const day = (row: T) => {
    const raw = value(row);
    if (raw == null || raw === "") return "";
    if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    const date = new Date(raw);
    if (!Number.isFinite(date.getTime())) return "";
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Manila",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  };
  return [
    {
      key: "date_from",
      label: "From",
      type: "date",
      value: day,
      match: (row, from) => !!day(row) && day(row) >= from,
    },
    {
      key: "date_to",
      label: "To",
      type: "date",
      value: day,
      match: (row, to) => !!day(row) && day(row) <= to,
    },
  ];
}
