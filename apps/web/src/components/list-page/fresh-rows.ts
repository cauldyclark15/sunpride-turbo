"use client";

import { useEffect, useRef } from "react";
import { useApiStore } from "../../lib/api/provider";
import type { ApiStore } from "../../lib/api/store";
import { DownloadRefusal } from "./table-download";

export type ShownRows<T> = { rows: T[]; truncated?: boolean };

/** A download never trusts the cached screen, and never calls part of a list all of it. */
export async function readFreshRows<T>(
  store: Pick<ApiStore, "revalidate">,
  latest: () => ShownRows<T>,
  signal: AbortSignal,
): Promise<T[]> {
  await store.revalidate();
  // Let the page draw the new answer before reading its rows.
  await new Promise((done) => setTimeout(done, 0));
  signal.throwIfAborted();
  const { rows, truncated } = latest();
  if (truncated)
    throw new DownloadRefusal(
      "This list is too long to download in full. Choose a branch, person or shorter dates, then try again.",
    );
  return rows;
}

/** The default loader for tables whose page already holds the whole list. */
export function useFreshRows<T>(rows: T[], truncated?: boolean) {
  const store = useApiStore();
  const latest = useRef<ShownRows<T>>({ rows, truncated });
  useEffect(() => {
    latest.current = { rows, truncated };
  });
  return (signal: AbortSignal) =>
    readFreshRows(store, () => latest.current, signal);
}
