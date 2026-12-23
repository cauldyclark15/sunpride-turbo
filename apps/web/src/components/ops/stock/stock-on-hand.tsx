"use client";

import { PageHeader } from "@sunpride/ui";
import { useState } from "react";
import { apiFetch, useApi, useLive } from "../../../lib/api";
import { RecordTable, fact } from "../../list-page/record-table";
import {
  setTableLocation,
  useTableLocation,
} from "../../list-page/table-location";
import { formatDate } from "../../../lib/format";
import { formatPeso } from "../peso";
import { VisualSummary } from "../visual-summary";
import { stockFilters, type StockFilters } from "./helpers";
import type { StockRow, Valuation } from "./types";

export const stockRowKey = (r: StockRow) =>
  `${r.productId}:${r.locationId}:${r.lotId ?? ""}`;
const status = (r: StockRow) =>
  r.available.base <= 0
    ? "Out of stock"
    : r.daysToExpiry != null && r.daysToExpiry <= 30
      ? "Expiring"
      : "In stock";
export const stockColumns = [
  { ...fact<StockRow>("name", "Product", (r) => r.name), primary: true },
  fact<StockRow>("code", "Code", (r) => r.code),
  fact<StockRow>("location", "Location", (r) => r.locationName ?? "Not set"),
  fact<StockRow>(
    "locationCode",
    "Location code",
    (r) => r.locationCode ?? "Not set",
  ),
  fact<StockRow>("unit", "Unit", (r) => r.units.baseCode),
  ...(
    [
      "onHand",
      "reserved",
      "available",
      "hold",
      "damaged",
      "expired",
      "inTransit",
    ] as const
  ).map((key) =>
    fact<StockRow>(
      key,
      {
        onHand: "On hand",
        reserved: "Reserved",
        available: "Available",
        hold: "On hold",
        damaged: "Damaged",
        expired: "Expired",
        inTransit: "In transit",
      }[key],
      (r) => r[key].display,
      (r) => r[key].base,
    ),
  ),
  fact<StockRow>("lot", "Batch", (r) => r.lotNumber ?? "No batch"),
  fact<StockRow>(
    "expiry",
    "Expiry",
    (r) => (r.expiresAt == null ? "No expiry" : formatDate(r.expiresAt)),
    (r) => r.expiresAt,
  ),
  fact<StockRow>(
    "cost",
    "Value at cost",
    (r) => (r.costKnown ? formatPeso(r.costValueCentavos) : "No cost yet"),
    (r) => (r.costKnown ? r.costValueCentavos : null),
  ),
  fact<StockRow>(
    "selling",
    "At selling price",
    (r) => formatPeso(r.sellingValueCentavos),
    (r) => r.sellingValueCentavos,
  ),
  fact<StockRow>("status", "Status", status),
  fact<StockRow>("next", "Next step", (r) =>
    r.available.base <= 0
      ? "Review replenishment"
      : r.daysToExpiry != null && r.daysToExpiry <= 30
        ? "Review expiry"
        : "View stock card",
  ),
];

/** Complete authorized stock result; optional filters never change the All download. */
export function StockOnHand({
  cardHref,
  onOpenCard,
  initialLocationId,
  params,
  onParams,
}: {
  cardHref?: (productId: string, locationId: string) => string;
  onOpenCard?: (productId: string, locationId: string) => void;
  initialLocationId?: string;
  params?: { get(name: string): string | null };
  onParams?: (patch: Partial<StockFilters>) => void;
}) {
  const location = useTableLocation();
  const [fallback, setFallback] = useState(() =>
    stockFilters(params, initialLocationId),
  );
  const state =
    typeof window === "undefined"
      ? fallback
      : stockFilters(location, initialLocationId);
  const query = { basis: state.basis, groupBy: state.groupBy };
  const change = (patch: Partial<StockFilters>) => {
    setFallback((old) => ({ ...old, ...patch }));
    setTableLocation({ ...patch, stock_page: null });
    onParams?.(patch);
  };
  const read = (signal?: AbortSignal) =>
    apiFetch<Valuation>("/api/v1/inventory/valuation", { query, signal });
  const data = useApi<Valuation>(
    ["inventory", "valuation", query],
    ({ signal }) => read(signal),
  );
  useLive(["inventory"], [["inventory", "valuation"]]);
  const v = data.error ? undefined : data.data;
  return (
    <div className="grid min-w-0 gap-4" data-screen="stock-on-hand">
      <PageHeader title="Stock on hand" />
      <RecordTable
        id="stock"
        noun={{ one: "stock row", many: "stock rows" }}
        rows={v?.rows ?? null}
        rowKey={stockRowKey}
        columns={stockColumns}
        scope={JSON.stringify(query)}
        load={async (signal) => (await read(signal)).rows}
        queryKeys={{ q: "q", location: "locationId", stockStatus: "status" }}
        initialParams={params}
        rowHref={
          cardHref ? (r) => cardHref(r.productId, r.locationId) : undefined
        }
        onRow={
          onOpenCard ? (r) => onOpenCard(r.productId, r.locationId) : undefined
        }
        filters={[
          {
            key: "location",
            label: "Location",
            value: (r) => r.locationId,
            options: [
              ...new Map(
                (v?.rows ?? []).map((r) => [
                  r.locationId,
                  { value: r.locationId, label: r.locationName ?? "Not set" },
                ]),
              ).values(),
            ],
          },
          {
            key: "category",
            label: "Category",
            value: (r) => r.category ?? "Not set",
          },
          { key: "status", label: "Status", value: status },
          {
            key: "stockStatus",
            label: "Stock status",
            value: () => "",
            options: [
              "available",
              "reserved",
              "hold",
              "damaged",
              "expired",
              "in_transit",
            ].map((value) => ({
              value,
              label: stockColumns.find(
                (c) => c.key === (value === "in_transit" ? "inTransit" : value),
              )!.label,
            })),
            match: (r, value) =>
              r[(value === "in_transit" ? "inTransit" : value) as "available"]
                .base > 0,
          },
        ]}
        error={data.error?.userMessage}
        onRetry={() => void data.refetch()}
        filterPanel={{
          active: 0,
          node: (
            <>
              <label className="grid gap-1 text-sm">
                Group by
                <select
                  value={state.groupBy}
                  onChange={(e) =>
                    change({ groupBy: e.target.value as "product" | "lot" })
                  }
                >
                  <option value="product">Product</option>
                  <option value="lot">Batch</option>
                </select>
              </label>
              <label className="grid gap-1 text-sm">
                Value
                <select
                  value={state.basis}
                  onChange={(e) =>
                    change({ basis: e.target.value as "cost" | "selling" })
                  }
                >
                  <option value="cost">At cost</option>
                  <option value="selling">At selling price</option>
                </select>
              </label>
            </>
          ),
        }}
      >
        {(shown) => (
          <>
            <VisualSummary
              tiles={[
                {
                  label: "Stock value at cost",
                  value: shown
                    ? formatPeso(
                        shown.reduce((n, r) => n + r.costValueCentavos, 0),
                      )
                    : "—",
                },
                {
                  label: "At selling price",
                  value:
                    shown && shown.every((r) => r.sellingValueCentavos != null)
                      ? formatPeso(
                          shown.reduce(
                            (n, r) => n + (r.sellingValueCentavos ?? 0),
                            0,
                          ),
                        )
                      : "Unknown",
                },
                {
                  label: "No available stock",
                  value: String(
                    shown?.filter((r) => r.available.base <= 0).length ?? 0,
                  ),
                },
                {
                  label:
                    state.groupBy === "lot"
                      ? "Batches shown"
                      : "Products shown",
                  value: String(shown?.length ?? 0),
                },
              ]}
              label="Stock status · rows"
              data={(
                [
                  "available",
                  "reserved",
                  "hold",
                  "damaged",
                  "expired",
                  "inTransit",
                ] as const
              ).map((key) => ({
                label: stockColumns.find((c) => c.key === key)!.label,
                value: shown?.filter((r) => r[key].base > 0).length ?? 0,
              }))}
            />
            {shown?.some((r) => !r.costKnown) ? (
              <p className="text-sm text-muted">
                {shown.filter((r) => !r.costKnown).length}{" "}
                {shown.filter((r) => !r.costKnown).length === 1
                  ? "product has"
                  : "products have"}{" "}
                no cost yet. Receive a delivery with a cost to add it.
              </p>
            ) : null}
          </>
        )}
      </RecordTable>
    </div>
  );
}
