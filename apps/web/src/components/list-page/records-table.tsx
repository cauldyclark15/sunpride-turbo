"use client";

import type { ReactNode } from "react";
import { ListPage, PAGE_SIZE, type ListColumn } from "./list-page";
import { filterTableRows, type TableFilter } from "./table-model";
import { setTableLocation, useTableLocation } from "./table-location";
import { Drawer } from "../cockpit/kit/drawer";
import { formatDate } from "../../lib/format";

/** A typed adapter, not another table: every control is rendered by ListPage. */
export type RecordColumn<T> = ListColumn<T> & {
  filter?: "select" | "date";
  filterValue?: (row: T) => string;
};

export function fact<T>(
  key: string,
  label: string,
  value: (row: T) => string | number | null | undefined,
  options: Partial<RecordColumn<T>> = {},
): RecordColumn<T> {
  const text = (row: T) => String(value(row) ?? "Unknown");
  return { key, label, render: text, text, sortValue: value, ...options };
}

export function dateFact<T>(
  key: string,
  label: string,
  value: (row: T) => string | number | null | undefined,
): RecordColumn<T> {
  return fact(key, label, value, {
    text: (row) => formatDate(value(row)),
    render: (row) => formatDate(value(row)),
    filter: "date",
    filterValue: (row) => {
      const date = value(row);
      if (date == null) return "";
      if (typeof date === "string" && /^\d{4}-\d\d-\d\d$/.test(date))
        return date;
      const instant = new Date(date).getTime();
      return Number.isFinite(instant)
        ? new Date(instant + 8 * 3600_000).toISOString().slice(0, 10)
        : "";
    },
  });
}

/** Search and filters are also used verbatim for the fresh, authorized download. */
export function matchRecords<T>(
  rows: T[],
  columns: RecordColumn<T>[],
  q: string,
  filters: TableFilter<T>[],
) {
  const needle = q.trim().toLocaleLowerCase();
  return filterTableRows(rows, filters).filter(
    (row) =>
      !needle ||
      columns.some((column) =>
        column.text?.(row).toLocaleLowerCase().includes(needle),
      ),
  );
}

export function RecordsTable<T>({
  id,
  noun,
  rows,
  columns,
  rowKey,
  load,
  scope = "",
  statePrefix,
  initialParams,
  error,
  onRetry,
  onRow,
  rowHref,
  rowEnd,
  compactRow,
  onAdd,
  totals,
  children,
  record,
}: {
  id: string;
  noun: { one: string; many: string };
  /** The COMPLETE permitted result, never a single cursor page. */
  rows: T[] | null;
  columns: RecordColumn<T>[];
  rowKey: (row: T) => string;
  /** Always a fresh read through the existing authority, including selected downloads. */
  load: (signal: AbortSignal) => Promise<T[]>;
  scope?: string;
  statePrefix?: string;
  initialParams?: URLSearchParams;
  error?: string;
  onRetry?: () => void;
  onRow?: (row: T) => void;
  rowHref?: (row: T) => string;
  rowEnd?: (row: T) => ReactNode;
  /** Reuse ListPage's compact rows for forms inside narrow drawers. */
  compactRow?: (row: T) => ReactNode;
  onAdd?: (name: string) => void;
  record?: (row: T) => ReactNode;
  totals?: ReactNode;
  children?: ReactNode;
}) {
  const location = useTableLocation();
  const params =
    typeof window === "undefined" ? (initialParams ?? location) : location;
  const prefix = statePrefix ?? `${id}.`;
  const all = error ? null : rows;
  const key = (name: string) => `${prefix}${name}`;
  const q = params.get(key("q")) ?? "";
  const n = Number(params.get(key("page")) ?? 1);
  const requestedPage = Number.isInteger(n) && n > 0 ? n : 1;
  const set = (name: string, value: string) =>
    setTableLocation({ [key(name)]: value || null, [key("page")]: null });
  const filters: TableFilter<T>[] = columns.flatMap<TableFilter<T>>(
    (column) => {
      if (!column.filter || !column.text) return [];
      const value = column.filterValue ?? column.text;
      if (column.filter === "date")
        return (["from", "to"] as const).map((bound) => ({
          key: `${column.key}-${bound}`,
          label: `${column.label} ${bound}`,
          value: params.get(key(`${column.key}-${bound}`)) ?? "",
          type: "date" as const,
          onChange: (v: string) => set(`${column.key}-${bound}`, v),
          match: (row: T, v: string) =>
            !!value(row) &&
            (bound === "from" ? value(row) >= v : value(row) <= v),
        }));
      const values = [...new Set((all ?? []).map(value))]
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, "en-PH", { numeric: true }));
      const raw = params.get(key(column.key)) ?? "";
      const current =
        values.find((v) => v.toLowerCase() === raw.toLowerCase()) ?? raw;
      if (current && !values.includes(current)) values.push(current);
      return [
        {
          key: column.key,
          label: column.label,
          value: current,
          options: values.map((v) => ({ value: v, label: v })),
          onChange: (v: string) => set(column.key, v),
          match: (row: T, v: string) => value(row) === v,
        },
      ];
    },
  );
  // ListPage applies exactly these predicates before whole-result sorting and slicing.
  const searched =
    all?.filter(
      (row) =>
        !q.trim() ||
        columns.some((c) =>
          c
            .text?.(row)
            .toLocaleLowerCase()
            .includes(q.trim().toLocaleLowerCase()),
        ),
    ) ?? null;
  const matchedCount = searched ? filterTableRows(searched, filters).length : 0;
  const page = Math.min(
    requestedPage,
    Math.max(1, Math.ceil(matchedCount / PAGE_SIZE)),
  );
  const filterScope = JSON.stringify([
    scope,
    q,
    filters.map((f) => [f.key, f.value]),
  ]);
  const opened = all?.find((row) => rowKey(row) === params.get(key("record")));
  const close = () => setTableLocation({ [key("record")]: null });
  return (
    <div className="min-w-0" data-records-table={id}>
      <ListPage
        noun={noun}
        columns={columns}
        rows={searched}
        total={null}
        paginate
        stateKey={
          prefix.endsWith(".") ? prefix.slice(0, -1) : prefix || undefined
        }
        page={page}
        initialSort={{
          key: params.get(key("sortBy")) ?? "",
          direction:
            params.get(key("sortDirection")) === "desc" ? "desc" : "asc",
        }}
        onPage={(v) =>
          setTableLocation({ [key("page")]: v > 1 ? String(v) : null })
        }
        q={q}
        onSearch={(v) => set("q", v)}
        searchPlaceholder={`Search ${noun.many}`}
        tableFilters={filters}
        onClearAll={() =>
          setTableLocation(
            Object.fromEntries(
              ["q", "page", ...filters.map((f) => f.key)].map((name) => [
                key(name),
                null,
              ]),
            ),
          )
        }
        selectionScope={`${id}|${filterScope}`}
        rowKey={rowKey}
        rowHref={rowHref}
        onRow={
          rowHref
            ? undefined
            : (onRow ??
              ((row) => setTableLocation({ [key("record")]: rowKey(row) })))
        }
        rowEnd={rowEnd}
        compactRow={compactRow}
        onAdd={onAdd}
        addLabel="Add"
        exportName={id}
        loading={!all && !error}
        error={error}
        onRetry={onRetry}
        totals={totals}
        download={{
          scope: `${id}|${filterScope}`,
          filtered: !!q.trim() || filters.some((f) => !!f.value),
          load: async (selection, signal) => {
            const fresh = await load(signal);
            signal.throwIfAborted();
            const ids = fresh.map(rowKey);
            if (new Set(ids).size !== ids.length || ids.some((id) => !id))
              throw new Error(
                "The list changed. Close Download and try again.",
              );
            return selection === "all"
              ? fresh
              : matchRecords(fresh, columns, q, filters);
          },
        }}
      >
        {children}
      </ListPage>
      {!onRow && !rowHref && (
        <Drawer
          open={!!opened}
          title={
            opened
              ? (columns.find((c) => c.primary)?.text?.(opened) ?? noun.one)
              : noun.one
          }
          onClose={close}
        >
          {opened &&
            (record ? (
              record(opened)
            ) : (
              <dl className="grid gap-4">
                {columns
                  .filter((c) => !c.actions && c.label)
                  .map((c) => (
                    <div key={c.key}>
                      <dt className="text-sm text-muted">{c.label}</dt>
                      <dd className="break-words">{c.render(opened)}</dd>
                    </div>
                  ))}
              </dl>
            ))}
        </Drawer>
      )}
    </div>
  );
}
