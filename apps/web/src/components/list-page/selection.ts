"use client";

import { useState } from "react";

/** A list may retain picks across pages, but never across searches or filters. */
export function usePageSelection<T>(
  rows: T[],
  rowKey: (row: T) => string,
  scope: string,
) {
  const [selection, setSelection] = useState({
    page: scope,
    keys: new Set<string>(),
    rows: new Map<string, T>(),
  });
  const sameScope = selection.page === scope;
  const picked = sameScope ? selection.keys : new Set<string>();
  // Retire the old selection, rather than restoring it on search A → B → A.
  if (!sameScope)
    setSelection({ page: scope, keys: new Set(), rows: new Map() });
  const available = new Map(sameScope ? selection.rows : []);
  for (const row of rows) available.set(rowKey(row), row);
  const chosen = [...available]
    .filter(([key]) => picked.has(key))
    .map(([, row]) => row);
  function setPicked(next: Set<string> | ((keys: Set<string>) => Set<string>)) {
    setSelection((previous) => {
      const keys = previous.page === scope ? previous.keys : new Set<string>();
      const updated = typeof next === "function" ? next(keys) : next;
      const retained = new Map(previous.page === scope ? previous.rows : []);
      for (const row of rows) retained.set(rowKey(row), row);
      return {
        page: scope,
        keys: updated,
        rows: new Map([...retained].filter(([key]) => updated.has(key))),
      };
    });
  }
  const keys = rows.map(rowKey);
  const allPicked = keys.length > 0 && keys.every((key) => picked.has(key));
  function togglePage() {
    setPicked((previous) => {
      const next = new Set(previous);
      for (const key of keys) {
        if (allPicked) next.delete(key);
        else next.add(key);
      }
      return next;
    });
  }
  function toggle(key: string) {
    setPicked((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }
  return { picked, chosen, setPicked, allPicked, togglePage, toggle };
}
