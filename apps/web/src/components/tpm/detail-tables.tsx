"use client";
import { apiFetch } from "../../lib/api";
import {
  RecordsTable,
  fact,
  type RecordColumn,
} from "../list-page/records-table";
import { peso, titleWords, type Roi } from "./model";

export type RoiAggregate = {
  dimension: string;
  key: string;
  label: string;
  spendCentavos: number;
  incrementalVolumeBase: number;
  netRoiBps: number | null;
  sample: boolean;
};
export type RoiData = { rows: Roi[]; aggregates?: RoiAggregate[] };
export type MarginSource = {
  id: string;
  campaign_name: string;
  product_name: string;
  account_key: string;
  source: string;
  revision: number;
};
export type MarginSources = {
  rows: MarginSource[];
  distributors: { id: string; name: string; account_key: string }[];
};
const percentage = (n: number | null) =>
  n == null ? "Unknown" : `${(n / 100).toFixed(1)}%`;
export const roiColumns: RecordColumn<Roi>[] = [
  fact("campaign", "Campaign", (r) => r.campaignName, {
    primary: true,
    filter: "select",
  }),
  fact("account", "Account code", (r) => r.accountKey, { filter: "select" }),
  fact("mechanic", "Mechanic", (r) => titleWords(r.mechanic), {
    filter: "select",
  }),
  ...(
    [
      ["baselineVolumeBase", "Baseline pieces"],
      ["promotedVolumeBase", "Promoted pieces"],
      ["incrementalVolumeBase", "Incremental pieces"],
    ] as const
  ).map(([key, label]) => fact<Roi>(key, label, (r) => r[key])),
  fact("spend", "Spend", (r) => r.spendCentavos, {
    text: (r) => peso(r.spendCentavos),
    render: (r) => peso(r.spendCentavos),
  }),
  ...(
    [
      ["grossRoiBps", "Gross ROI"],
      ["netRoiBps", "Net ROI"],
    ] as const
  ).map(([key, label]) =>
    fact<Roi>(key, label, (r) => r[key], {
      text: (r) => percentage(r[key]),
      render: (r) => percentage(r[key]),
    }),
  ),
  fact("source", "Data", (r) => (r.sample ? "Sample" : "Operational"), {
    filter: "select",
  }),
  fact("status", "Status", () => "Directional"),
  fact("next", "Next step", () => "Review baseline and SAP margin source"),
];
export const roiAggregateColumns: RecordColumn<RoiAggregate>[] = [
  fact("label", "Group", (r) => r.label, { primary: true }),
  fact("code", "Code", (r) => r.key),
  fact("dimension", "Group by", (r) => titleWords(r.dimension), {
    filter: "select",
  }),
  fact("incremental", "Incremental pieces", (r) => r.incrementalVolumeBase),
  fact("spend", "Spend", (r) => r.spendCentavos, {
    text: (r) => peso(r.spendCentavos),
    render: (r) => peso(r.spendCentavos),
  }),
  fact("roi", "Net ROI", (r) => r.netRoiBps, {
    text: (r) => percentage(r.netRoiBps),
    render: (r) => percentage(r.netRoiBps),
  }),
  fact("source", "Data", (r) => (r.sample ? "Sample" : "Operational"), {
    filter: "select",
  }),
];
export const marginColumns: RecordColumn<MarginSource>[] = [
  fact("campaign", "Campaign", (r) => r.campaign_name, {
    primary: true,
    filter: "select",
  }),
  fact("account", "Account code", (r) => r.account_key, { filter: "select" }),
  fact("product", "Product", (r) => r.product_name, { filter: "select" }),
  fact("source", "Margin source", (r) => titleWords(r.source), {
    filter: "select",
  }),
  fact("revision", "Revision", (r) => r.revision),
];
export function RoiResultsTable({
  data,
  error,
  onRetry,
}: {
  data?: RoiData;
  error?: string;
  onRetry: () => void;
}) {
  return (
    <RecordsTable
      id="promotion-roi"
      noun={{ one: "result", many: "results" }}
      rows={data?.rows ?? null}
      columns={roiColumns}
      rowKey={(r) => r.id}
      error={error}
      onRetry={onRetry}
      load={async (signal) =>
        (await apiFetch<RoiData>("/api/v1/tpm/roi", { signal })).rows
      }
    />
  );
}
export function RoiAggregateTable({
  data,
  error,
  onRetry,
}: {
  data?: RoiData;
  error?: string;
  onRetry: () => void;
}) {
  return (
    <RecordsTable
      id="promotion-roi-groups"
      noun={{ one: "group", many: "groups" }}
      rows={data ? (data.aggregates ?? []) : null}
      columns={roiAggregateColumns}
      rowKey={(r) => `${r.dimension}:${r.key}`}
      error={error}
      onRetry={onRetry}
      load={async (signal) =>
        (await apiFetch<RoiData>("/api/v1/tpm/roi", { signal })).aggregates ??
        []
      }
    />
  );
}
export function MarginSourcesTable({
  data,
  error,
  onRetry,
}: {
  data?: MarginSources;
  error?: string;
  onRetry: () => void;
}) {
  return (
    <RecordsTable
      id="promotion-margin-sources"
      noun={{ one: "source", many: "sources" }}
      rows={data?.rows ?? null}
      columns={marginColumns}
      rowKey={(r) => r.id}
      error={error}
      onRetry={onRetry}
      load={async (signal) =>
        (await apiFetch<MarginSources>("/api/v1/tpm/roi/policies", { signal }))
          .rows
      }
    />
  );
}
