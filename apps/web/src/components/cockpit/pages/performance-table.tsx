import {
  SetupTable,
  setupColumn,
  type SetupColumn,
} from "../../list-page/setup-table";
import { useTableLocation } from "../../list-page/table-location";
import { customerRecordHref } from "../../customers/list-navigation";
import { formatPhp, formatCount, formatDelta, humanize } from "../format";
import type { AnalyticsQuery } from "../api";
import type { StoreRow } from "../types";
import { readStoreTable } from "./store-table-reader";

export function performanceColumns(): SetupColumn<StoreRow>[] {
  const php = (n: number) => formatPhp(n, { cents: true });
  const numeric = (
    key: string,
    label: string,
    value: (r: StoreRow) => number | null,
    format: (value: number) => string,
  ): SetupColumn<StoreRow> => {
    const text = (r: StoreRow) =>
      value(r) === null ? "Not recorded" : format(value(r)!);
    return {
      ...setupColumn<StoreRow>(key, label, value),
      align: "right",
      text,
      render: text,
    };
  };
  return [
    setupColumn("name", "Store", (r) => r.name, { primary: true }),
    setupColumn("code", "Code", (r) => r.code),
    setupColumn("channel", "Channel", (r) => humanize(r.channel), {
      filter: true,
    }),
    setupColumn("territory", "Territory", (r) => r.territory, { filter: true }),
    setupColumn("address", "Address", (r) => r.address),
    setupColumn(
      "status",
      "Status",
      (r) =>
        ({
          active: "Active",
          new: "New",
          lost: "Lost",
          dormant: "Dormant",
          never: "No orders yet",
        })[r.status],
      { filter: true },
    ),
    numeric("sales", "Sales", (r) => r.salesPeriod, php),
    numeric("prior", "Prior period", (r) => r.salesPrior, php),
    numeric(
      "delta",
      "vs prior",
      (r) => r.deltaPct,
      (n) => formatDelta(n).text,
    ),
    setupColumn("lastOrder", "Last order", (r) => r.lastOrderAt, {
      filter: "date",
    }),
    setupColumn("lastVisit", "Last visit", (r) => r.lastVisitAt, {
      filter: "date",
    }),
    numeric("skus", "Products", (r) => r.skuCount, formatCount),
    numeric("gaps", "Gaps", (r) => r.mustSellGaps, formatCount),
    numeric("ar", "Open balance", (r) => r.arBalance, php),
    setupColumn("next", "Next step", (r) =>
      r.mustSellGaps
        ? "Review product gaps"
        : r.status === "never"
          ? "Plan first visit"
          : r.status === "lost" || r.status === "dormant"
            ? "Plan follow-up"
            : "Review sales",
    ),
  ];
}
export function PerformanceTable({
  rows,
  query,
  link,
  listParams,
}: {
  rows: StoreRow[];
  query: AnalyticsQuery;
  link: (href: string) => string;
  listParams: URLSearchParams;
}) {
  const location = useTableLocation();
  const saved = new URLSearchParams(listParams);
  for (const [key, value] of location)
    if (key.startsWith("performance.")) saved.set(key, value);
  return (
    <SetupTable<StoreRow>
      id="performance"
      initialSort={{ key: "sales", direction: "desc" }}
      noun={{ one: "store", many: "stores" }}
      rows={rows}
      columns={performanceColumns()}
      rowKey={(r) => r.storeId}
      rowHref={(r) => link(customerRecordHref(r.storeId, saved))}
      load={async (signal) => (await readStoreTable(query, signal)).rows}
      scope={JSON.stringify(query)}
    />
  );
}
