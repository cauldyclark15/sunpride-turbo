"use client";

import { CategoryBarChart, NumberTile } from "@sunpride/ui";
import type { ReactNode } from "react";
import "./visual-summary.css";

export type SummaryTile = { label: string; value: string; detail?: string };

/** Presentation only: use the same response as the table, never a second total. */
export function SummaryStrip({
  label,
  tiles,
}: {
  label: string;
  tiles: SummaryTile[];
}) {
  return (
    <dl
      aria-label={label}
      data-summary-strip
      className="grid min-w-0 grid-cols-2 divide-border overflow-hidden rounded-2xl border border-border bg-surface sm:flex [&>div]:flex-1 [&>div]:border-border [&>div:not(:first-child)]:border-l"
    >
      {tiles.map((tile) => (
        <NumberTile key={tile.label} {...tile} />
      ))}
    </dl>
  );
}

export function CountSummary({
  label,
  data,
}: {
  label: string;
  data: { label: string; value: number; displayValue?: string }[];
}) {
  return (
    <div className="min-w-0 rounded-2xl border border-border bg-surface p-4">
      <CategoryBarChart
        label={label}
        data={data}
        empty="Nothing recorded yet"
      />
    </div>
  );
}

/** Keep explanations and original report facts available, but out of the glance. */
export function ReportDetails({
  label = "Report details",
  children,
}: {
  label?: string;
  children: ReactNode;
}) {
  return (
    <details
      data-report-details
      className="min-w-0 rounded-xl border border-border bg-surface p-3 text-[13px] print:break-inside-avoid"
    >
      <summary className="cursor-pointer font-medium text-foreground">
        {label}
      </summary>
      <div className="mt-3 grid min-w-0 gap-3 text-muted">{children}</div>
    </details>
  );
}
