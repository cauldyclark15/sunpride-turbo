"use client";

import { useState, type ReactNode } from "react";
import type { ActiveFilter } from "./table-model";

/** The one Filters button for a report's own choices, with removable tags. */
export function ReportFilters({
  active = [],
  onClear,
  children,
}: {
  active?: ActiveFilter[];
  onClear?: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid min-w-0 gap-3 print:hidden">
      <button
        type="button"
        aria-expanded={open === true}
        onClick={() => setOpen((value) => !value)}
        className="h-12 w-fit rounded-xl border border-border px-5 font-medium"
      >
        Filters{active.length ? ` (${active.length})` : ""}
      </button>
      <div
        className={open === true ? "flex flex-wrap items-end gap-3" : "hidden"}
      >
        {children}
      </div>
      {active.length ? (
        <div aria-label="Active filters" className="flex flex-wrap gap-2">
          {active.map((tag) => (
            <button
              type="button"
              key={tag.key}
              onClick={tag.clear}
              aria-label={`Remove ${tag.label}`}
              className="min-h-9 rounded-full border border-border px-3 text-sm"
            >
              {tag.label} ×
            </button>
          ))}
          {onClear && (
            <button
              type="button"
              onClick={onClear}
              className="min-h-9 px-3 text-sm underline"
            >
              Clear all
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}
