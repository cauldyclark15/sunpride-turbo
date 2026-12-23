import { apiFetch } from "../../../lib/api";
import { collectTablePages } from "../../list-page/table-model";
import type { AnalyticsQuery } from "../api";
import type { StoresResponse, StoreRow } from "../types";

/** Keep the selected period/scope, but never truncate the table at 200 stores. */
export async function readStoreTable(
  query: AnalyticsQuery,
  signal?: AbortSignal,
): Promise<StoresResponse> {
  let first: StoresResponse | undefined;
  const rows = await collectTablePages<StoreRow>(
    async (cursor) => {
      const page = await apiFetch<StoresResponse>("/api/v1/analytics/stores", {
        query: { ...query, limit: "100", ...(cursor ? { cursor } : {}) },
        signal,
      });
      first ??= page;
      return { rows: page.rows, next: page.next };
    },
    (r) => r.storeId,
    signal,
  );
  if (!first || rows.length !== first.total)
    throw new Error("The list changed. Try again.");
  return { ...first, rows };
}
