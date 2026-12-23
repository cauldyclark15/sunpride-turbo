"use client";

import { csvHref, useAnalytics } from "../api";
import {
  formatCases,
  formatCount,
  formatPhp,
  formatTime,
  humanize,
} from "../format";
import {
  CockpitPage,
  SharedDrillTable as DrillTable,
  EmptyState,
  KpiGrid,
  PageData,
  Panel,
  PeriodScopeBar,
  StatusChip,
  type DrillColumn,
} from "../kit";
import type { VanRow, VansResponse } from "../types";
import { usePageQuery } from "./shared";

function Variance({
  value,
  unit,
}: {
  value: number | null;
  unit: "php" | "cases";
}) {
  if (value === null) return <span className="text-muted">Not yet</span>;
  const text =
    value === 0
      ? "Balanced"
      : unit === "php"
        ? `${formatPhp(Math.abs(value), { cents: true })} ${value < 0 ? "short" : "over"}`
        : `${formatCases(Math.abs(value))} ${value > 0 ? "missing" : "extra"}`;
  return (
    <span
      data-variance={value === 0 ? "none" : value < 0 ? "short" : "over"}
      className={
        value === 0
          ? "text-muted"
          : "rounded-md bg-[#c8102e]/[0.08] px-1.5 py-0.5 font-semibold text-[#b4101f]"
      }
    >
      {text}
    </span>
  );
}

function varianceText(value: number | null, unit: "php" | "cases") {
  if (value === null) return "Not yet";
  return value === 0
    ? "Balanced"
    : unit === "php"
      ? `${formatPhp(Math.abs(value), { cents: true })} ${value < 0 ? "short" : "over"}`
      : `${formatCases(Math.abs(value))} ${value > 0 ? "missing" : "extra"}`;
}

export const vanColumns: DrillColumn<VanRow>[] = [
  {
    key: "truck",
    label: "Truck",
    render: (r) => r.truck,
    sort: (r) => r.truck,
  },
  {
    key: "seller",
    label: "Salesman",
    render: (r) => r.seller,
    sort: (r) => r.seller,
  },
  {
    key: "status",
    label: "Status",
    render: (r) => <StatusChip status={r.status} />,
    text: (r) => humanize(r.status),
    sort: (r) => r.status,
  },
  {
    key: "closed",
    label: "Closed",
    render: (r) =>
      r.closedAt === null ? "Still open" : formatTime(r.closedAt),
    sort: (r) => r.closedAt,
  },
  {
    key: "loaded",
    label: "Loaded cases",
    render: (r) => formatCount(r.loadedCases),
    sort: (r) => r.loadedCases,
  },
  {
    key: "sold",
    label: "Sold cases",
    render: (r) => formatCount(r.soldCases),
    sort: (r) => r.soldCases,
  },
  {
    key: "returned",
    label: "Returned cases",
    render: (r) =>
      r.returnedCases === null ? "On route" : formatCount(r.returnedCases),
    sort: (r) => r.returnedCases,
  },
  {
    key: "customerReturns",
    label: "Customer returns",
    render: (r) =>
      r.customerReturns === undefined
        ? "Not recorded"
        : r.customerReturns.length
          ? r.customerReturns
              .map((s) => `${s.name}: ${s.quantity.display}`)
              .join("; ")
          : "None",
  },
  {
    key: "stockVar",
    label: "Stock variance",
    align: "right",
    render: (r) => <Variance value={r.stockVarianceCases} unit="cases" />,
    text: (r) => varianceText(r.stockVarianceCases, "cases"),
    sort: (r) => r.stockVarianceCases,
  },
  {
    key: "sales",
    label: "Sales",
    align: "right",
    render: (r) => formatPhp(r.salesCentavos),
    sort: (r) => r.salesCentavos,
  },
  {
    key: "cashExpected",
    label: "Cash expected",
    align: "right",
    render: (r) => formatPhp(r.cashExpected, { cents: true }),
    sort: (r) => r.cashExpected,
  },
  {
    key: "cashRemitted",
    label: "Cash remitted",
    align: "right",
    render: (r) =>
      r.cashRemitted === null
        ? "Not yet"
        : formatPhp(r.cashRemitted, { cents: true }),
    sort: (r) => r.cashRemitted,
  },
  {
    key: "variance",
    label: "Cash variance",
    align: "right",
    render: (r) => <Variance value={r.variance} unit="php" />,
    text: (r) => varianceText(r.variance, "php"),
    sort: (r) => r.variance,
  },
  {
    key: "voids",
    label: "Voids",
    align: "right",
    render: (r) => formatCount(r.voids),
    sort: (r) => r.voids,
  },
  {
    key: "discounts",
    label: "Discounts",
    align: "right",
    render: (r) => formatPhp(r.discountsCentavos),
    sort: (r) => r.discountsCentavos,
  },
];

export function VansView({
  data,
  csv,
  link = (href) => href,
}: {
  data: VansResponse;
  csv: string;
  link?: (href: string) => string;
}) {
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2">
        <a
          href={link("/van-trips#load-stock")}
          className="w-fit rounded-lg border border-border px-4 py-2 text-sm print:hidden"
        >
          Load stock
        </a>
        <a
          href={link("/van-trips?view=dispatch")}
          className="w-fit rounded-lg border border-border px-4 py-2 text-sm print:hidden"
        >
          Pre-sell dispatch and driver manifests
        </a>
      </div>
      <KpiGrid kpis={data.kpis} />
      <Panel title="Trips" question="Stock, cash and differences" flush>
        <DrillTable
          csvHref={csv}
          label="Van trips"
          columns={vanColumns}
          rows={data.rows}
          rowKey={(r) => r.tripId}
          // MOUNT: VanTripsWorkspace (@/components/van) at /van-trips reads ?trip=<tripId>.
          rowHref={(r) =>
            link(`/van-trips?trip=${encodeURIComponent(r.tripId)}`)
          }
          initialSort={{ key: "variance", dir: "asc" }}
          empty={<EmptyState variant="zero" title="No van trips on this day" />}
        />
      </Panel>
    </div>
  );
}

export function VansPage() {
  const { query, link } = usePageQuery(["date"]);
  const result = useAnalytics("vans", query);
  return (
    <CockpitPage
      tableOwnsDownload
      title="Vans & cash"
      question="Is every truck's stock and money accounted for?"
      header={result.data}
      bar={
        <PeriodScopeBar
          mode="day"
          showChannel={false}
          scopeLabel={result.data?.scope.label}
        />
      }
    >
      <PageData result={result} label="van figures">
        {(data) => (
          <VansView data={data} csv={csvHref("vans", query)} link={link} />
        )}
      </PageData>
    </CockpitPage>
  );
}
