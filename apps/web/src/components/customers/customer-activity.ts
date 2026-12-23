import type { StoreRow } from "../cockpit/types";

/** Facts come from the existing scoped report reader, matched by STORE id, never a shared account code. */
export type CustomerActivity = Pick<
  StoreRow,
  "storeId" | "lastVisitAt" | "lastOrderAt" | "arBalance"
>;
export function withCustomerActivity<T extends { id: string }>(
  rows: T[],
  activity: CustomerActivity[] = [],
) {
  const byStore = new Map(activity.map((r) => [r.storeId, r]));
  return rows.map((row) => {
    const facts = byStore.get(row.id);
    return {
      ...row,
      lastVisitAt: facts?.lastVisitAt ?? null,
      lastOrderAt: facts?.lastOrderAt ?? null,
      balanceCentavos: facts?.arBalance ?? null,
    };
  });
}
