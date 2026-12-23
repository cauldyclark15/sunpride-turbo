"use client";

import type { ReactNode } from "react";
import { SetupTable, setupColumn } from "./setup-table";

/** Explicit independent facts for embedded records; ListPage remains the renderer. */
export type SetupFact<T> = readonly [
  label: string,
  value: (row: T) => string | number | null | undefined,
  filter?: boolean | "date",
  sort?: (row: T) => string | number | null | undefined,
];
/** "Territory stores" reads as "1 territory store" / "56 territory stores". */
export function recordNoun(title: string) {
  const many = title.charAt(0).toLowerCase() + title.slice(1);
  const one = /(series| and .*)$/.test(many)
    ? many
    : many
        .replace(/salespeople$/, "salesperson")
        .replace(/matches$/, "match")
        .replace(/ies$/, "y")
        .replace(/s$/, "")
        .replace(/^(\S+)s (to|waiting) /, "$1 $2 ");
  return { one, many };
}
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
  rowHref,
  renderFact,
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
  rowHref?: (row: T) => string;
  renderFact?: Record<string, (row: T) => ReactNode>;
}) {
  return (
    <SetupTable<T>
      id={id}
      noun={recordNoun(noun)}
      rows={rows}
      rowKey={rowKey}
      columns={facts.map(([label, value, filter, sort], i) => ({
        ...setupColumn<T>(String(i), label, value, {
          primary: i === 0,
          filter,
        }),
        ...(sort ? { sortValue: sort } : {}),
        ...(renderFact?.[label] ? { render: renderFact[label] } : {}),
      }))}
      load={load}
      scope={scope}
      error={error}
      onRetry={onRetry}
      onRow={onRow}
      rowHref={rowHref}
      rowEnd={actions}
      detail={children}
      actionLabel={actionLabel}
    />
  );
}
