"use client";

import "./wave2c.css";
import { CategoryBarChart, CompactQueueRow, NumberTile } from "@sunpride/ui";
import type { ReactNode } from "react";

/** Presentation only: callers pass the same filtered facts used by their rows. */
export function VisualSummary({
  tiles,
  label,
  data,
  note,
}: {
  tiles: readonly { label: string; value: string; detail?: string }[];
  label: string;
  data: readonly { label: string; value: number }[];
  note?: string;
}) {
  return (
    <section
      aria-label={label}
      data-visual-summary
      className="grid min-w-0 gap-4 rounded-2xl border border-border bg-surface p-4"
    >
      <div className="min-w-0">
        <dl className="grid grid-cols-2 divide-x divide-separator sm:flex sm:[&>div]:flex-1">
          {tiles.map((tile) => (
            <NumberTile key={tile.label} {...tile} />
          ))}
        </dl>
        {note ? <p className="px-4 text-[12px] text-muted">{note}</p> : null}
      </div>
      <div className="min-w-0 border-t border-separator pt-4">
        <CategoryBarChart label={label} data={data} empty="Nothing here yet" />
      </div>
    </section>
  );
}

/** Native disclosure keeps all existing evidence and controls in the open item. */
export function ItemDetails({
  name,
  meta,
  amount,
  age,
  children,
  action = "Open",
}: {
  name: string;
  meta?: string;
  amount: ReactNode;
  age: string;
  children: ReactNode;
  action?: string;
}) {
  return (
    <details
      className="group min-w-0 border-b border-separator last:border-b-0"
      data-item-details
    >
      <summary className="cursor-pointer list-none rounded-lg focus-visible:outline-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
        <CompactQueueRow
          name={name}
          meta={meta}
          amount={amount}
          age={age}
          action={
            <span className="inline-flex h-8 items-center rounded-[10px] border border-border px-3 text-[13px] font-medium text-foreground">
              <span className="group-open:hidden">{action}</span>
              <span className="hidden group-open:inline">Close</span>
            </span>
          }
        />
      </summary>
      <div className="space-y-3 border-t border-separator p-4 text-[13px] text-foreground">
        {children}
      </div>
    </details>
  );
}

/** Age buckets count the supplied rows only; no invented deadline or trend. */
export function ageBuckets<T>(
  rows: readonly T[],
  timestamp: (row: T) => number,
  now: number,
) {
  const buckets = [
    { label: "0–1 days", value: 0 },
    { label: "2–7 days", value: 0 },
    { label: "8+ days", value: 0 },
  ];
  for (const row of rows) {
    const days = Math.max(0, Math.floor((now - timestamp(row)) / 86_400_000));
    buckets[days <= 1 ? 0 : days <= 7 ? 1 : 2]!.value++;
  }
  return buckets;
}
