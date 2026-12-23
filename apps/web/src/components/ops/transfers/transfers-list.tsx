"use client";
import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { apiFetch, useApi, useLive } from "../../../lib/api";
import { usePermissions } from "../../../lib/auth";
import { formatDate } from "../../../lib/format";
import { RecordTable, fact } from "../../list-page/record-table";
import { VisualSummary } from "../visual-summary";
import { statusFor } from "../status-pill";
import { formatPeso } from "../peso";
import { AddTransferDrawer } from "./add-transfer";
import {
  FILTERS,
  nextStep,
  type FilterId,
  type TransferSummary,
} from "./transfer-model";

export function matchTransfer(t: TransferSummary, q: string) {
  const needle = q.trim().toLowerCase();
  return (
    !needle ||
    [
      t.number,
      t.typeLabel,
      t.source?.name,
      t.source?.code,
      t.destination?.name,
      t.destination?.code,
      t.header.driverName,
      t.header.vehiclePlate,
    ].some((v) => v?.toLowerCase().includes(needle))
  );
}
export const transferColumns = [
  {
    ...fact<TransferSummary>("number", "Transfer", (r) => r.number),
    primary: true,
  },
  fact<TransferSummary>("status", "Status", (r) => statusFor(r.status).label),
  fact<TransferSummary>("type", "Type", (r) => r.typeLabel),
  fact<TransferSummary>("from", "From", (r) => r.source?.name ?? "Not set"),
  fact<TransferSummary>("to", "To", (r) => r.destination?.name ?? "Not set"),
  fact<TransferSummary>(
    "person",
    "Requested by",
    (r) => r.people.requestedBy?.name ?? "Not assigned",
  ),
  fact<TransferSummary>(
    "driver",
    "Driver",
    (r) => r.header.driverName ?? "Not assigned",
  ),
  fact<TransferSummary>(
    "vehicle",
    "Vehicle",
    (r) => r.header.vehiclePlate ?? "Not set",
  ),
  fact<TransferSummary>(
    "items",
    "Items",
    (r) => String(r.lineCount),
    (r) => r.lineCount,
  ),
  fact<TransferSummary>(
    "value",
    "Difference",
    (r) => formatPeso(r.varianceValueCentavos),
    (r) => r.varianceValueCentavos,
  ),
  fact<TransferSummary>(
    "date",
    "Requested on",
    (r) => (r.dates.created ? formatDate(r.dates.created) : "Not set"),
    (r) => r.dates.created,
  ),
  fact<TransferSummary>(
    "next",
    "Next step",
    (r) => nextStep(r.status)?.label ?? "View history",
  ),
];
const matchStage = (r: TransferSummary, filter: string) =>
  filter === "open"
    ? !["closed", "cancelled", "received"].includes(r.status)
    : statusFor(r.status).label === statusFor(filter).label;
export function TransfersListView({
  transfers,
  loading = false,
  filter,
  q = "",
  page = 1,
  onAdd,
  hrefFor = (id) => `/operations/transfers/${id}`,
  load = async () => transfers ?? [],
  error,
  onRetry,
}: {
  transfers: TransferSummary[] | null;
  loading?: boolean;
  filter: FilterId | null;
  onFilter: (f: FilterId | null) => void;
  q?: string;
  onSearch?: (q: string) => void;
  page?: number;
  onPage?: (n: number) => void;
  onAdd?: () => void;
  hrefFor?: (id: string) => string;
  load?: (signal: AbortSignal) => Promise<TransferSummary[]>;
  error?: string;
  onRetry?: () => void;
}) {
  return (
    <RecordTable<TransferSummary>
      id="transfers"
      noun={{ one: "transfer", many: "transfers" }}
      rows={transfers}
      columns={transferColumns}
      rowKey={(r) => r.id}
      rowHref={(r) => hrefFor(r.id)}
      onAdd={onAdd}
      loading={loading}
      error={error}
      onRetry={onRetry}
      load={load}
      queryKeys={{ q: "q", stage: "filter", page: "page" }}
      initialParams={
        new URLSearchParams({ q, filter: filter ?? "", page: String(page) })
      }
      filters={[
        {
          key: "stage",
          label: "Status",
          value: (r) => r.status,
          options: FILTERS.map((f) => ({ value: f.id, label: f.label })),
          match: matchStage,
        },
        {
          key: "from",
          label: "From",
          value: (r) => r.source?.name ?? "Not set",
        },
        {
          key: "to",
          label: "To",
          value: (r) => r.destination?.name ?? "Not set",
        },
        {
          key: "person",
          label: "Requested by",
          value: (r) => r.people.requestedBy?.name ?? "Not assigned",
        },
        {
          key: "driver",
          label: "Driver",
          value: (r) => r.header.driverName ?? "Not assigned",
        },
        { key: "type", label: "Type", value: (r) => r.typeLabel },
      ]}
    >
      {(rows) => (
        <VisualSummary
          tiles={[
            {
              label: "Transfers shown",
              value: rows ? String(rows.length) : "—",
            },
            {
              label: "In transit",
              value: String(
                rows?.filter((r) => r.status === "dispatched").length ?? 0,
              ),
            },
            {
              label: "Closed",
              value: String(
                rows?.filter((r) => r.status === "closed").length ?? 0,
              ),
            },
            {
              label: "Open differences",
              value: formatPeso(
                rows
                  ?.filter((r) => r.varianceStatus === "open")
                  .reduce((n, r) => n + r.varianceValueCentavos, 0) ?? null,
              ),
            },
          ]}
          label="Transfers · current filters"
          data={[
            {
              label: "In transit",
              value: rows?.filter((r) => r.status === "dispatched").length ?? 0,
            },
            {
              label: "Closed",
              value: rows?.filter((r) => r.status === "closed").length ?? 0,
            },
            {
              label: "Other stages",
              value:
                rows?.filter(
                  (r) => !["closed", "dispatched"].includes(r.status),
                ).length ?? 0,
            },
          ]}
        />
      )}
    </RecordTable>
  );
}
export function TransfersList({
  hrefFor,
}: {
  onOpen?: (id: string) => void;
  hrefFor?: (id: string) => string;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { can } = usePermissions();
  const [adding, setAdding] = useState(false);
  const current = new URLSearchParams(params?.toString() ?? "");
  const read = async (signal?: AbortSignal) =>
    (
      await apiFetch<{ transfers: TransferSummary[] }>(
        "/api/v1/inventory/transfers/list",
        { signal },
      )
    ).transfers;
  const list = useApi<{ transfers: TransferSummary[] }>(
    ["inventory", "transfers", "list", "all"],
    async ({ signal }) => ({ transfers: await read(signal) }),
  );
  useLive("inventory", [["inventory", "transfers"]]);
  return (
    <>
      <TransfersListView
        transfers={list.error ? null : (list.data?.transfers ?? null)}
        loading={!list.data && !list.error}
        filter={current.get("filter") as FilterId | null}
        onFilter={() => {}}
        q={current.get("q") ?? ""}
        load={read}
        error={list.error?.userMessage}
        onRetry={() => void list.refetch()}
        onAdd={can("inventory.write") ? () => setAdding(true) : undefined}
        hrefFor={
          hrefFor ??
          ((id) =>
            `/operations/transfers/${id}?returnTo=${encodeURIComponent(`${pathname}?${current}`)}`)
        }
      />
      <AddTransferDrawer
        open={adding || current.get("add") === "1"}
        initial={{
          source: current.get("from") ?? "",
          productId: current.get("product") ?? "",
        }}
        onClose={() => {
          setAdding(false);
          if (current.get("add")) {
            current.delete("add");
            current.delete("from");
            current.delete("product");
            router.replace(`${pathname}?${current}`);
          }
        }}
      />
    </>
  );
}
