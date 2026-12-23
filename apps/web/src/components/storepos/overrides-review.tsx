"use client";
import { formatDateTime } from "../../lib/format";
import { useUrlParam } from "../../lib/use-url-tab";
import { apiFetch, useApi, useLive } from "../../lib/api";
import { RecordTable, fact, dateFilters } from "../list-page/record-table";
import { money as peso } from "../orders/model";
import {
  methodWords,
  money,
  OVERRIDE_WORDS,
  type OverrideRow,
} from "./store-day-model";

export function overrideCounts(rows: OverrideRow[]): [string, number][] {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.kind, (m.get(r.kind) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
export function OverridesList({
  rows,
  kind = null,
  highlightId = null,
  load = async () => rows ?? [],
  error,
  onRetry,
  scope = "",
}: {
  rows: OverrideRow[] | null;
  kind?: string | null;
  highlightId?: string | null;
  load?: (signal: AbortSignal) => Promise<OverrideRow[]>;
  error?: string;
  onRetry?: () => void;
  scope?: string;
}) {
  return (
    <RecordTable<OverrideRow>
      id="supervisor-approvals"
      scope={scope}
      noun={{ one: "approval", many: "approvals" }}
      rows={rows}
      rowKey={(r) => r.id}
      load={load}
      error={error}
      onRetry={onRetry}
      queryKeys={{ kind: "kind" }}
      initialParams={new URLSearchParams({ kind: kind ?? "" })}
      columns={[
        {
          ...fact<OverrideRow>(
            "name",
            "What",
            (r) => OVERRIDE_WORDS[r.kind] ?? r.label,
          ),
          primary: true,
          render: (r) => (
            <span aria-current={r.id === highlightId ? "true" : undefined}>
              {OVERRIDE_WORDS[r.kind] ?? r.label}
            </span>
          ),
        },
        fact("register", "Register", (r) => r.registerName),
        fact("cashier", "Cashier", (r) => r.cashierName ?? "Not set"),
        fact("person", "Approved by", (r) => r.supervisorName),
        fact("method", "How approved", (r) => methodWords(r.method)),
        fact("reason", "Why", (r) => r.reason ?? "Not set"),
        fact(
          "amount",
          "Amount",
          (r) => peso(money(r.amountCentavos)),
          (r) => money(r.amountCentavos),
        ),
        fact(
          "date",
          "When",
          (r) => formatDateTime(r.capturedAt),
          (r) => r.capturedAt,
        ),
        fact("next", "Next step", () => "Review approval history"),
      ]}
      filters={[
        {
          key: "kind",
          label: "Type",
          value: (r) => r.kind,
          options: [...new Set((rows ?? []).map((r) => r.kind))].map(
            (value) => ({ value, label: OVERRIDE_WORDS[value] ?? value }),
          ),
        },
        { key: "register", label: "Register", value: (r) => r.registerName },
        {
          key: "cashier",
          label: "Cashier",
          value: (r) => r.cashierName ?? "Not set",
        },
        { key: "person", label: "Approved by", value: (r) => r.supervisorName },
        ...dateFilters<OverrideRow>((r) => r.capturedAt),
      ]}
    />
  );
}
export function OverridesScreen({ registerId }: { registerId?: string }) {
  const url = `/api/v1/storepos/overrides${registerId ? `?registerId=${registerId}` : ""}`;
  const key = ["storepos", "overrides", registerId ?? "all"] as const;
  const result = useApi<{ overrides: OverrideRow[] }>(key, url);
  useLive(["storepos"], [key]);
  const [kind] = useUrlParam("kind"),
    [highlightId] = useUrlParam("id");
  return (
    <section aria-label="Supervisor approvals" className="grid min-w-0 gap-3">
      <h2 className="text-lg font-semibold">Supervisor approvals</h2>
      <OverridesList
        rows={result.error ? null : (result.data?.overrides ?? null)}
        kind={kind}
        highlightId={highlightId}
        scope={registerId}
        error={result.error?.userMessage}
        onRetry={() => void result.refetch()}
        load={async (signal) =>
          (await apiFetch<{ overrides: OverrideRow[] }>(url, { signal }))
            .overrides
        }
      />
    </section>
  );
}
