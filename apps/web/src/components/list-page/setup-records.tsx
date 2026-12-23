"use client";

import { useState, type ReactNode } from "react";
import { Drawer } from "../cockpit/kit/drawer";
import { SetupTable, setupColumn } from "./setup-table";

/** Typed, explicit columns for embedded Setup records; ListPage is the only renderer. */
export type SetupFact<T> = readonly [
  label: string,
  value: (row: T) => string | number | null | undefined,
  filter?: boolean | "date",
  sort?: (row: T) => string | number | null | undefined,
];
export function SetupRecords<T>({
  id,
  noun,
  rows,
  rowKey,
  facts,
  load,
  children,
  actionLabel,
  scope = "",
  error,
  onRetry,
  actions,
  onRow,
}: {
  id: string;
  noun: string;
  rows: T[] | null;
  rowKey: (row: T) => string;
  facts: SetupFact<T>[];
  load: (signal: AbortSignal) => Promise<T[]>;
  children?: (row: T) => ReactNode;
  actionLabel?: string;
  scope?: string;
  error?: string;
  onRetry?: () => void;
  actions?: (row: T) => ReactNode;
  onRow?: (row: T) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const row = rows?.find((r) => rowKey(r) === selected);
  const columns = facts.map(([label, value, filter, sort], i) => ({
    ...setupColumn<T>(String(i), label, value, { primary: i === 0, filter }),
    ...(sort ? { sortValue: sort } : {}),
  }));
  return (
    <>
      <SetupTable<T>
        id={id}
        noun={{ one: noun, many: noun }}
        rows={rows}
        rowKey={rowKey}
        columns={columns}
        load={load}
        scope={scope}
        error={error}
        onRetry={onRetry}
        onRow={onRow ?? (children ? (r) => setSelected(rowKey(r)) : undefined)}
        rowEnd={
          actions ??
          (actionLabel && children
            ? (r) => (
                <button
                  type="button"
                  className="min-h-11 rounded-lg border border-border px-3 py-2 text-sm"
                  onClick={() => setSelected(rowKey(r))}
                >
                  {actionLabel}
                </button>
              )
            : undefined)
        }
      />
      {children && (
        <Drawer open={!!row} title={noun} onClose={() => setSelected(null)}>
          {row && <div className="grid gap-4">{children(row)}</div>}
        </Drawer>
      )}
    </>
  );
}
