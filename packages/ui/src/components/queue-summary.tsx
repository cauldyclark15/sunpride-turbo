"use client";

import type { ReactNode } from "react";

/** A single fact in a number strip. The caller supplies units and honest coverage. */
export function NumberTile({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string;
}) {
  return (
    <div className="min-w-0 px-4 py-4">
      <dt className="text-[12px] font-medium text-muted">{label}</dt>
      <dd className="mt-1 break-words text-[28px] font-medium leading-9 tracking-tight tabular-nums text-foreground">
        {value}
      </dd>
      {detail ? (
        <dd className="mt-1 text-[12px] text-muted">{detail}</dd>
      ) : null}
    </div>
  );
}

/** Small categorical comparisons: a zero baseline and visible, accessible values.
 * CSS bars avoid a chart runtime/resize dependency for a handful of counts.
 */
export function CategoryBarChart({
  label,
  data,
  empty = "Nothing waiting",
}: {
  label: string;
  data: readonly { label: string; value: number; displayValue?: string }[];
  empty?: string;
}) {
  const maximum = Math.max(0, ...data.map((item) => item.value));
  const minimum = Math.min(0, ...data.map((item) => item.value));
  const range = maximum - minimum;
  return (
    <figure className="min-w-0" aria-label={label}>
      <figcaption className="mb-3 text-[12px] font-medium text-muted">
        {label}
      </figcaption>
      {data.length ? (
        <ul className="grid gap-2.5">
          {data.map((item) => (
            <li
              key={item.label}
              className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-3 text-[12px]"
            >
              <span className="truncate text-foreground" title={item.label}>
                {item.label}
              </span>
              <span
                aria-hidden="true"
                className="relative h-2 rounded-full bg-default"
              >
                <span
                  className="absolute block h-full rounded-full"
                  style={{
                    left: `${range > 0 ? ((Math.min(0, item.value) - minimum) / range) * 100 : 0}%`,
                    width: `${range > 0 ? (Math.abs(item.value) / range) * 100 : 0}%`,
                    backgroundColor: "var(--chart-3)",
                  }}
                />
                {minimum < 0 ? (
                  <span
                    className="absolute -top-1 h-4 border-l border-muted"
                    style={{ left: `${range ? (-minimum / range) * 100 : 0}%` }}
                  />
                ) : null}
              </span>
              <span className="min-w-4 text-right tabular-nums text-foreground">
                {item.displayValue ?? item.value.toLocaleString("en-PH")}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-muted">{empty}</p>
      )}
    </figure>
  );
}

/** A short queue row. Only the name may ellipsize; amounts, age and action stay visible. */
export function CompactQueueRow({
  name,
  meta,
  amount,
  age,
  action,
}: {
  name: string;
  meta?: string;
  amount: ReactNode;
  age: string;
  action: ReactNode;
}) {
  return (
    <div
      data-compact-queue-row
      className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 px-4 py-2 sm:grid-cols-[minmax(0,1fr)_9rem_5rem_auto]"
    >
      <div className="col-span-3 flex min-w-0 items-baseline gap-2 sm:col-span-1">
        <span
          title={name}
          className="truncate text-[14px] font-medium text-foreground"
        >
          {name}
        </span>
        {meta ? (
          <span
            title={meta}
            className="hidden max-w-[40%] shrink-0 truncate text-[12px] text-muted lg:inline"
          >
            {meta}
          </span>
        ) : null}
      </div>
      <span className="whitespace-nowrap text-right text-[13px] tabular-nums text-foreground">
        {amount}
      </span>
      <span className="whitespace-nowrap rounded-md bg-default-soft px-2 py-0.5 text-center text-[12px] tabular-nums text-muted">
        {age}
      </span>
      <span className="justify-self-end whitespace-nowrap">{action}</span>
    </div>
  );
}
