"use client";
import { apiFetch } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { RecordTable, fact } from "../../list-page/record-table";
import { formatCasesPieces } from "../qty-cases-pieces";
import {
  daysToExpiry,
  type Transfer,
  type TransferAllocation,
  type TransferLine,
} from "./transfer-model";

const resultFields = [
  ["dispatchedBase", "Sent"],
  ["receivedGoodBase", "Good"],
  ["receivedHoldBase", "On hold"],
  ["receivedDamagedBase", "Damaged"],
  ["shortBase", "Short"],
  ["overBase", "Over"],
] as const;
const fields = [
  ["requestedBase", "Asked"],
  ["approvedBase", "Approved"],
  ["pickedBase", "Picked"],
  ...resultFields,
] as const;
type Batch = TransferAllocation & {
  productName: string;
  productCode: string;
  basePerCase: number | null;
};
const batches = (t: Transfer): Batch[] =>
  t.lines.flatMap((l) =>
    l.allocations.map((a) => ({
      ...a,
      productName: l.name,
      productCode: l.code,
      basePerCase: l.basePerCase,
    })),
  );
const read = (id: string, signal: AbortSignal) =>
  apiFetch<Transfer>("/api/v1/inventory/transfers/detail", {
    query: { id },
    signal,
  });
const stockStatus: Record<string, string> = {
  available: "Available",
  reserved: "Reserved",
  hold: "On hold",
  damaged: "Damaged",
  expired: "Expired",
  in_transit: "In transit",
};

/** Saved document lines and allocations keep their own counts and URL state. */
export function TransferDocumentTables({ transfer }: { transfer: Transfer }) {
  return (
    <div className="grid min-w-0 gap-5">
      <RecordTable<TransferLine>
        id="transfer-lines"
        scope={transfer.id}
        noun={{ one: "line", many: "lines" }}
        rows={transfer.lines}
        rowKey={(r) => r.id}
        load={async (signal) => (await read(transfer.id, signal)).lines}
        columns={[
          {
            ...fact<TransferLine>("name", "Product", (r) => r.name),
            primary: true,
          },
          fact("code", "Code", (r) => r.code),
          fact("document", "Transfer", () => transfer.number),
          fact(
            "status",
            "Stock status",
            (r) => stockStatus[r.stockStatus] ?? "Not set",
          ),
          ...fields.map(([key, label]) =>
            fact<TransferLine>(
              key,
              label,
              (r) => formatCasesPieces(r[key], r.basePerCase),
              (r) => r[key],
            ),
          ),
          fact(
            "batches",
            "Batches",
            (r) => String(r.allocations.length),
            (r) => r.allocations.length,
          ),
          fact(
            "reason",
            "Reason",
            (r) => r.reasonCode?.replaceAll("_", " ") ?? "None",
          ),
        ]}
        filters={[
          {
            key: "status",
            label: "Stock status",
            value: (r) => stockStatus[r.stockStatus] ?? "Not set",
          },
          {
            key: "difference",
            label: "Difference",
            value: (r) =>
              r.shortBase || r.overBase ? "Needs review" : "Balanced",
          },
        ]}
      />
      <h3 className="text-sm font-semibold">Batches</h3>
      <RecordTable<Batch>
        id="transfer-batches"
        scope={transfer.id}
        noun={{ one: "batch", many: "batches" }}
        rows={batches(transfer)}
        rowKey={(r) => r.id}
        load={async (signal) => batches(await read(transfer.id, signal))}
        columns={[
          {
            ...fact<Batch>(
              "batch",
              "Batch",
              (r) => r.batch ?? "No tracked batch",
            ),
            primary: true,
          },
          fact("name", "Product", (r) => r.productName),
          fact("code", "Code", (r) => r.productCode),
          fact("document", "Transfer", () => transfer.number),
          fact(
            "expiry",
            "Expiry",
            (r) => (r.expiresAt ? formatDate(r.expiresAt) : "No expiry"),
            (r) => r.expiresAt,
          ),
          fact(
            "days",
            "Days to expiry",
            (r) => {
              const days = daysToExpiry(r.expiresAt);
              return days == null ? "Not set" : String(days);
            },
            (r) => daysToExpiry(r.expiresAt),
          ),
          fact("status", "Status", (r) => (r.held ? "On hold" : "Not on hold")),
          ...resultFields.map(([key, label]) =>
            fact<Batch>(
              key,
              label,
              (r) => formatCasesPieces(r[key], r.basePerCase),
              (r) => r[key],
            ),
          ),
          fact(
            "remaining",
            "Still to receive",
            (r) => formatCasesPieces(r.remainingBase, r.basePerCase),
            (r) => r.remainingBase,
          ),
        ]}
        filters={[
          {
            key: "status",
            label: "Status",
            value: (r) => (r.held ? "On hold" : "Not on hold"),
          },
          { key: "product", label: "Product", value: (r) => r.productName },
        ]}
      />
    </div>
  );
}
