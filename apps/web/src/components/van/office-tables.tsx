"use client";
import type { ReactNode } from "react";
import { stockDifference, stockCountBase } from "./weekly-truck-stock-model";
import { apiFetch } from "../../lib/api";
import { formatDateTime, formatStatus } from "../../lib/format";
import {
  RecordsTable,
  fact,
  dateFact,
  type RecordColumn,
} from "../list-page/records-table";
import {
  officeMoney,
  type OfficeDay,
  type OfficeAuditData,
  type OfficeAuditLine,
} from "./office-week";
import { quantities } from "./table-columns";
export function OfficeVisitTable({
  data,
  weekId,
}: {
  data: OfficeDay;
  weekId?: string;
}) {
  type Visit = OfficeDay["visits"][number];
  const time = (
    key: "startedAt" | "endedAt",
    label: string,
  ): RecordColumn<Visit> => ({
    ...dateFact<Visit>(key, label, (r) => r[key]),
    text: (r) => formatDateTime(r[key]),
    render: (r) => formatDateTime(r[key]),
  });
  return (
    <RecordsTable
      id="week-visits"
      noun={{ one: "visit", many: "visits" }}
      rows={data.visits}
      rowKey={(r) => r.id}
      scope={`${weekId}:${data.day}`}
      load={async (signal) => {
        if (!weekId) throw new Error("Open the van week and try again.");
        return (
          await apiFetch<OfficeDay>("/api/v1/truck-weeks/day", {
            query: { id: weekId, day: data.day },
            signal,
          })
        ).visits;
      }}
      columns={[
        fact<Visit>("store", "Store", (r) => r.store, {
          primary: true,
          filter: "select",
        }),
        fact<Visit>("order", "Call order", (r) => r.order),
        time("startedAt", "Started"),
        time("endedAt", "Finished"),
        fact<Visit>("status", "Status", (r) => formatStatus(r.status), {
          filter: "select",
        }),
        ...(
          [
            ["salesMinor", "Sales"],
            ["collectionsMinor", "Collections"],
          ] as const
        ).map(([key, label]) =>
          fact<Visit>(key, label, (r) => r[key], {
            text: (r) => officeMoney(r[key]),
            render: (r) => officeMoney(r[key]),
          }),
        ),
        fact<Visit>("returns", "Returns", (r) => r.returnedBase),
        fact<Visit>(
          "reason",
          "No-sale reason",
          (r) => r.noSaleReason ?? "None",
          { filter: "select" },
        ),
        fact<Visit>("notes", "Notes", (r) => r.notes.join("; ") || "None"),
        fact<Visit>("next", "Next step", (r) =>
          r.endedAt ? "Recorded" : "Finish visit",
        ),
      ]}
    />
  );
}
export function officeAuditLines(a: OfficeAuditData): OfficeAuditLine[] {
  if (a.locked) return a.facts?.lines ?? [];
  return a.basis
    ? a.basis.lines.map((l) => ({
        ...l,
        ...a.facts?.lines.find((f) => f.productId === l.productId),
        loadedBase: l.loadedBase,
        soldBase: l.soldBase,
        salesmanBase: l.salesmanBase,
      }))
    : (a.facts?.lines ?? []);
}
export function previewOfficeLines(
  audit: OfficeAuditData,
  counts?: Record<string, string>,
  remaining?: Record<string, string>,
  reasons?: Record<string, string>,
): OfficeAuditLine[] {
  return officeAuditLines(audit).map((row) => ({
    ...row,
    ...(counts
      ? {
          checkerBase:
            stockCountBase(counts[row.productId] ?? "", row.quantityScale) ??
            undefined,
        }
      : {}),
    ...(remaining
      ? {
          remainingBase:
            stockCountBase(
              remaining[row.productId] || "0",
              row.quantityScale,
            ) ?? undefined,
        }
      : {}),
    ...(reasons ? { reason: reasons[row.productId] ?? row.reason } : {}),
  }));
}
export function OfficeAuditTable({
  audit,
  rowEnd,
  counts,
  remaining,
  reasons,
}: {
  audit: OfficeAuditData;
  rowEnd?: (row: OfficeAuditLine) => ReactNode;
  counts?: Record<string, string>;
  remaining?: Record<string, string>;
  reasons?: Record<string, string>;
}) {
  const count = (r: OfficeAuditLine, amount: number | null | undefined) =>
    amount == null
      ? "Not counted"
      : quantities([
          { uom: r.uom, quantityScale: r.quantityScale, quantity: amount },
        ]);
  const difference = (r: OfficeAuditLine) => {
    if (r.checkerBase == null) return "Not counted";
    const delta = r.checkerBase - (r.loadedBase - r.soldBase);
    return stockDifference(-delta, r);
  };
  const columns = [
    fact<OfficeAuditLine>("name", "Product", (r) => r.name, { primary: true }),
    fact<OfficeAuditLine>("code", "Code", (r) => r.code),
    fact<OfficeAuditLine>("uom", "UOM", (r) => r.uom, { filter: "select" }),
    ...(
      [
        ["loadedBase", "Loaded"],
        ["soldBase", "Sold"],
        ["returnedBase", "Returned"],
        ["salesmanBase", "Salesman count"],
        ["checkerBase", "Checker count"],
        ["remainingBase", "Left on van"],
      ] as const
    ).map(([key, label]) =>
      fact<OfficeAuditLine>(key, label, (r) => r[key], {
        text: (r) => count(r, r[key]),
        render: (r) => count(r, r[key]),
      }),
    ),
    fact<OfficeAuditLine>(
      "expected",
      "Expected",
      (r) => r.loadedBase - r.soldBase,
      {
        text: (r) => count(r, r.loadedBase - r.soldBase),
        render: (r) => count(r, r.loadedBase - r.soldBase),
      },
    ),
    fact<OfficeAuditLine>(
      "difference",
      "Difference",
      (r) =>
        r.checkerBase == null
          ? null
          : r.checkerBase - (r.loadedBase - r.soldBase),
      { text: difference, render: difference },
    ),
    fact<OfficeAuditLine>("reason", "Reason", (r) => r.reason || "None", {
      filter: "select",
    }),
    fact<OfficeAuditLine>("status", "Status", () =>
      audit.locked ? "Closed" : audit.check ? "Count checked" : "To count",
    ),
  ];
  return (
    <RecordsTable
      id="week-audit"
      noun={{ one: "product", many: "products" }}
      rows={previewOfficeLines(audit, counts, remaining, reasons)}
      rowKey={(r) => r.productId}
      scope={audit.weekId}
      columns={columns}
      compactRow={(r) => (
        <div className="grid min-w-0 gap-3 p-3" data-office-count={r.productId}>
          <strong className="break-words">{r.name}</strong>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            {columns
              .filter((c) => c.key !== "name")
              .map((c) => (
                <div
                  key={c.key}
                  className={`min-w-0 break-words text-sm ${c.key === "reason" ? "col-span-full" : ""}`}
                >
                  <span className="block text-xs text-muted">{c.label}</span>
                  {c.render(r)}
                </div>
              ))}
          </div>
          {rowEnd?.(r)}
        </div>
      )}
      load={async (signal) => {
        const fresh = await apiFetch<OfficeAuditData>(
          "/api/v1/truck-weeks/audit",
          { query: { id: audit.weekId }, signal },
        );
        if (
          counts &&
          (fresh.basisHash !== audit.basisHash || fresh.locked !== audit.locked)
        )
          throw new Error(
            "The count changed. Reopen the van week and try again.",
          );
        return previewOfficeLines(fresh, counts, remaining, reasons);
      }}
    />
  );
}
