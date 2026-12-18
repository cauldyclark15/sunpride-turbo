"use client";

import type { ReactNode } from "react";
import { CategoryBarChart, CompactQueueRow, NumberTile } from "@sunpride/ui";

/** The same facts as the list, with the read's scope stated rather than guessed. */
export function NumberOverview({
  label,
  tiles,
  chart,
  children,
}: {
  label: string;
  tiles: { label: string; value: string; detail?: string }[];
  chart: { label: string; data: { label: string; value: number }[] };
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="overflow-hidden rounded-2xl border border-border bg-surface"
    >
      <dl className="grid grid-cols-2 divide-x divide-separator sm:grid-cols-4">
        {tiles.map((tile) => (
          <NumberTile key={tile.label} {...tile} />
        ))}
      </dl>
      <div className="grid gap-4 border-t border-separator p-4 lg:grid-cols-2">
        <CategoryBarChart {...chart} empty="Nothing here yet" />
        {children}
      </div>
    </section>
  );
}

export const rowActionClass =
  "inline-flex h-8 items-center rounded-lg border border-border bg-surface px-3 text-[13px] font-medium text-foreground hover:bg-default-soft";

/** Keep all existing evidence and controls, but show them only when opened. */
export function ShortRow({
  name,
  meta,
  amount,
  status,
  children,
}: {
  name: string;
  meta?: string;
  amount: ReactNode;
  status: string;
  children: ReactNode;
}) {
  return (
    <details className="group min-w-0">
      <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <CompactQueueRow
          name={name}
          meta={meta}
          amount={amount}
          age={status}
          action={
            <span className={rowActionClass}>
              <span className="group-open:hidden">Open</span>
              <span className="hidden group-open:inline">Close</span>
            </span>
          }
        />
      </summary>
      <div className="grid gap-3 border-t border-separator bg-default-soft/30 p-4 text-[13px] text-foreground">
        {children}
      </div>
    </details>
  );
}

export function categoryCounts<T>(
  rows: readonly T[],
  category: (row: T) => string,
) {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const label = category(row);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([label, value]) => ({ label, value }));
}

/** Paired zero-baseline bars: completion is never substituted for productive work. */
export function PlanDoneChart({
  rows,
  flat = false,
}: {
  flat?: boolean;
  rows: { label: string; planned: number; visited: number }[];
}) {
  const planned = rows.filter((r) => r.planned > 0);
  const shown = [...planned]
    .sort((a, b) => a.visited / a.planned - b.visited / b.planned)
    .slice(0, 5);
  const max = Math.max(1, ...shown.flatMap((r) => [r.planned, r.visited]));
  return (
    <figure
      aria-label="Planned and done visits"
      className={`text-foreground ${flat ? "" : "rounded-2xl border border-border bg-surface p-4"}`}
    >
      <figcaption className="mb-3 flex flex-wrap justify-between gap-2 text-[12px] text-muted">
        <span>
          Plan vs done
          {planned.length > 5 ? ` · lowest 5 of ${planned.length}` : ""} · done
          / planned
        </span>
        <span>
          <span className="inline-block h-2 w-3 rounded bg-default" /> Planned{" "}
          <span className="ml-3 inline-block h-2 w-3 rounded bg-accent" /> Done
        </span>
      </figcaption>
      <ul className="grid gap-2.5">
        {shown.map((r) => (
          <li
            key={r.label}
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6rem] items-center gap-3 text-[12px]"
          >
            <span className="truncate" title={r.label}>
              {r.label}
            </span>
            <span aria-hidden="true" className="grid gap-1">
              <span
                className="h-1.5 rounded bg-default"
                style={{ width: `${(r.planned / max) * 100}%` }}
              />
              <span
                className="h-1.5 rounded bg-accent"
                style={{ width: `${(r.visited / max) * 100}%` }}
              />
            </span>
            <span className="text-right tabular-nums">
              {r.visited} / {r.planned}
            </span>
          </li>
        ))}
      </ul>
      {!planned.length && (
        <p className="text-[13px] text-muted">No visits planned yet</p>
      )}
      {rows.length > planned.length && (
        <p className="mt-2 text-[12px] text-muted">
          {rows.length - planned.length} without planned visits
        </p>
      )}
    </figure>
  );
}
