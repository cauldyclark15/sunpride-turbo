"use client";

import type { ReactNode } from "react";
import { apiFetch } from "../../lib/api";
import {
  RecordsTable,
  fact,
  type RecordColumn,
} from "../list-page/records-table";
import type {
  TruckWeek,
  TruckWeekLine,
  LeftoverFacts,
} from "./weekly-truck-stock-model";
import { stockQuantity } from "./weekly-truck-stock-model";

export const readWeek = (id: string, signal: AbortSignal) =>
  apiFetch<TruckWeek>("/api/v1/truck-weeks", { query: { id }, signal });

export const requestLineColumns: RecordColumn<TruckWeekLine>[] = [
  fact("name", "Product", (r) => r.name, { primary: true }),
  fact("code", "Code", (r) => r.code),
  fact("uom", "UOM", (r) => r.uom, { filter: "select" }),
  ...(
    [
      ["requestedBase", "Asked"],
      ["approvedBase", "Approved"],
    ] as const
  ).map(([key, label]) =>
    fact<TruckWeekLine>(key, label, (r) => r[key], {
      render: (r) =>
        key === "approvedBase" ? (
          <strong>
            {r[key] == null ? "Not approved" : stockQuantity(r[key], r)}
          </strong>
        ) : (
          stockQuantity(r[key], r)
        ),
      text: (r) =>
        key === "approvedBase" && r[key] == null
          ? "Not approved"
          : stockQuantity(r[key], r),
      sortValue: (r) =>
        r[key] == null ? null : r[key]! / Number(r.quantityScale ?? 1),
    }),
  ),
];

export function RequestLinesTable({ week }: { week: TruckWeek }) {
  const rows = (w: TruckWeek) =>
    w.lines
      .filter(
        (l) =>
          l.requestedBase > 0 ||
          (w.requestStatus === "approved" && (l.approvedBase ?? 0) > 0),
      )
      .map((l) =>
        w.requestStatus === "approved" ? l : { ...l, approvedBase: null },
      );
  return (
    <RecordsTable
      id="request-products"
      noun={{ one: "product", many: "products" }}
      rows={rows(week)}
      columns={requestLineColumns}
      rowKey={(r) => r.productId}
      scope={week.id}
      load={async (signal) => rows(await readWeek(week.id, signal))}
    />
  );
}

type Leftover = LeftoverFacts["lines"][number];
export const leftoverColumns: RecordColumn<Leftover>[] = [
  fact("name", "Product", (r) => r.name, { primary: true }),
  fact("code", "Code", (r) => r.code),
  fact("uom", "UOM", (r) => r.uom, { filter: "select" }),
  ...(
    [
      ["unsold", "Unsold"],
      ["damaged", "Damaged"],
      ["expired", "Expired"],
      ["customerReturns", "Customer returns"],
    ] as const
  ).map(([key, label]) =>
    fact<Leftover>(key, label, (r) => r.quantities?.[key], {
      text: (r) => (r.quantities ? stockQuantity(r.quantities[key], r) : "—"),
      render: (r) => (r.quantities ? stockQuantity(r.quantities[key], r) : "—"),
      sortValue: (r) =>
        r.quantities ? r.quantities[key] / Number(r.quantityScale) : null,
    }),
  ),
  fact("total", "Total", (r) => r.totalBase / Number(r.quantityScale), {
    text: (r) => stockQuantity(r.totalBase, r),
    render: (r) => stockQuantity(r.totalBase, r),
  }),
  fact(
    "classification",
    "Classification",
    (r) => (r.quantities ? "Classified" : "Unclassified"),
    { filter: "select" },
  ),
];
export function CarriedStockTable({
  facts,
  weekId,
}: {
  facts?: LeftoverFacts | null;
  weekId?: string;
}) {
  return (
    <RecordsTable
      id="carried-stock"
      noun={{ one: "product", many: "products" }}
      rows={facts?.lines ?? []}
      columns={leftoverColumns}
      rowKey={(r) => r.productId}
      scope={weekId ?? ""}
      load={async (signal) => {
        if (!weekId)
          throw new Error("Open a saved stock request and try again.");
        return (await readWeek(weekId, signal)).leftoverFacts?.lines ?? [];
      }}
    />
  );
}

export type LoadingRow = TruckWeekLine & {
  actual?: NonNullable<TruckWeek["loading"]>["lines"][number];
};
export function loadingRows(w: TruckWeek): LoadingRow[] {
  return w.lines
    .filter((r) => !r.notLoaded)
    .map((r) => {
      const actual = w.loading?.lines.find((a) => a.productId === r.productId);
      return {
        ...r,
        actual,
        approvedBase: actual?.approvedBase ?? r.approvedBase,
      };
    });
}
export const loadingDifference = (r: LoadingRow) => {
  const n = r.actual?.varianceBase;
  return n == null
    ? "Not entered"
    : n === 0
      ? "As approved"
      : `${stockQuantity(Math.abs(n), r)} ${n < 0 ? "less" : "more"}`;
};
export const loadingColumns: RecordColumn<LoadingRow>[] = [
  ...requestLineColumns,
  ...(
    [
      ["loadedBase", "Loaded"],
      ["confirmedBase", "Salesman"],
      ["varianceBase", "Difference"],
      ["vanOnHandBase", "Van stock"],
    ] as const
  ).map(([key, label]) =>
    fact<LoadingRow>(key, label, (r) => r.actual?.[key], {
      text: (r) =>
        key === "varianceBase"
          ? loadingDifference(r)
          : r.actual?.[key] == null
            ? "Waiting"
            : stockQuantity(r.actual[key], r),
      render: (r) =>
        key === "varianceBase"
          ? loadingDifference(r)
          : r.actual?.[key] == null
            ? "Waiting"
            : stockQuantity(r.actual[key], r),
      sortValue: (r) =>
        r.actual?.[key] == null
          ? null
          : r.actual[key]! / Number(r.quantityScale ?? 1),
    }),
  ),
  fact(
    "status",
    "Status",
    (r) =>
      r.actual?.loadedBase == null
        ? "To load"
        : r.actual.confirmedBase == null
          ? "Salesman to confirm"
          : "Confirmed",
    { filter: "select" },
  ),
  fact("photo", "Photo", (r) =>
    r.actual?.photoFileId ? "Photo supplied" : "No photo",
  ),
];
export function LoadingLinesTable({
  week,
  rowEnd,
}: {
  week: TruckWeek;
  rowEnd?: (row: LoadingRow) => ReactNode;
}) {
  return (
    <RecordsTable
      id="loading-products"
      noun={{ one: "product", many: "products" }}
      rows={loadingRows(week)}
      columns={loadingColumns}
      rowKey={(r) => r.productId}
      scope={week.id}
      load={async (signal) => loadingRows(await readWeek(week.id, signal))}
      rowEnd={rowEnd}
    />
  );
}
