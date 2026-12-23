import { apiFetch, type ApiFetchOptions } from "../../lib/api/fetch";
import { collectTablePages } from "./table-model";

/** Resolve an existing cursor contract without imposing a new record limit. */
export async function readTableResult<P, T>(
  path: string,
  query: ApiFetchOptions["query"],
  unpack: (page: P) => { rows: T[]; next: string | null },
  key: (row: T) => string,
  signal?: AbortSignal,
): Promise<P & { rows: T[] }> {
  let first: P | undefined;
  const rows = await collectTablePages(
    async (cursor) => {
      const page = await apiFetch<P>(path, {
        query: { ...query, cursor },
        signal,
      });
      first ??= page;
      return unpack(page);
    },
    key,
    signal,
  );
  if (!first) throw new Error("Could not read the list. Try again.");
  return { ...first, rows, next: null };
}
