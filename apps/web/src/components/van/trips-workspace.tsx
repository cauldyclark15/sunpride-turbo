"use client";
import { formatDate } from "../../lib/format";

import { ItemDetails, VisualSummary } from "../ops/visual-summary";
import { useState } from "react";
import { DispatchBoard } from "../presell/dispatch-board";
import Link from "next/link";
import { Button } from "@heroui/react";
import { apiFetch, useApi, useLive } from "../../lib/api";
import { usePermissions } from "../../lib/auth";
import { VanCashApproval } from "../van-cash-approval";
import { VanStockApproval } from "../van-stock-approval";
import { VanVoidApproval } from "../van-void-approval";
import { VanRefundApproval } from "../van-refund-approval";
import { VanDamageApprovals } from "../van-damage-approvals";
import type { TripSettlement, TripsDay } from "./model";
import { CashHandIn } from "./cash-hand-in";
import { frozenQuantity } from "./format";
import { RouteOperationsReview } from "./route-operations";
import { ReturnPickupReview } from "./return-pickups";
import { ReconciliationCorrections } from "./reconciliation-corrections";
import { SuggestedLoad } from "./suggested-load";
import { VanTripPlanning } from "./trip-planning";

export function pesos(value: number | null | undefined) {
  return value === null || value === undefined
    ? "Not counted"
    : new Intl.NumberFormat("en-PH", {
        style: "currency",
        currency: "PHP",
      }).format(value / 100);
}
export function settlementLabel(status: string) {
  return (
    (
      {
        planned: "Planned",
        loading: "Loading",
        pending_supervisor: "Pending supervisor",
        approved_pending_sap: "Approved — SAP pending",
        posted: "Posted to SAP",
        rejected: "Returned for correction",
        loaded: "Ready to depart",
        active: "On the road",
        closing: "Closing",
        reconciling: "Counted · needs close",
        review_required: "Needs review",
        needs_review: "Needs review",
        closed: "Settled",
        settled: "Settled",
        cancelled: "Cancelled",
      } as Record<string, string>
    )[status] ?? "Needs review"
  );
}
/** VAN-083: a counted trip cannot close at the office until the cash is received; say which side it waits for. */
export function tripStageLabel(trip: Pick<TripSettlement, "status" | "cash">) {
  if (trip.status === "reconciling" && trip.cash.declaredCentavos != null)
    return trip.cash.remittedCentavos == null
      ? "Waiting for cash receipt"
      : "Cash received · waiting for the seller's phone to close";
  return settlementLabel(trip.status);
}
export const hasVariance = (trip: TripSettlement) =>
  Boolean(
    trip.cash.varianceCentavos ||
    trip.cash.countVarianceCentavos ||
    trip.stockCount?.varianceLines,
  );
export function tripCsv(trip: TripSettlement) {
  const rows: unknown[][] = [
    ["Trip", trip.tripNumber, "Truck", trip.truck, "Seller", trip.seller],
    [
      "Product",
      "Loaded",
      "Reloaded",
      "Sold",
      "Voided",
      "Customer returns",
      "Damaged",
      "Expected on truck",
      "Counted",
      "Warehouse received",
      "Remaining on truck",
      "Variance",
      "Variance centavos",
    ],
    ...trip.stock.map((r) => [
      r.name,
      r.loaded.display,
      r.reloaded?.display ?? "Not captured",
      r.sold.display,
      r.voided.display,
      r.returned.display,
      r.damaged.display,
      r.expected.display,
      r.counted?.display ?? "Not counted",
      r.unloaded.display,
      r.remaining?.display ?? "Not captured",
      r.variance?.display ?? "Not counted",
      r.varianceCentavos ?? "Unknown value",
    ]),
    [],
    ["Opening float centavos", trip.cash.openingFloatCentavos ?? 0],
    ["Cash expected centavos", trip.cash.expectedCentavos],
    ["Cash remitted centavos", trip.cash.remittedCentavos ?? "Not counted"],
    ["Cash variance centavos", trip.cash.varianceCentavos ?? "Not counted"],
    ["Cash approved by", trip.cash.approvedBy ?? "No approval required"],
    [],
    ["Receipt", "Amount centavos", "Voided", "Reason", "Approved by"],
    ...trip.sales.map((s) => [
      s.receiptNumber,
      s.totalCentavos,
      s.voided ? "Yes" : "No",
      s.voidReason,
      s.approvedBy,
    ]),
  ];
  const cell = (v: unknown) =>
    `"${String(v ?? "")
      .replace(/^[=+\-@\t\r]/, "'$&")
      .replaceAll('"', '""')}"`;
  return (
    "\ufeff" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n"
  );
}
function downloadTrip(trip: TripSettlement) {
  const url = URL.createObjectURL(
    new Blob([tripCsv(trip)], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `${trip.tripNumber}-settlement.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
const tableClass =
  "w-full text-left text-sm [&_th]:px-3 [&_th]:py-3 [&_th]:font-medium [&_td]:px-3 [&_td]:py-3 [&_tr]:border-b [&_tr]:border-separator";

export function VanTripDetail({ trip }: { trip: TripSettlement }) {
  return (
    <article
      aria-label="Trip settlement"
      className="grid gap-6 rounded-xl border border-separator bg-surface p-5 print:border-0"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-widest text-muted">
            {formatDate(trip.date)} · {trip.unit} · {trip.route}
          </p>
          <h2 className="text-xl font-semibold">
            {trip.truck} · {trip.tripNumber}
          </h2>
          <p className="text-sm text-muted">
            {trip.seller} · {trip.plateNumber} · {tripStageLabel(trip)}
          </p>
        </div>
        <div className="flex gap-2 print:hidden">
          <Button variant="outline" onPress={() => downloadTrip(trip)}>
            Export trip CSV
          </Button>
          <Button variant="outline" onPress={() => window.print()}>
            Print settlement
          </Button>
        </div>
      </header>
      <p
        className={
          hasVariance(trip)
            ? "rounded-lg border border-warning p-3 text-sm"
            : "text-sm text-muted"
        }
      >
        {trip.nextAction}
      </p>
      <SuggestedLoad key={trip.tripId} trip={trip} />
      <section aria-label="Stock settlement" className="overflow-auto">
        <RouteOperationsReview trip={trip} />
        <ReturnPickupReview tripId={trip.tripId} />
        <ReconciliationCorrections trip={trip} />
        <h3 className="mb-2 font-medium">
          Opening load + reloads → net sales and returns → closing count →
          warehouse
        </h3>
        <table className={tableClass}>
          <thead>
            <tr>
              {[
                "Product",
                "Loaded",
                "Reloaded",
                "Sold",
                "Voided",
                "Returned",
                "Damaged",
                "Expected",
                "Counted",
                "Warehouse received",
                "Remaining on truck",
                "Variance",
                "Value",
              ].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {trip.stock.map((r) => (
              <tr
                key={r.productId}
                className={
                  r.variance?.base !== "0" && r.variance ? "bg-warning/5" : ""
                }
              >
                <td>
                  <strong>{r.name}</strong>
                  <small className="block text-muted">{r.code}</small>
                </td>
                <td>{r.loaded.display}</td>
                <td>{r.reloaded?.display ?? "Not captured"}</td>
                <td>{r.sold.display}</td>
                <td>{r.voided.display}</td>
                <td>{r.returned.display}</td>
                <td>{r.damaged.display}</td>
                <td>
                  {r.expected.display}
                  <small className="block text-muted">
                    Sellable {r.expectedAvailable.display} · Damaged{" "}
                    {r.expectedDamaged.display}
                  </small>
                </td>
                <td>{r.counted?.display ?? "Not counted"}</td>
                <td>{r.unloaded.display}</td>
                <td>{r.remaining?.display ?? "Not captured"}</td>
                <td>{r.variance?.display ?? "Not counted"}</td>
                <td>
                  {r.varianceCentavos === null
                    ? "Cost not set"
                    : pesos(r.varianceCentavos)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section aria-label="Cash settlement">
        <h3 className="mb-2 font-medium">
          Opening float + cash sales + collections − refunds → cash hand-in
        </h3>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {[
            ["Opening float", trip.cash.openingFloatCentavos ?? 0],
            ["Cash sales", trip.cash.cashSalesCentavos],
            ["Collections", trip.cash.collectionsCentavos],
            ["Refunds", trip.cash.refundsCentavos],
            ["Expected", trip.cash.expectedCentavos],
            ["Seller counted", trip.cash.declaredCentavos ?? null],
            ["Remitted", trip.cash.remittedCentavos],
            ["Variance", trip.cash.varianceCentavos],
          ].map(([label, value]) => (
            <div key={String(label)}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="text-lg tabular-nums">
                {pesos(value as number | null)}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-sm text-muted">
          {trip.cash.approvedBy
            ? `Cash difference approved by ${trip.cash.approvedBy}.`
            : trip.cash.countedAt === null
              ? "Cash has not been counted."
              : "Cash count recorded."}{" "}
          {trip.stockCount?.approvedBy
            ? `Stock difference approved by ${trip.stockCount.approvedBy}.`
            : ""}
        </p>
        {trip.cash.receivedBy && (
          <p className="text-xs text-muted">
            Cash received by {trip.cash.receivedBy}.
          </p>
        )}
        <CashHandIn trip={trip} />
      </section>
      <section aria-label="Receipts and voids">
        <h3 className="font-medium">Sales, voids & discounts</h3>
        <p className="text-sm text-muted">
          Net sales {pesos(trip.salesCentavos)} · Discounts{" "}
          {pesos(trip.discountsCentavos)}. Receipts keep their original
          sale-time facts.
        </p>
        <table className={tableClass}>
          <thead>
            <tr>
              <th>Receipt</th>
              <th>Store</th>
              <th>Total</th>
              <th>Decision</th>
            </tr>
          </thead>
          <tbody>
            {trip.sales.map((s) => (
              <tr key={s.saleId}>
                <td>
                  <details>
                    <summary>{s.receiptNumber}</summary>
                    <ul>
                      {s.receipt.lines.map((l, i) => (
                        <li key={i}>
                          {l.name} · {frozenQuantity(l)} ·{" "}
                          {pesos(Number(l.totalMinor))}
                        </li>
                      ))}
                    </ul>
                  </details>
                </td>
                <td>{s.receipt.customer.name}</td>
                <td>{pesos(s.totalCentavos)}</td>
                <td>
                  {s.voided
                    ? `Voided · ${s.approvedBy ?? "Approval missing"}`
                    : "Recorded"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section aria-label="Customer returns">
        <h3 className="font-medium">Customer returns</h3>
        {trip.returns.length === 0 ? (
          <p className="text-sm text-muted">No customer returns recorded</p>
        ) : (
          <ul>
            {trip.returns.map((r) => (
              <li
                key={r.returnId}
                className="border-b border-separator py-2 text-sm"
              >
                {r.returnNumber} · {r.lines.length} returned{" "}
                {r.lines.length === 1 ? "line" : "lines"}
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="text-xs text-muted">
        Expected stock is loaded − sold + voided + customer returns, before the
        count adjustment and depot hand-in. Damage stays on the truck in a
        separate stock status.
      </p>
    </article>
  );
}

export function VanTripsView({
  data,
  selected,
  onSelect,
}: {
  data: TripsDay;
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  const { can } = usePermissions();
  const sales = data.rows.reduce((n, r) => n + r.salesCentavos, 0),
    open = data.rows.filter((r) => r.unclosed).length,
    exceptions = data.rows.filter(hasVariance);
  const sorted = [...data.rows].sort(
    (a, b) =>
      Number(hasVariance(b)) - Number(hasVariance(a)) ||
      Number(b.unclosed) - Number(a.unclosed),
  );
  const max = Math.max(1, ...data.trend.map((t) => t.salesCentavos));
  return (
    <div className="grid gap-6">
      {exceptions.length > 0 && (
        <p className="text-[13px] text-muted">
          {exceptions.length}{" "}
          {exceptions.length === 1 ? "trip needs" : "trips need"} a variance
          review
        </p>
      )}
      <VisualSummary
        tiles={[
          {
            label: "Sales",
            value: pesos(sales),
            detail: `Prior day ${pesos(data.priorSalesCentavos)}`,
          },
          {
            label: "Open / closed",
            value: `${open} / ${data.rows.length - open}`,
          },
          {
            label: "Cash expected",
            value: pesos(
              data.rows.reduce((n, r) => n + r.cash.expectedCentavos, 0),
            ),
          },
          {
            label: "Cash handed in",
            value:
              data.rows.length > 0 &&
              data.rows.every((r) => r.cash.remittedCentavos == null)
                ? "Not counted"
                : pesos(
                    data.rows.reduce(
                      (n, r) => n + (r.cash.remittedCentavos ?? 0),
                      0,
                    ),
                  ),
            detail: `${data.rows.filter((r) => r.cash.remittedCentavos == null).length} not received`,
          },
          { label: "Variance trips", value: String(exceptions.length) },
        ]}
        label="Trips · differences"
        data={[
          {
            label: "Cash differs",
            value: data.rows.filter(
              (r) => r.cash.varianceCentavos || r.cash.countVarianceCentavos,
            ).length,
          },
          {
            label: "Stock differs",
            value: data.rows.filter((r) => r.stockCount?.varianceLines).length,
          },
          {
            label: "No difference recorded",
            value: data.rows.filter((r) => !hasVariance(r)).length,
          },
        ]}
      />
      <details className="rounded-xl border border-border p-4">
        <summary className="cursor-pointer text-[13px]">
          Sales target ·{" "}
          {data.targetCentavos == null
            ? "Needs setup"
            : pesos(data.targetCentavos)}
        </summary>
        {can("target.manage") ? (
          <Link href="/sales?tab=targets" className="text-xs underline">
            Set targets
          </Link>
        ) : null}
        <section
          aria-label="Sales trend"
          className="rounded-xl border border-separator p-4"
        >
          <h2 className="text-sm font-medium">Last 14 days · net van sales</h2>
          {data.trend.length === 0 ? (
            <p className="text-sm text-muted">No trips in this period</p>
          ) : (
            <ol className="mt-3 flex h-28 items-end gap-2">
              {data.trend.map((t) => (
                <li
                  key={t.date}
                  className="flex min-w-0 flex-1 flex-col items-center gap-1 text-[10px] text-muted"
                >
                  <span>{pesos(t.salesCentavos)}</span>
                  <span
                    className="w-full rounded-t bg-foreground/70"
                    style={{
                      height: `${Math.max(2, (t.salesCentavos / max) * 70)}px`,
                    }}
                  />
                  <span>{t.date.slice(5)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </details>
      <section
        aria-label="Trips for the day"
        className="rounded-xl border border-border bg-surface"
      >
        {sorted.map((r) => (
          <div key={r.tripId} aria-selected={selected === r.tripId}>
            <ItemDetails
              name={r.truck}
              meta={r.seller}
              amount={pesos(r.salesCentavos)}
              age={r.unclosed ? "Open" : "Closed"}
            >
              <p>
                {r.tripNumber} · {settlementLabel(r.settlementStatus)}
              </p>
              <dl className="grid gap-3 sm:grid-cols-3">
                <div>
                  <dt className="text-muted">Expected cash</dt>
                  <dd>{pesos(r.cash.expectedCentavos)}</dd>
                </div>
                <div>
                  <dt className="text-muted">Remitted</dt>
                  <dd>{pesos(r.cash.remittedCentavos)}</dd>
                </div>
                <div>
                  <dt className="text-muted">Difference</dt>
                  <dd>{pesos(r.cash.varianceCentavos)}</dd>
                </div>
              </dl>
              {r.stockCount?.varianceLines ? (
                <p>Stock count differs · {r.stockCount.varianceLines} lines</p>
              ) : null}
              <p>{r.nextAction}</p>
              <button
                className="h-8 rounded-[10px] border border-border px-3 text-[13px]"
                onClick={() => onSelect(r.tripId)}
              >
                Open trip
              </button>
            </ItemDetails>
          </div>
        ))}
        {data.rows.length === 0 ? (
          <p className="p-5 text-sm text-muted">
            No trips planned for this day.
          </p>
        ) : null}
      </section>
      <p className="text-xs text-muted">
        Server-authorized snapshot ·{" "}
        {new Intl.DateTimeFormat("en-PH", {
          timeZone: "Asia/Manila",
          dateStyle: "medium",
          timeStyle: "short",
        }).format(data.asOf)}
        . Unsynced handheld work is not included.
      </p>
    </div>
  );
}

/** Mount under Vans & cash; approvals retain their existing workflow exports. */
export function VanTripsWorkspace({
  initialDate,
  initialTripId = null,
  initialDispatch = false,
}: {
  initialDate?: string;
  initialTripId?: string | null;
  initialDispatch?: boolean;
} = {}) {
  const permissions = usePermissions();
  const [date, setDate] = useState(
    initialDate ??
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Manila",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date()),
  );
  const [selected, setSelected] = useState<string | null>(initialTripId);
  const [dispatch, setDispatch] = useState(initialDispatch);
  const day = useApi<TripsDay>(
    permissions.can("van.read") ? ["van", "trips", date] : null,
    ({ signal }) => apiFetch("/api/v1/van/trips", { query: { date }, signal }),
  );
  const detail = useApi<TripSettlement>(
    permissions.can("van.read") && selected ? ["van", "trip", selected] : null,
    ({ signal }) =>
      apiFetch("/api/v1/van/trip", { query: { tripId: selected }, signal }),
  );
  useLive(["van"], [["van"]]);
  function navigate(nextDate: string, id: string | null) {
    setDate(nextDate);
    setSelected(id);
    const url = new URL(window.location.href);
    url.searchParams.set("date", nextDate);
    if (id) url.searchParams.set("tripId", id);
    else url.searchParams.delete("tripId");
    window.history.replaceState(null, "", url);
  }
  if (!permissions.can("van.read"))
    return <p>Van settlement is not available for this account.</p>;
  return (
    <main data-wave2c className="grid gap-6">
      <nav className="flex gap-2 print:hidden" aria-label="Truck workspace">
        <button onClick={() => setDispatch(false)} aria-pressed={!dispatch}>
          Truck settlement
        </button>
        <button onClick={() => setDispatch(true)} aria-pressed={dispatch}>
          Pre-sell dispatch
        </button>
      </nav>
      {dispatch ? (
        <DispatchBoard initialDate={date} />
      ) : (
        <>
          <header className="flex flex-wrap items-end justify-between gap-4 print:hidden">
            <div>
              <p className="text-xs uppercase tracking-widest text-muted">
                Vans & cash
              </p>
              <h1 className="text-2xl font-semibold">
                Is every truck accounted for?
              </h1>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs">
                Manila day
                <input
                  aria-label="Trip date"
                  type="date"
                  value={date}
                  onChange={(e) => navigate(e.target.value, null)}
                />
              </label>
              <a
                className="text-sm underline"
                href={`/api/v1/van/trips?date=${date}&format=csv`}
              >
                Export day CSV
              </a>
              <Button variant="outline" onPress={() => window.print()}>
                Print day
              </Button>
            </div>
          </header>
          {permissions.can("van.manage") && (
            <VanTripPlanning
              date={date}
              onPlanned={(id) => navigate(date, id)}
            />
          )}
          {day.error ? (
            <p role="alert">
              {day.error.message}{" "}
              <button onClick={() => void day.refetch()}>Try again</button>
            </p>
          ) : day.data ? (
            <VanTripsView
              data={day.data}
              selected={selected}
              onSelect={(id) => navigate(date, id)}
            />
          ) : (
            <p role="status">Loading truck settlements…</p>
          )}
          {selected &&
            (detail.error ? (
              <p role="alert">{detail.error.message}</p>
            ) : detail.data ? (
              <VanTripDetail trip={detail.data} />
            ) : (
              <p role="status">Loading trip detail…</p>
            ))}
          <div className="grid gap-5 print:hidden">
            <VanDamageApprovals />
            <VanVoidApproval />
            <VanRefundApproval />
            <VanStockApproval />
            <VanCashApproval />
          </div>
        </>
      )}
    </main>
  );
}
