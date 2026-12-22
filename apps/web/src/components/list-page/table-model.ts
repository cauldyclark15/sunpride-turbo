import type { ListColumn } from "./list-page";

export type TableSort = { key: string; direction: "asc" | "desc" };
export type ActiveFilter = { key: string; label: string; clear: () => void };
export type TableFilter<T> = {
  key: string;
  label: string;
  value: string;
  options?: { value: string; label: string }[];
  type?: "date";
  onChange: (value: string) => void;
  match: (row: T, value: string) => boolean;
};

/** Sort the entire authorized result before paging, never just the visible page. */
export function sortTableRows<T>(
  rows: T[],
  columns: ListColumn<T>[],
  sort: TableSort,
) {
  const column = columns.find((c) => c.key === sort.key);
  const value = column?.sortValue ?? column?.text;
  if (!value) return rows;
  const collator = new Intl.Collator("en-PH", {
    numeric: true,
    sensitivity: "base",
  });
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const x = value(a.row),
        y = value(b.row);
      // Missing values stay last in either direction; zero is a real value.
      if (x == null || x === "")
        return y == null || y === "" ? a.index - b.index : 1;
      if (y == null || y === "") return -1;
      const order =
        typeof x === "number" && typeof y === "number"
          ? x - y
          : collator.compare(String(x), String(y));
      return (sort.direction === "desc" ? -order : order) || a.index - b.index;
    })
    .map(({ row }) => row);
}

export function filterTableRows<T>(rows: T[], filters: TableFilter<T>[]) {
  return rows.filter((row) =>
    filters.every((f) => !f.value || f.match(row, f.value)),
  );
}

/** Complete cursor reader. Empty filtered pages may still have a continuation. */
export async function collectTablePages<T>(
  read: (cursor: string | null) => Promise<{ rows: T[]; next: string | null }>,
  key: (row: T) => string,
  signal?: AbortSignal,
) {
  const rows: T[] = [],
    ids = new Set<string>(),
    cursors = new Set<string>();
  let cursor: string | null = null;
  for (;;) {
    signal?.throwIfAborted();
    const page = await read(cursor);
    signal?.throwIfAborted();
    if (!Array.isArray(page.rows))
      throw new Error("Could not read the list. Try again.");
    for (const row of page.rows) {
      const id = key(row);
      if (!id || ids.has(id)) throw new Error("The list changed. Try again.");
      ids.add(id);
      rows.push(row);
    }
    if (page.next === null) return rows;
    if (!page.next || cursors.has(page.next))
      throw new Error("Could not finish the list. Try again.");
    cursors.add(page.next);
    cursor = page.next;
  }
}
