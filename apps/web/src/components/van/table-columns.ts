import { fact, dateFact, type RecordColumn } from "../list-page/records-table";
import { formatStatus } from "../../lib/format";
import type { TruckWeek, TruckWeekList } from "./weekly-truck-stock-model";
import type { TripSettlement } from "./model";

export const cash = (value: number | null | undefined) =>
  value == null
    ? "Unknown"
    : new Intl.NumberFormat("en-PH", {
        style: "currency",
        currency: "PHP",
      }).format(value / 100);

/** Quantities retain their units and decimal scale; unlike raw totals, KG and PC never add together. */
export function quantities(
  lines: {
    uom: string;
    quantityScale?: string;
    quantity: number | null | undefined;
  }[],
) {
  if (!lines.length) return "0";
  const totals = new Map<string, number>();
  for (const line of lines) {
    if (line.quantity == null) return "Unknown";
    const scale = Number(line.quantityScale ?? 1);
    if (!(scale > 0)) return "Unknown";
    totals.set(line.uom, (totals.get(line.uom) ?? 0) + line.quantity / scale);
  }
  return [...totals]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([uom, amount]) =>
        `${amount.toLocaleString("en-PH", { maximumFractionDigits: 6 })} ${uom}`,
    )
    .join("; ");
}
export function requestNext(
  w: Pick<TruckWeek, "requestStatus" | "status" | "loading">,
) {
  if (w.status === "reviewed") return "Closed";
  if (w.status === "counted") return "Office to check";
  if (w.requestStatus === "submitted") return "CDM to review";
  if (w.requestStatus === "rejected") return "Salesman to revise";
  if (w.requestStatus !== "approved") return "Salesman to submit";
  return w.loading?.status === "closed"
    ? "Continue selling"
    : "Checker to load";
}
export const stockRequestColumns: RecordColumn<TruckWeek>[] = [
  fact(
    "number",
    "Request number",
    (w) => w.stockTransferNumber ?? "Not numbered",
    { primary: true },
  ),
  dateFact("week", "Week", (w) => w.weekStart),
  fact("salesman", "Salesman", (w) => w.seller, { filter: "select" }),
  fact("van", "Van", (w) => w.requestFacts?.vehicle ?? "Not assigned", {
    filter: "select",
  }),
  fact("branch", "Depot", (w) => w.requestFacts?.depot ?? "Not assigned", {
    filter: "select",
  }),
  fact("extra", "Extra stock", (w) =>
    quantities(w.lines.map((l) => ({ ...l, quantity: l.requestedBase }))),
  ),
  fact("leftover", "Leftover", (w) =>
    w.leftoverFacts
      ? quantities(
          w.leftoverFacts.lines.map((l) => ({ ...l, quantity: l.totalBase })),
        )
      : "Not counted",
  ),
  fact("approved", "Approved", (w) =>
    quantities(w.lines.map((l) => ({ ...l, quantity: l.approvedBase }))),
  ),
  fact("loaded", "Loaded", (w) =>
    quantities(w.lines.map((l) => ({ ...l, quantity: l.servedBase }))),
  ),
  fact(
    "sap",
    "SAP number",
    (w) =>
      w.encoderFacts?.sapOrderReference ||
      w.requestFacts?.sapOrderReference ||
      "Not set",
  ),
  fact("status", "Status", (w) => formatStatus(w.requestStatus ?? "draft"), {
    filter: "select",
  }),
  fact("next", "Next step", requestNext, { filter: "select" }),
];
export type WeekSummary = TruckWeekList["rows"][number];
export const weekColumns: RecordColumn<WeekSummary>[] = [
  fact(
    "number",
    "Request number",
    (w) => w.stockTransferNumber ?? "Not numbered",
    { primary: true },
  ),
  fact("seller", "Salesman", (w) => w.seller, { filter: "select" }),
  fact("van", "Van", (w) => w.requestFacts?.vehicle ?? "Not assigned", {
    filter: "select",
  }),
  fact("branch", "Depot", (w) => w.requestFacts?.depot ?? "Not assigned", {
    filter: "select",
  }),
  dateFact("week", "Week", (w) => w.weekStart),
  fact("status", "Status", (w) => formatStatus(w.status), { filter: "select" }),
  fact("products", "Products", (w) => w.lineCount),
  fact(
    "variance",
    "Stock difference",
    (w) =>
      w.totals.varianceBase == null
        ? "Not counted yet"
        : w.totals.varianceBase === 0
          ? "Balanced"
          : w.totals.varianceBase > 0
            ? `${w.totals.varianceBase} missing`
            : `${-w.totals.varianceBase} extra`,
    { sortValue: (w) => w.totals.varianceBase },
  ),
  fact(
    "reason",
    "Reasons missing",
    (w) =>
      w.totals.missingReasons
        ? `${w.totals.missingReasons} without reason`
        : "None",
    { sortValue: (w) => w.totals.missingReasons },
  ),
  ...(
    [
      ["requestedBase", "Requested"],
      ["approvedBase", "Approved"],
      ["servedBase", "Loaded"],
      ["shortfallBase", "Load shortfall"],
      ["soldBase", "Sold"],
      ["countedBase", "Counted"],
      ["varianceBase", "Difference"],
    ] as const
  ).map(([key, label]) =>
    fact<WeekSummary>(key, label, (w) =>
      w.lines
        ? quantities(w.lines.map((line) => ({ ...line, quantity: line[key] })))
        : "Not supplied",
    ),
  ),
  fact(
    "load",
    "Loading",
    (w) => formatStatus(w.loading?.status ?? "not_loaded"),
    { filter: "select" },
  ),
  dateFact("counted", "Count date", (w) => w.countedAt),
  fact("next", "Next step", requestNext, { filter: "select" }),
];
export const tripColumns: RecordColumn<TripSettlement>[] = [
  fact("number", "Trip number", (r) => r.tripNumber, { primary: true }),
  fact("van", "Van", (r) => r.truck, { filter: "select" }),
  fact("seller", "Salesman", (r) => r.seller, { filter: "select" }),
  fact("branch", "Branch", (r) => r.unit, { filter: "select" }),
  fact("route", "Route", (r) => r.route, { filter: "select" }),
  dateFact("date", "Date", (r) => r.date),
  fact("status", "Status", (r) => formatStatus(r.settlementStatus), {
    filter: "select",
  }),
  ...(
    [
      ["salesCentavos", "Sales"],
      ["discountsCentavos", "Discounts"],
    ] as const
  ).map(([key, label]) =>
    fact<TripSettlement>(key, label, (r) => r[key], {
      text: (r) => cash(r[key]),
      render: (r) => cash(r[key]),
    }),
  ),
  ...(
    [
      ["expectedCentavos", "Expected cash"],
      ["remittedCentavos", "Remitted"],
      ["varianceCentavos", "Difference"],
    ] as const
  ).map(([key, label]) =>
    fact<TripSettlement>(key, label, (r) => r.cash[key], {
      text: (r) => cash(r.cash[key]),
      render: (r) => cash(r.cash[key]),
    }),
  ),
  fact(
    "stock",
    "Count differences",
    (r) => r.stockCount?.varianceLines ?? null,
  ),
  fact("next", "Next step", (r) => r.nextAction, { filter: "select" }),
];
