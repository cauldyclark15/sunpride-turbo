"use client";

import { Card, Notice, PageHeader } from "@sunpride/ui";
import { useState } from "react";
import { apiFetch, useApi, useLive } from "@/lib/api";
import { Peso, QtyCasesPieces, formatPeso } from "../index";
import { ItemDetails, VisualSummary } from "../visual-summary";
import {
  csvQuery,
  expiryLabel,
  shownTotals,
  stockFilters,
  type StockFilters,
} from "./helpers";
import type { StockRow, Valuation } from "./types";

type LocationOption = { id: string; name: string; type: string; code: string };
const STATUS_CHOICES = [
  ["", "Any status"],
  ["available", "Available"],
  ["reserved", "Reserved"],
  ["hold", "On hold"],
  ["damaged", "Damaged"],
  ["expired", "Expired"],
  ["in_transit", "In transit"],
] as const;
const COLUMNS: [keyof StockRow, string][] = [
  ["available", "Available"],
  ["reserved", "Reserved"],
  ["hold", "On hold"],
  ["damaged", "Damaged"],
  ["expired", "Expired"],
  ["inTransit", "In transit"],
];
const control =
  "h-10 max-w-full rounded-[10px] border border-border bg-surface px-3 text-[13px] text-foreground";
const selected = "border-accent bg-accent-soft text-accent-soft-foreground";

/** Filtered stock facts, with the full status and value breakdown in each open row. */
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
  const start = stockFilters(params, initialLocationId);
  const [basis, setBasisState] = useState<"cost" | "selling">(start.basis);
  const [locationId, setLocationState] = useState(start.locationId);
  const [status, setStatusState] = useState(start.status);
  const [groupBy, setGroupState] = useState<"product" | "lot">(start.groupBy);
  const [search, setSearchState] = useState(start.q);
  const setBasis = (v: "cost" | "selling") => {
    setBasisState(v);
    onParams?.({ basis: v });
  };
  const setLocationId = (v: string) => {
    setLocationState(v);
    onParams?.({ locationId: v });
  };
  const setStatus = (v: string) => {
    setStatusState(v);
    onParams?.({ status: v });
  };
  const setGroupBy = (v: "product" | "lot") => {
    setGroupState(v);
    onParams?.({ groupBy: v });
  };
  const setSearch = (v: string) => {
    setSearchState(v);
    onParams?.({ q: v });
  };
  const query = {
    basis,
    groupBy,
    ...(locationId ? { locationId } : {}),
    ...(status ? { status } : {}),
  };
  const locations = useApi<LocationOption[]>(
    ["inventory", "locations"],
    "/api/v1/inventory/locations",
  );
  const data = useApi<Valuation>(
    ["inventory", "valuation", query],
    ({ signal }) =>
      apiFetch<Valuation>("/api/v1/inventory/valuation", { signal, query }),
  );
  useLive(["inventory"], [["inventory", "valuation"]]);
  const v = data.data;
  const rows = (v?.rows ?? []).filter((r) =>
    `${r.name} ${r.code} ${r.lotNumber ?? ""}`
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const costFirst = basis === "cost",
    byBatch = groupBy === "lot";
  const totals = shownTotals(rows, v?.totals, search.trim() !== "");
  const noCost = rows.filter((r) => !r.costKnown).length,
    noPrice = rows.filter((r) => r.sellingValueCentavos == null).length;
  return (
    <div className="space-y-4" data-screen="stock-on-hand">
      <PageHeader title="Stock on hand" />
      {data.error ? <Notice title={data.error.message} tone="danger" /> : null}
      <VisualSummary
        tiles={[
          {
            label: "Stock value at cost",
            value: formatPeso(totals?.costValueCentavos ?? null),
          },
          {
            label: "At selling price",
            value: formatPeso(totals?.sellingValueCentavos ?? null),
          },
          {
            label: "Under 1 case",
            value: String(
              rows.filter(
                (r) =>
                  r.available.base > 0 &&
                  r.units.basePerCase != null &&
                  r.available.base < r.units.basePerCase,
              ).length,
            ),
          },
          {
            label: "No available stock",
            value: String(rows.filter((r) => r.available.base <= 0).length),
          },
          {
            label: byBatch ? "Batches shown" : "Products shown",
            value: String(rows.length),
            detail: "Product × place",
          },
        ]}
        label="Stock status · rows"
        data={COLUMNS.map(([key, label]) => ({
          label,
          value: rows.filter((r) => (r[key] as StockRow["onHand"]).base > 0)
            .length,
        }))}
        note="A row may have several statuses. Low = under one case."
      />
      {noCost || noPrice ? (
        <details className="rounded-xl border border-border px-4 py-2 text-[13px] text-muted">
          <summary className="cursor-pointer">
            Value notes · {noCost} without cost · {noPrice} without price
          </summary>
          {noCost ? (
            <p>
              {noCost} {noCost === 1 ? "product has" : "products have"} no cost
              yet. Their cost value shows ₱0.00 until a delivery with a cost is
              received.
            </p>
          ) : null}
          {noPrice ? (
            <p>
              {noPrice} products have no selling price, so the selling total is
              not shown.
            </p>
          ) : null}
        </details>
      ) : null}
      <Card label="Filters">
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-[12px] text-muted">
            Search
            <input
              className={control}
              placeholder="Product or code"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-[12px] text-muted">
            Place
            <select
              className={control}
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
            >
              <option value="">All places</option>
              {(locations.data ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-[12px] text-muted">
            Status
            <select
              className={control}
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              {STATUS_CHOICES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-1" role="group" aria-label="Group by">
            {(["product", "lot"] as const).map((g) => (
              <button
                key={g}
                type="button"
                aria-pressed={groupBy === g}
                onClick={() => setGroupBy(g)}
                className={`${control} ${groupBy === g ? selected : ""}`}
              >
                {g === "product" ? "By product" : "By batch"}
              </button>
            ))}
          </div>
          <div
            className="flex flex-wrap gap-1"
            role="group"
            aria-label="Show value as"
          >
            {(["cost", "selling"] as const).map((b) => (
              <button
                key={b}
                type="button"
                aria-pressed={basis === b}
                onClick={() => setBasis(b)}
                className={`${control} ${basis === b ? selected : ""}`}
              >
                {b === "cost" ? "Value at cost" : "Value at selling price"}
              </button>
            ))}
          </div>
          <a
            className={`${control} inline-flex items-center`}
            href={csvQuery({ ...query, basis })}
            download
          >
            Download CSV
          </a>
        </div>
      </Card>
      <Card label="Stock" count={rows.length} flush>
        {rows.map((r) => (
          <ItemDetails
            key={`${r.productId}:${r.locationId}:${r.lotId ?? ""}`}
            name={r.name}
            meta={`${r.locationName ?? r.code} · ${r.onHand.display}`}
            amount={
              <Peso
                centavos={
                  costFirst ? r.costValueCentavos : r.sellingValueCentavos
                }
              />
            }
            age={
              r.available.base <= 0
                ? "Out"
                : r.daysToExpiry != null && r.daysToExpiry <= 30
                  ? "Expiring"
                  : "In stock"
            }
          >
            <p>
              {r.code} · {r.locationName} ·{" "}
              <QtyCasesPieces
                base={r.onHand.base}
                basePerCase={r.units.basePerCase}
              />{" "}
              on hand
            </p>
            {byBatch ? (
              <table className="text-left">
                <thead>
                  <tr>
                    <th className="pr-4">Batch</th>
                    <th>Expires</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="pr-4">{r.lotNumber ?? "No batch"}</td>
                    <td>
                      {r.expiresAt != null && r.daysToExpiry != null
                        ? expiryLabel(r.expiresAt, r.daysToExpiry)
                        : "No expiry"}
                    </td>
                  </tr>
                </tbody>
              </table>
            ) : null}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] text-right">
                <thead>
                  <tr>
                    {COLUMNS.map(([, label]) => (
                      <th key={label} className="p-2 font-medium text-muted">
                        {label}
                      </th>
                    ))}
                    <th className="p-2">
                      {costFirst ? "Value at cost" : "Value at selling price"}
                    </th>
                    <th className="p-2">
                      {costFirst ? "At selling price" : "At cost"}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    {COLUMNS.map(([key]) => (
                      <td key={key} className="p-2">
                        <QtyCasesPieces
                          base={(r[key] as StockRow["onHand"]).base}
                          basePerCase={r.units.basePerCase}
                        />
                      </td>
                    ))}
                    <td className="p-2">
                      <Peso
                        centavos={
                          costFirst
                            ? r.costValueCentavos
                            : r.sellingValueCentavos
                        }
                      />
                      {!r.costKnown ? (
                        <span className="block text-warning-soft-foreground">
                          No cost yet
                        </span>
                      ) : null}
                    </td>
                    <td className="p-2">
                      <Peso
                        centavos={
                          costFirst
                            ? r.sellingValueCentavos
                            : r.costValueCentavos
                        }
                      />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            {cardHref ? (
              <a
                className={`${control} inline-flex items-center`}
                href={cardHref(r.productId, r.locationId)}
              >
                Stock card
              </a>
            ) : onOpenCard ? (
              <button
                type="button"
                className={control}
                onClick={() => onOpenCard(r.productId, r.locationId)}
              >
                Stock card
              </button>
            ) : null}
          </ItemDetails>
        ))}
        {!rows.length ? (
          <p className="p-6 text-center text-[13px] text-muted">
            {data.isLoading ? "Loading stock…" : "No matching stock"}
          </p>
        ) : null}
      </Card>
    </div>
  );
}
