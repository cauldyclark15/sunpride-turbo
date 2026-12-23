"use client";
import { apiFetch } from "../../lib/api";
import { formatDate } from "../../lib/format";
import { RecordTable, fact, dateFilters } from "../list-page/record-table";
import type { DeductionType, Options } from "./model";
type Binding = Options["bindings"][number];
const formats: Record<string, string> = {
  csv: "CSV",
  email: "Structured email",
  edi: "EDI",
  ocr: "Scan",
};
const levels: Record<string, string> = {
  account: "Chain",
  banner: "Banner",
  branch: "Branch",
};

export type SettingsData = {
  types: DeductionType[];
  stores: {
    outlet_id: string;
    outlet_name: string;
    customer_id: string;
    customer_name: string;
  }[];
  externalUsers: {
    id: string;
    name: string;
    email: string;
    access: {
      kind: string;
      key: string;
      current?: boolean;
      from?: number;
      to?: number | null;
    } | null;
  }[];
  profiles: {
    id: string;
    account_key: string;
    format: string;
    columns: Record<string, string>;
    effective_from: string;
    effective_to: string | null;
  }[];
};
const read = (signal: AbortSignal) =>
  apiFetch<SettingsData>("/api/v1/mt/settings", { signal });
const status = (
  from: string | number | undefined,
  to: string | number | null | undefined,
) =>
  from && new Date(from).getTime() > Date.now()
    ? "Scheduled"
    : to && new Date(to).getTime() <= Date.now()
      ? "Inactive"
      : "Active";
const date = (value: string | number | null | undefined) =>
  value ? formatDate(value) : "Not set";

export function MappingTable({
  data,
  error,
  onRetry,
}: {
  data: SettingsData | null;
  error?: string;
  onRetry?: () => void;
}) {
  type Row = SettingsData["profiles"][number];
  return (
    <RecordTable<Row>
      id="mt-mappings"
      noun={{ one: "mapping", many: "mappings" }}
      rows={data?.profiles ?? null}
      rowKey={(r) => r.id}
      error={error}
      onRetry={onRetry}
      load={async (signal) => (await read(signal)).profiles}
      columns={[
        {
          ...fact<Row>("name", "Account", (r) => r.account_key),
          primary: true,
        },
        fact("format", "File format", (r) => formats[r.format] ?? r.format),
        ...(
          [
            ["po_number", "PO number header"],
            ["delivery_date", "Delivery date header"],
            ["sku", "Product header"],
            ["uom", "Unit header"],
            ["quantity", "Quantity header"],
            ["price_centavos", "Price header"],
          ] as const
        ).map(([key, label]) =>
          fact<Row>(key, label, (r) => r.columns[key] ?? "Not set"),
        ),
        fact(
          "from",
          "From",
          (r) => date(r.effective_from),
          (r) => new Date(r.effective_from).getTime(),
        ),
        fact(
          "to",
          "Until",
          (r) => date(r.effective_to),
          (r) => (r.effective_to ? new Date(r.effective_to).getTime() : null),
        ),
        fact("status", "Status", (r) =>
          status(r.effective_from, r.effective_to),
        ),
      ]}
      filters={[
        { key: "account", label: "Account", value: (r) => r.account_key },
        {
          key: "format",
          label: "Format",
          value: (r) => r.format.toUpperCase(),
        },
        {
          key: "status",
          label: "Status",
          value: (r) => status(r.effective_from, r.effective_to),
        },
        ...dateFilters<Row>((r) => r.effective_from),
      ]}
    />
  );
}
export function DeductionTypeTable({
  data,
  error,
  onRetry,
}: {
  data: SettingsData | null;
  error?: string;
  onRetry?: () => void;
}) {
  return (
    <RecordTable<DeductionType>
      id="mt-deduction-types"
      noun={{ one: "deduction type", many: "deduction types" }}
      rows={data?.types ?? null}
      rowKey={(r) => r.id}
      error={error}
      onRetry={onRetry}
      load={async (signal) => (await read(signal)).types}
      columns={[
        {
          ...fact<DeductionType>("name", "Name", (r) => r.label),
          primary: true,
        },
        fact("code", "Code", (r) => r.code),
        fact(
          "days",
          "Follow up within · days",
          (r) => String(r.sla_days),
          (r) => r.sla_days,
        ),
        fact(
          "from",
          "From",
          (r) => date(r.effective_from),
          (r) => new Date(r.effective_from).getTime(),
        ),
        fact(
          "to",
          "Until",
          (r) => date(r.effective_to),
          (r) => (r.effective_to ? new Date(r.effective_to).getTime() : null),
        ),
        fact("status", "Status", (r) =>
          status(r.effective_from, r.effective_to),
        ),
      ]}
      filters={[
        {
          key: "status",
          label: "Status",
          value: (r) => status(r.effective_from, r.effective_to),
        },
        ...dateFilters<DeductionType>((r) => r.effective_from),
      ]}
    />
  );
}
export function BranchMappingTable({ rows }: { rows: Binding[] }) {
  return (
    <RecordTable<Binding>
      id="mt-branches"
      noun={{ one: "branch mapping", many: "branch mappings" }}
      rows={rows}
      rowKey={(r) => r.id}
      scope="current"
      downloadNote="Current branch mappings in your area."
      load={async (signal) =>
        (await apiFetch<Options>("/api/v1/mt/options", { signal })).bindings
      }
      columns={[
        { ...fact<Binding>("name", "Branch", (r) => r.label), primary: true },
        fact("code", "Branch code", (r) => r.branch_key),
        fact("account", "Chain", (r) => r.account_key),
        fact("banner", "Banner", (r) => r.banner_key),
        fact("customer", "Customer code", (r) => r.customer_code),
        fact("status", "Status", () => "Active"),
        fact("source", "Source", (r) => r.source),
      ]}
      filters={[
        { key: "account", label: "Chain", value: (r) => r.account_key },
        { key: "banner", label: "Banner", value: (r) => r.banner_key },
      ]}
    />
  );
}
export function PortalAccessTable({
  data,
  error,
  onRetry,
}: {
  data: SettingsData | null;
  error?: string;
  onRetry?: () => void;
}) {
  type Row = SettingsData["externalUsers"][number];
  const state = (r: Row) =>
    !r.access ? "No access yet" : status(r.access.from, r.access.to);
  return (
    <RecordTable<Row>
      id="mt-portal-access"
      noun={{ one: "customer login", many: "customer logins" }}
      rows={data?.externalUsers ?? null}
      rowKey={(r) => r.id}
      error={error}
      onRetry={onRetry}
      load={async (signal) => (await read(signal)).externalUsers}
      columns={[
        { ...fact<Row>("name", "Name", (r) => r.name), primary: true },
        fact("email", "Email", (r) => r.email),
        fact("kind", "Access level", (r) =>
          !r.access ? "Not set" : (levels[r.access.kind] ?? "Not set"),
        ),
        fact("key", "Account key", (r) => r.access?.key ?? "Not set"),
        fact(
          "from",
          "From",
          (r) => date(r.access?.from),
          (r) => r.access?.from ?? null,
        ),
        fact(
          "to",
          "Until",
          (r) => date(r.access?.to),
          (r) => r.access?.to ?? null,
        ),
        fact("status", "Status", state),
        fact("next", "Next step", (r) =>
          !r.access ? "Give access above" : "Review access",
        ),
      ]}
      filters={[
        { key: "status", label: "Status", value: state },
        {
          key: "level",
          label: "Access level",
          value: (r) =>
            !r.access ? "Not set" : (levels[r.access.kind] ?? "Not set"),
        },
        ...dateFilters<Row>((r) => r.access?.from),
      ]}
    />
  );
}
