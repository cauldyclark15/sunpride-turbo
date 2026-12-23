"use client";

import { useState, type ReactNode } from "react";
import { Drawer } from "../cockpit/kit/drawer";
import {
  ListPage,
  PAGE_SIZE,
  readPage,
  type BulkAction,
  type ListColumn,
} from "./list-page";
import { setTableLocation, useTableLocation } from "./table-location";
import { filterTableRows, type TableFilter } from "./table-model";
import { formatDateTime, manilaDay } from "../../lib/format";

export type SetupColumn<T> = ListColumn<T> & { filter?: boolean | "date" };

/** A single fact per display/export column; keep raw numbers/dates for sorting. */
export function setupColumn<T>(
  key: string,
  label: string,
  value: (row: T) => string | number | null | undefined,
  options: { primary?: boolean; filter?: boolean | "date" } = {},
): SetupColumn<T> {
  const text = (row: T) => {
    const raw = value(row);
    return options.filter === "date"
      ? raw == null || raw === ""
        ? "Not recorded"
        : formatDateTime(raw)
      : raw == null || raw === ""
        ? "Not set"
        : String(raw);
  };
  return { key, label, ...options, text, render: text, sortValue: value };
}

export function searchSetupRows<T>(
  rows: T[],
  columns: ListColumn<T>[],
  q: string,
) {
  const needle = q.trim().toLocaleLowerCase("en-PH");
  return !needle
    ? rows
    : rows.filter((row) =>
        columns.some((column) =>
          column.text?.(row).toLocaleLowerCase("en-PH").includes(needle),
        ),
      );
}

/** Adapter only: the SP-0421 table owns presentation, sorting, paging and files.
 * rows/load must contain the COMPLETE authorized result for this parent/tab.
 * load always re-reads its existing authority, even for selected downloads.
 */
export function SetupTable<T>({
  id,
  noun,
  rows,
  columns,
  rowKey,
  load,
  onRow,
  rowHref,
  rowEnd,
  onAdd,
  bulkActions,
  error,
  onRetry,
  children,
  scope = "",
  initialSort,
  detail,
  actionLabel,
}: {
  id: string;
  noun: { one: string; many: string };
  rows: T[] | null;
  columns: SetupColumn<T>[];
  rowKey: (row: T) => string;
  load: (signal: AbortSignal) => Promise<T[]>;
  onRow?: (row: T) => void;
  rowHref?: (row: T) => string;
  rowEnd?: (row: T) => ReactNode;
  onAdd?: (name: string) => void;
  bulkActions?: BulkAction<T>[];
  error?: string;
  onRetry?: () => void;
  children?: ReactNode;
  scope?: string;
  initialSort?: { key: string; direction: "asc" | "desc" };
  detail?: (row: T) => ReactNode;
  actionLabel?: string;
}) {
  const location = useTableLocation();
  const key = (name: string) => `${id}.${name}`;
  const change = (name: string, value: string) =>
    setTableLocation({
      [key(name)]: value || null,
      [key("page")]: null,
    });
  const q = location.get(key("q")) ?? "";
  const page = readPage(
    new URLSearchParams({ page: location.get(key("page")) ?? "1" }),
  );
  const [opened, setOpened] = useState<T | null>(null);
  // Never retain a stale row snapshot after access or the authorized list changes.
  const openedRow =
    opened === null
      ? null
      : (rows?.find((r) => rowKey(r) === rowKey(opened)) ?? null);
  const filters: TableFilter<T>[] = columns
    .filter((c) => c.filter)
    .flatMap<TableFilter<T>>((c) => {
      if (c.filter === "date")
        return ["from", "to"].map((side) => ({
          key: `${c.key}.${side}`,
          label: `${c.label} ${side === "from" ? "from" : "through"}`,
          type: "date" as const,
          value: location.get(key(`${c.key}.${side}`)) ?? "",
          onChange: (value: string) => change(`${c.key}.${side}`, value),
          match: (row: T, value: string) => {
            const raw = c.sortValue?.(row);
            const day = raw == null || raw === "" ? "" : manilaDay(raw);
            return !!day && (side === "from" ? day >= value : day <= value);
          },
        }));
      const valueOf = (row: T) => c.text?.(row) ?? "Not set";
      const values = [...new Set((rows ?? []).map(valueOf))].sort((a, b) =>
        a.localeCompare(b, "en-PH", { numeric: true }),
      );
      const value = location.get(key(c.key)) ?? "";
      if (value && !values.includes(value)) values.push(value);
      return [
        {
          key: c.key,
          label: c.label,
          value,
          options: values.map((v) => ({ value: v, label: v })),
          onChange: (v: string) => change(c.key, v),
          match: (row: T, v: string) => valueOf(row) === v,
        },
      ];
    });
  const searched = rows ? searchSetupRows(rows, columns, q) : null;
  const identity = JSON.stringify([
    id,
    scope,
    q,
    filters.map((f) => f.value),
    rows?.map(rowKey),
  ]);
  return (
    <>
      <ListPage<T>
        noun={noun}
        rows={searched}
        total={null}
        paginate
        stateKey={id}
        initialSort={initialSort}
        page={Math.min(
          page,
          Math.max(
            1,
            Math.ceil(
              (searched ? filterTableRows(searched, filters).length : 0) /
                PAGE_SIZE,
            ),
          ),
        )}
        onPage={(n) =>
          setTableLocation({ [key("page")]: n > 1 ? String(n) : null })
        }
        q={q}
        onSearch={(value) => change("q", value)}
        searchPlaceholder={`Search ${noun.many}`}
        columns={columns}
        rowKey={rowKey}
        rowHref={rowHref}
        onRow={onRow ?? (rowHref ? undefined : setOpened)}
        rowEnd={
          rowEnd ??
          (actionLabel && detail
            ? (r) => (
                <button
                  type="button"
                  className="min-h-11 rounded-lg border border-border px-3 py-2 text-sm"
                  onClick={() => setOpened(r)}
                >
                  {actionLabel}
                </button>
              )
            : undefined)
        }
        onAdd={onAdd}
        addLabel="Add"
        tableFilters={filters}
        onClearAll={() =>
          setTableLocation(
            Object.fromEntries([
              [key("q"), null],
              [key("page"), null],
              ...filters.map((f) => [key(f.key), null]),
            ]),
          )
        }
        selectionScope={identity}
        exportName={id}
        bulkActions={bulkActions}
        loading={rows === null && !error}
        error={error}
        onRetry={onRetry}
        download={{
          scope: identity,
          filtered: !!q || filters.some((f) => !!f.value),
          load: async (which, signal) => {
            const fresh = await load(signal);
            return which === "all"
              ? fresh
              : filterTableRows(searchSetupRows(fresh, columns, q), filters);
          },
        }}
      >
        {children}
      </ListPage>
      <Drawer
        key={identity}
        open={openedRow !== null}
        title={noun.one.replace(/^./, (c) => c.toUpperCase())}
        onClose={() => setOpened(null)}
      >
        {openedRow !== null && (
          <dl className="grid gap-4 sm:grid-cols-2">
            {columns
              .filter((c) => c.text)
              .map((c) => (
                <div key={c.key}>
                  <dt className="text-sm text-muted">{c.label}</dt>
                  <dd className="break-words whitespace-pre-wrap">
                    {c.render(openedRow)}
                  </dd>
                </div>
              ))}
          </dl>
        )}
        {openedRow !== null && detail?.(openedRow)}
      </Drawer>
    </>
  );
}
