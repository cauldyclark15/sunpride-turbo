"use client";
import { apiFetch } from "../../../lib/api";
import { formatStatus } from "../../../lib/format";
import {
  RecordsTable,
  fact,
  dateFact,
  type RecordColumn,
} from "../../list-page/records-table";
import type { MoneyResponse, MoneyRow, VanRow, VansResponse } from "../types";
import { formatPhp } from "../format";
/** Reauthorize the same report period/scope, without using a cached download or a file endpoint. */
async function reportRows<T>(href: string, signal: AbortSignal): Promise<T[]> {
  const url = new URL(href, window.location.origin);
  url.searchParams.delete("format");
  return (await apiFetch<{ rows: T[] }>(url.pathname + url.search, { signal }))
    .rows;
}
export function MoneyRecords({
  data,
  csv,
}: {
  data: MoneyResponse;
  csv: string;
}) {
  const columns: RecordColumn<MoneyRow>[] = [
    fact("name", "Account", (r) => r.name, { primary: true }),
    fact("code", "Code", (r) => r.code),
    fact("status", "Status", (r) => formatStatus(r.status), {
      filter: "select",
    }),
    fact("salesman", "Salesman", (r) => r.agent ?? "Not assigned", {
      filter: "select",
    }),
    fact("channel", "Channel", (r) => r.channel, { filter: "select" }),
    ...(
      [
        ["balance", "Balance"],
        ["current", "Not due"],
        ["d1_30", "1–30 days"],
        ["d31_60", "31–60 days"],
        ["d61_90", "61–90 days"],
        ["d90p", "Over 90 days"],
        ["creditLimit", "Limit"],
      ] as const
    ).map(([key, label]) =>
      fact<MoneyRow>(key, label, (r) => r[key], {
        text: (r) => formatPhp(r[key], { cents: true }),
        render: (r) => formatPhp(r[key], { cents: true }),
      }),
    ),
    dateFact("paid", "Last paid", (r) => r.lastPaymentAt),
    fact("next", "Next step", (r) =>
      r.status === "over_limit"
        ? "Review credit"
        : r.status === "overdue"
          ? "Follow up payment"
          : "Monitor balance",
    ),
  ];
  return (
    <RecordsTable
      id="accounts"
      noun={{ one: "account", many: "accounts" }}
      rows={data.rows}
      columns={columns}
      rowKey={(r) => r.accountId}
      scope={csv}
      load={(signal) => reportRows<MoneyRow>(csv, signal)}
    />
  );
}
export function VansRecords({
  data,
  csv,
  link,
}: {
  data: VansResponse;
  csv: string;
  link: (href: string) => string;
}) {
  const columns: RecordColumn<VanRow>[] = [
    fact("truck", "Truck", (r) => r.truck, { primary: true, filter: "select" }),
    fact("seller", "Salesman", (r) => r.seller, { filter: "select" }),
    fact("status", "Status", (r) => formatStatus(r.status), {
      filter: "select",
    }),
    ...(
      [
        ["loadedCases", "Loaded cases"],
        ["soldCases", "Sold cases"],
        ["returnedCases", "Returned cases"],
        ["stockVarianceCases", "Stock difference"],
        ["voids", "Voids"],
      ] as const
    ).map(([key, label]) => fact<VanRow>(key, label, (r) => r[key])),
    ...(
      [
        ["salesCentavos", "Sales"],
        ["cashExpected", "Expected cash"],
        ["cashRemitted", "Remitted"],
        ["variance", "Cash difference"],
        ["discountsCentavos", "Discounts"],
      ] as const
    ).map(([key, label]) =>
      fact<VanRow>(key, label, (r) => r[key], {
        text: (r) => formatPhp(r[key], { cents: true }),
        render: (r) => formatPhp(r[key], { cents: true }),
      }),
    ),
    dateFact("closed", "Closed", (r) => r.closedAt),
    fact("next", "Next step", (r) =>
      r.closedAt == null
        ? "Review trip"
        : r.variance || r.stockVarianceCases
          ? "Review difference"
          : "Settled",
    ),
  ];
  return (
    <RecordsTable
      id="van-cash"
      noun={{ one: "trip", many: "trips" }}
      rows={data.rows}
      columns={columns}
      rowKey={(r) => r.tripId}
      scope={csv}
      load={(signal) => reportRows<VanRow>(csv, signal)}
      rowHref={(r) => link(`/van-trips?trip=${encodeURIComponent(r.tripId)}`)}
    />
  );
}
