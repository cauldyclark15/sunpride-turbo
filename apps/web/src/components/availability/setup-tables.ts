import { setupColumn, type SetupColumn } from "../list-page/setup-table";
import { formatStatus } from "../../lib/format";
import type { RetailRelease, RetailSetup } from "./types";
import { apiFetch } from "../../lib/api";

export const readAvailabilitySetup = (signal?: AbortSignal) =>
  apiFetch<RetailSetup>("/api/v1/availability/releases", { signal });

export async function readPreviewRows(
  preview: Preview,
  outletIds: string[],
  signal: AbortSignal,
) {
  const fresh = await apiFetch<Preview>(
    "/api/v1/availability/releases/preview",
    {
      method: "POST",
      body: { releaseId: preview.releaseId, outletIds },
      signal,
    },
  );
  if (
    fresh.hash !== preview.hash ||
    fresh.releaseId !== preview.releaseId ||
    fresh.kind !== preview.kind
  )
    throw new Error("The preview changed. Review it again before downloading.");
  return fresh.rows;
}

export type Preview = {
  releaseId: string;
  kind: RetailRelease["kind"];
  hash: string;
  rows: Array<{
    outletId: string;
    code: string;
    name: string;
    label: string;
    lines: number;
  }>;
};
export type Launch = {
  label: string;
  sample: boolean;
  targets: number;
  scopeNarrowed: boolean;
  rows: Array<{
    outletId: string;
    name: string;
    firstOrderDate: string | null;
    repeatPurchase: boolean;
    orders: number;
  }>;
  curve: Array<{ date: string; plan: number; actual: number | null }>;
};
export type ProductChoice = RetailSetup["products"][number];
export type StoreChoice = RetailSetup["outlets"][number] & {
  territoryName?: string | null;
};

export const productColumns: SetupColumn<ProductChoice>[] = [
  setupColumn("name", "Product", (r) => r.name, { primary: true }),
  setupColumn("code", "Code", (r) => r.code),
  setupColumn("status", "Status", () => "Active", { filter: true }),
];
export const storeColumns: SetupColumn<StoreChoice>[] = [
  setupColumn("name", "Store", (r) => r.name, { primary: true }),
  setupColumn("code", "Code", (r) => r.code),
  setupColumn(
    "status",
    "Status",
    (r) => formatStatus(r.enrolment_status ?? "active"),
    { filter: true },
  ),
  setupColumn("channel", "Channel", (r) => r.channel, { filter: true }),
  setupColumn("subchannel", "Sub-channel", (r) => r.subchannel, {
    filter: true,
  }),
  setupColumn("classification", "Store class", (r) => r.classification, {
    filter: true,
  }),
  setupColumn("territory", "Territory", (r) => r.territoryName, {
    filter: true,
  }),
];
const kindName = (kind: RetailRelease["kind"]) =>
  ({
    msl: "Must-stock set",
    focus: "Focus SKUs and objectives",
    launch: "New product launch",
    rules: "Cover and freshness rules",
  })[kind];
export const releaseColumns: SetupColumn<RetailRelease>[] = [
  setupColumn("name", "List", (r) => r.label, { primary: true }),
  setupColumn("code", "Code", (r) => r.policy_key),
  setupColumn("status", "Status", (r) => formatStatus(r.status), {
    filter: true,
  }),
  setupColumn("kind", "Policy", (r) => kindName(r.kind), { filter: true }),
  setupColumn("version", "Version", (r) => r.version),
  setupColumn("channel", "Channel", (r) => r.payload.channel, { filter: true }),
  setupColumn("subchannel", "Sub-channel", (r) => r.payload.subchannel, {
    filter: true,
  }),
  setupColumn("class", "Store class", (r) => r.payload.classification, {
    filter: true,
  }),
  setupColumn("products", "Products", (r) =>
    r.kind === "rules"
      ? null
      : (r.payload.lines?.length ?? r.payload.productIds?.length ?? 0),
  ),
  setupColumn("from", "Starts", (r) => r.effective_from, { filter: "date" }),
  setupColumn("to", "Ends", (r) => r.effective_to, { filter: "date" }),
  setupColumn("source", "Approved by", (r) => r.source_ref, { filter: true }),
  setupColumn(
    "data",
    "Data label",
    (r) => (r.sample ? "Test data" : "Live data"),
    { filter: true },
  ),
  setupColumn("next", "Next step", (r) =>
    r.status !== "published"
      ? "Review draft before publishing"
      : r.kind === "launch"
        ? "Review launch progress"
        : "No action needed",
  ),
];
export const previewColumns: SetupColumn<Preview["rows"][number]>[] = [
  setupColumn("name", "Store", (r) => r.name, { primary: true }),
  setupColumn("code", "Code", (r) => r.code),
  setupColumn("label", "List", (r) => r.label, { filter: true }),
  setupColumn("lines", "Products", (r) => r.lines),
  setupColumn("next", "Next step", () => "Review before publishing"),
];
export const launchColumns: SetupColumn<Launch["rows"][number]>[] = [
  setupColumn("name", "Store", (r) => r.name, { primary: true }),
  setupColumn("first", "First order", (r) => r.firstOrderDate, {
    filter: "date",
  }),
  setupColumn(
    "repeat",
    "Repeat purchase",
    (r) => (r.repeatPurchase ? "Yes" : "No"),
    { filter: true },
  ),
  setupColumn("orders", "Orders", (r) => r.orders),
  setupColumn("next", "Next step", (r) =>
    !r.firstOrderDate
      ? "Follow up on first order"
      : !r.repeatPurchase
        ? "Follow up on repeat purchase"
        : "No action needed",
  ),
];
