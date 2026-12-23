import { apiFetch } from "../../lib/api";
import { collectTablePages } from "./table-model";
import type { ReadMap } from "../master-data/model";

/** Reauthorize complete embedded records against their existing parent reader. */
export function readSetupValue<P extends keyof ReadMap>(
  path: P,
  query: Record<string, unknown>,
  signal: AbortSignal,
) {
  return apiFetch<ReadMap[P]>(`/api/v1/${path}`, {
    signal,
    query: Object.fromEntries(
      Object.entries({ ...query, complete: true })
        .filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => [
          k,
          typeof v === "object" ? JSON.stringify(v) : String(v),
        ]),
    ),
  });
}

/** Existing Setup keyset readers, reauthorized on EVERY page and file. */
export function readSetupRows<T>(
  path: string,
  query: Record<string, unknown> = {},
  signal?: AbortSignal,
) {
  return collectTablePages<T>(
    async (cursor) => {
      const wire = Object.fromEntries(
        Object.entries({ ...query, paginationOpts: { numItems: 100, cursor } })
          .filter(([, value]) => value !== undefined && value !== null)
          .map(([key, value]) => [
            key,
            typeof value === "object" ? JSON.stringify(value) : String(value),
          ]),
      );
      const result = await apiFetch<{
        page: T[];
        isDone: boolean;
        continueCursor: string;
      }>(`/api/v1/${path}`, { query: wire, signal });
      return {
        rows: result.page,
        next: result.isDone ? null : result.continueCursor,
      };
    },
    (row) => {
      const id = row as { _id?: string; id?: string; deviceId?: string };
      return id._id ?? id.id ?? id.deviceId ?? "";
    },
    signal,
  );
}

/** Offset readers keep their existing page size and never silently stop early. */
export async function readOffsetRows<T>(
  path: string,
  query: Record<string, string> = {},
  size = 50,
  key: (row: T) => string,
  signal?: AbortSignal,
) {
  let total: number | undefined;
  const rows = await collectTablePages<T>(
    async (cursor) => {
      const offset = Number(cursor ?? 0);
      const result = await apiFetch<{
        rows: T[];
        hasMore?: boolean;
        total?: number;
      }>(path, { query: { ...query, offset, limit: size }, signal });
      if (result.total !== undefined) {
        if (total !== undefined && total !== result.total)
          throw new Error("The list changed. Try again.");
        total = result.total;
      }
      const more =
        result.hasMore ??
        (total !== undefined && offset + result.rows.length < total);
      if (more && !result.rows.length)
        throw new Error("Could not finish the list. Try again.");
      return {
        rows: result.rows,
        next: more ? String(offset + result.rows.length) : null,
      };
    },
    key,
    signal,
  );
  if (total !== undefined && rows.length !== total)
    throw new Error("The list changed. Try again.");
  return rows;
}

/** Partner APIs page by an explicit `after` key, not the Setup pagination envelope. */
export function readAfterRows<T extends { id: string }>(
  path: string,
  signal?: AbortSignal,
) {
  return collectTablePages<T>(
    async (after) => {
      const result = await apiFetch<{ rows: T[]; next?: string | null }>(path, {
        query: after ? { after } : {},
        signal,
      });
      return { rows: result.rows, next: result.next ?? null };
    },
    (r) => r.id,
    signal,
  );
}
