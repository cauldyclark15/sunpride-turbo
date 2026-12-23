"use client";

import { type ReactNode } from "react";
import { ListPage, PAGE_SIZE, type ListColumn } from "./list-page";
import { filterTableRows, type TableFilter } from "./table-model";
import { setTableLocation, useTableLocation } from "./table-location";
import { Drawer } from "../cockpit/kit/drawer";

export type ReportFilter<T> = {
  key: string;
  label: string;
  text: (row: T) => string;
  type?: "date";
  options?: { value: string; label: string }[];
};

export type ReportTableProps<T> = {
  id: string;
  label: string;
  rows: T[] | null;
  columns: ListColumn<T>[];
  rowKey: (row: T) => string;
  rowHref?: (row: T) => string | null;
  onRow?: (row: T) => void;
  filters?: ReportFilter<T>[];
  /** Must re-read the complete authorized report, never return a captured page. */
  loadRows?: (signal: AbortSignal) => Promise<T[]>;
  scope?: string;
  initialSort?: { key: string; direction: "asc" | "desc" };
  error?: string;
  onRetry?: () => void;
  children?: ReactNode;
  totals?: ReactNode;
};

export function reportMatches<T>(
  rows: T[],
  columns: ListColumn<T>[],
  q: string,
) {
  const needle = q.trim().toLocaleLowerCase("en-PH");
  return needle
    ? rows.filter((row) =>
        columns.some((c) =>
          c.text?.(row).toLocaleLowerCase("en-PH").includes(needle),
        ),
      )
    : rows;
}

/** All report tables use SP-0421, with separate URL keys for sibling tables. */
export function ReportTable<T>({
  id,
  label,
  rows,
  columns,
  rowKey,
  rowHref,
  onRow,
  filters = [],
  loadRows,
  scope = "",
  initialSort,
  error,
  onRetry,
  children,
  totals,
}: ReportTableProps<T>) {
  const location = useTableLocation();
  const key = (name: string) => `${id}.${name}`;
  const q = location.get(key("q")) ?? "";
  const update = (values: Record<string, string | null>) =>
    setTableLocation(
      Object.fromEntries(
        Object.entries({ page: null, ...values }).map(([k, v]) => [key(k), v]),
      ),
    );
  const tableFilters: TableFilter<T>[] = filters.map((f) => ({
    key: f.key,
    label: f.label,
    type: f.type,
    value: location.get(key(f.key)) ?? "",
    options:
      f.options ??
      [...new Set((rows ?? []).map(f.text).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, "en-PH", { numeric: true }))
        .map((v) => ({ value: v, label: v })),
    onChange: (value) => update({ [f.key]: value || null }),
    match: (row, value) => f.text(row) === value,
  }));
  const match = (list: T[]) =>
    filterTableRows(reportMatches(list, columns, q), tableFilters);
  const filtered = rows ? match(rows) : null;
  const requested = Number(location.get(key("page")) ?? 1);
  const page = Math.min(
    Number.isInteger(requested) && requested > 0 ? requested : 1,
    Math.max(1, Math.ceil((filtered?.length ?? 0) / PAGE_SIZE)),
  );
  const record = (rows ?? []).find(
    (r) => rowKey(r) === location.get(key("record")),
  );
  const clear = () =>
    update(
      Object.fromEntries(
        ["q", ...filters.map((f) => f.key)].map((k) => [k, null]),
      ),
    );
  const filteredScope = JSON.stringify([
    scope,
    q,
    tableFilters.map((f) => [f.key, f.value]),
  ]);
  // Include all current data, not only identifiers: changes invalidate stale selections/downloads.
  const identity = JSON.stringify([
    filteredScope,
    (rows ?? []).map((r) => [
      rowKey(r),
      ...columns.filter((c) => c.text).map((c) => c.text!(r)),
    ]),
  ]);
  return (
    <section aria-label={label} data-report-table={id} className="min-w-0">
      <ListPage
        noun={{ one: "record", many: "records" }}
        rows={rows ? reportMatches(rows, columns, q) : null}
        total={filtered?.length ?? null}
        paginate
        stateKey={id}
        initialSort={initialSort}
        page={page}
        onPage={(n) => update({ page: n > 1 ? String(n) : null })}
        q={q}
        onSearch={(value) => update({ q: value || null })}
        searchPlaceholder={`Search ${label.toLowerCase()}`}
        columns={columns}
        tableFilters={tableFilters}
        onClearAll={clear}
        rowKey={rowKey}
        rowHref={rowHref}
        onRow={(row) => {
          if (onRow) onRow(row);
          else {
            const href = rowHref?.(row);
            if (href) window.location.assign(href);
            else
              update({ page: location.get(key("page")), record: rowKey(row) });
          }
        }}
        legacySelectedExport={false}
        selectionScope={identity}
        loading={rows === null && !error}
        error={error}
        onRetry={onRetry}
        download={
          loadRows
            ? {
                scope: identity,
                filtered: !!q || tableFilters.some((f) => !!f.value),
                load: async (kind, signal) => {
                  const fresh = await loadRows(signal);
                  signal.throwIfAborted();
                  const ids = fresh.map(rowKey);
                  if (
                    ids.some((id) => !id) ||
                    new Set(ids).size !== fresh.length
                  )
                    throw new Error(
                      "The list changed. Close Download and try again.",
                    );
                  return kind === "filtered" ? match(fresh) : fresh;
                },
              }
            : undefined
        }
        exportName={id}
        totals={totals}
      >
        {children}
      </ListPage>
      <Drawer
        open={!!record}
        title={label}
        onClose={() =>
          update({ page: location.get(key("page")), record: null })
        }
      >
        {record && (
          <dl className="grid gap-4">
            {columns.map((c) => (
              <div key={c.key}>
                <dt className="text-sm text-muted">{c.label}</dt>
                <dd className="break-words">{c.render(record)}</dd>
              </div>
            ))}
          </dl>
        )}
      </Drawer>
    </section>
  );
}
