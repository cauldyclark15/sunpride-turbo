"use client";
import { apiFetch } from "../../lib/api";
import {
  RecordsTable,
  fact,
  type RecordColumn,
} from "../list-page/records-table";
import type { TripSettlement, StockRow } from "./model";
import { cash } from "./table-columns";
import { frozenQuantity } from "./format";
const readTrip = (tripId: string, signal: AbortSignal) =>
  apiFetch<TripSettlement>("/api/v1/van/trip", { query: { tripId }, signal });
export function TripStockTable({ trip }: { trip: TripSettlement }) {
  const columns: RecordColumn<StockRow>[] = [
    fact("name", "Product", (r) => r.name, { primary: true }),
    fact("code", "Code", (r) => r.code),
    fact("uom", "UOM", (r) => r.uomCode, { filter: "select" }),
    ...(
      [
        ["loaded", "Loaded"],
        ["reloaded", "Reloaded"],
        ["sold", "Sold"],
        ["voided", "Voided"],
        ["returned", "Returned"],
        ["damaged", "Damaged"],
        ["expected", "Expected"],
        ["expectedAvailable", "Sellable"],
        ["expectedDamaged", "Expected damaged"],
        ["counted", "Counted"],
        ["unloaded", "Warehouse received"],
        ["remaining", "Remaining on truck"],
        ["variance", "Variance"],
      ] as const
    ).map(([key, label]) =>
      fact<StockRow>(key, label, (r) => r[key]?.display ?? "Not counted", {
        sortValue: (r) => (r[key] ? Number(r[key]!.base) : null),
      }),
    ),
    fact("value", "Value", (r) => r.varianceCentavos, {
      text: (r) =>
        r.varianceCentavos == null ? "Cost not set" : cash(r.varianceCentavos),
      render: (r) =>
        r.varianceCentavos == null ? "Cost not set" : cash(r.varianceCentavos),
    }),
  ];
  return (
    <RecordsTable
      id="trip-stock"
      noun={{ one: "product", many: "products" }}
      columns={columns}
      rows={trip.stock}
      rowKey={(r) => r.productId}
      scope={trip.tripId}
      load={async (signal) => (await readTrip(trip.tripId, signal)).stock}
    />
  );
}
export function TripReceiptTable({
  trip,
  initialParams,
}: {
  trip: TripSettlement;
  initialParams?: URLSearchParams;
}) {
  type Sale = TripSettlement["sales"][number];
  const columns: RecordColumn<Sale>[] = [
    fact("receipt", "Receipt", (r) => r.receiptNumber, { primary: true }),
    fact("store", "Store", (r) => r.receipt.customer.name, {
      filter: "select",
    }),
    fact("amount", "Total", (r) => r.totalCentavos, {
      text: (r) => cash(r.totalCentavos),
      render: (r) => cash(r.totalCentavos),
    }),
    fact("status", "Status", (r) => (r.voided ? "Voided" : "Recorded"), {
      filter: "select",
    }),
    fact("reason", "Reason", (r) => r.voidReason ?? "None"),
    fact(
      "approved",
      "Approved by",
      (r) => r.approvedBy ?? "No approval required",
      { filter: "select" },
    ),
  ];
  return (
    <RecordsTable
      id="trip-receipts"
      initialParams={initialParams}
      noun={{ one: "receipt", many: "receipts" }}
      rows={trip.sales}
      columns={columns}
      rowKey={(r) => r.saleId}
      scope={trip.tripId}
      load={async (signal) => (await readTrip(trip.tripId, signal)).sales}
      record={(sale) => (
        <RecordsTable
          id="receipt-lines"
          noun={{ one: "product", many: "products" }}
          rows={sale.receipt.lines}
          rowKey={(r) => r.code}
          scope={trip.tripId + sale.saleId}
          columns={[
            fact<Sale["receipt"]["lines"][number]>(
              "name",
              "Product",
              (r) => r.name,
              { primary: true },
            ),
            fact<Sale["receipt"]["lines"][number]>(
              "code",
              "Code",
              (r) => r.code,
            ),
            fact<Sale["receipt"]["lines"][number]>(
              "quantity",
              "Quantity",
              frozenQuantity,
            ),
            fact<Sale["receipt"]["lines"][number]>(
              "amount",
              "Total",
              (r) => Number(r.totalMinor),
              {
                text: (r) => cash(Number(r.totalMinor)),
                render: (r) => cash(Number(r.totalMinor)),
              },
            ),
          ]}
          load={async (signal) => {
            const fresh = (await readTrip(trip.tripId, signal)).sales.find(
              (r) => r.saleId === sale.saleId,
            );
            if (!fresh)
              throw new Error(
                "Receipt is no longer available. Return to the trip.",
              );
            return fresh.receipt.lines;
          }}
        />
      )}
    />
  );
}
