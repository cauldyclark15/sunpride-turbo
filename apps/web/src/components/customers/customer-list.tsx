"use client";

/**
 * SP-0170 Customers list (customer = store): search by Customer Code / Customer Name /
 * Registered Name, the client's assignment filters, status and completeness, paged with the
 * shared ListPage pager.
 */
import { useState } from "react";
import Link from "next/link";
import {
  NumberOverview,
  categoryCounts,
  rowActionClass,
} from "../page-visuals";
import {
  type EnrollmentField,
  visitFrequencySummary,
} from "@sunpride/customer-master";
import { CustomerFrequencyEditor } from "./visit-frequency";
import {
  DataKindBadge,
  DataKindCheckbox,
  DataKindSelect,
  dataKindLabel,
  useDataKindActions,
} from "../record-data-label";
import { collectCustomers, customerListQuery } from "./export";
import { apiFetch, useApi } from "../../lib/api";
import {
  ListPage,
  type ListColumn,
  type ListFilter,
} from "../list-page/list-page";
import { inputClass } from "./customer-form";
import { fieldMissingLabels } from "./field-incomplete";
import { formatDate, formatDateTime } from "../../lib/format";
import { formatPhp } from "../cockpit/format";
import {
  withCustomerActivity,
  type CustomerActivity,
} from "./customer-activity";
import {
  collectTablePages,
  filterTableRows,
  type TableFilter,
} from "../list-page/table-model";

import {
  statusLabel,
  awaitsApproval,
  optionLabel,
  type CustomerRow,
  type CustomerStatus,
  type ReferenceIndex,
  type RefOption,
} from "./model";

export const CUSTOMER_FILTER_LABELS: Record<string, string> = {
  dataKind: "Data label",
  salesOrgCode: "Sales Organization",
  salesOfficeCode: "Sales Office",
  distributionChannelCode: "Distribution Channel",
  customerGroup1Code: "Customer Grp 1",
  customerGroup2Code: "Customer Grp 2",
  customerGroupCode: "Customer Group",
  completeness: "Completeness",
  addedBy: "Added by",
  addedOn: "Added on",
};
export const customerNextStep = (r: CustomerRow) =>
  awaitsApproval(r)
    ? "Review approval"
    : r.completeness === "draft"
      ? "Complete details"
      : r.customerState === "not_approved"
        ? "Review reason"
        : r.status === "inactive"
          ? "Review activity"
          : "View customer";

export const CUSTOMER_STATUS_FILTERS: ListFilter[] = [
  { id: "prospect", label: "Prospect" },
  { id: "active", label: "Active" },
  { id: "inactive", label: "Inactive" },
];

export type CustomerFilters = {
  /** Shared client-side responsibility filters; not authorization keys. */
  branch?: string;
  responsible?: string;
  dataKind?: string;
  section?: "approved" | "prospects" | "drafts" | "not_approved";
  salesOrgCode?: string;
  salesOfficeCode?: string;
  distributionChannelCode?: string;
  customerGroup1Code?: string;
  customerGroup2Code?: string;
  customerGroupCode?: string;
  completeness?: string;
  /** SP-0175: the person who added the store, and the Manila day (YYYY-MM-DD). */
  addedBy?: string;
  addedOn?: string;
};

export type Adder = { id: string; name: string };

/** A filter whose parent changed is dropped (same chain as the form). */
export const FILTER_DEPENDENTS: Record<string, (keyof CustomerFilters)[]> = {
  salesOrgCode: [
    "salesOfficeCode",
    "distributionChannelCode",
    "customerGroup1Code",
    "customerGroup2Code",
  ],
  distributionChannelCode: ["customerGroup1Code", "customerGroup2Code"],
  customerGroup1Code: ["customerGroup2Code"],
};

export function nameOf(
  index: ReferenceIndex,
  list: string,
  code: string | null,
) {
  if (!code) return "";
  const row = (index.all(list) as RefOption[]).find((r) => r.code === code);
  return row ? optionLabel(row) : code;
}

export function customerColumns(
  index: ReferenceIndex,
): ListColumn<CustomerRow>[] {
  const coded = (name: string | null, code: string | null) =>
    code ? (name ? `${name} (${code})` : code) : "";
  return [
    {
      key: "dataKind",
      label: "Data label",
      render: (r) => <DataKindBadge kind={r.dataKind} />,
      text: (r) => dataKindLabel(r.dataKind),
    },
    {
      key: "code",
      label: "Customer Code",
      render: (r) => <span className="tabular-nums">{r.code}</span>,
      text: (r) => r.code,
    },
    // SP-0178: stores read by Registered Name (the store); the owner's Customer Name comes second.
    // A draft from the phone has no Registered Name yet, so it shows the Customer Name.
    {
      key: "registered",
      label: "Registered Name",
      primary: true,
      render: (r) =>
        r.registeredName || r.customerName || "Unnamed customer (draft)",
      text: (r) => r.registeredName || r.customerName,
    },
    {
      key: "name",
      label: "Customer Name",
      render: (r) => r.customerName,
      text: (r) => r.customerName,
    },
    {
      key: "channel",
      label: "Distribution Channel",
      render: (r) =>
        coded(r.distributionChannelName, r.distributionChannelCode),
      text: (r) => coded(r.distributionChannelName, r.distributionChannelCode),
    },
    {
      key: "group1",
      label: "Customer Grp 1",
      render: (r) => coded(r.customerGroup1Name, r.customerGroup1Code),
      text: (r) => coded(r.customerGroup1Name, r.customerGroup1Code),
    },
    {
      key: "group2",
      label: "Customer Grp 2",
      render: (r) => coded(r.customerGroup2Name, r.customerGroup2Code),
      text: (r) => coded(r.customerGroup2Name, r.customerGroup2Code),
    },
    {
      key: "group",
      label: "Customer Group",
      render: (r) => coded(r.customerGroupName, r.customerGroupCode),
      text: (r) => coded(r.customerGroupName, r.customerGroupCode),
    },
    {
      key: "office",
      label: "Sales Office",
      render: (r) => nameOf(index, "sales_office", r.salesOfficeCode),
      text: (r) => nameOf(index, "sales_office", r.salesOfficeCode),
    },
    {
      key: "branch",
      label: "Branch",
      render: (r) => r.branchName || "Not assigned",
      text: (r) => r.branchName || "Not assigned",
    },
    {
      key: "responsible",
      label: "Salesperson",
      render: (r) => r.responsibleNames || "Not assigned",
      text: (r) => r.responsibleNames || "Not assigned",
    },
    {
      key: "visitFrequency",
      label: "Required visits",
      render: (r) =>
        visitFrequencySummary(
          r.visitFrequencyDays,
          r.visitFrequencyPerMonth,
          r.visitFrequencyPeriod,
          r.visitFrequencyCount,
        ),
      text: (r) =>
        visitFrequencySummary(
          r.visitFrequencyDays,
          r.visitFrequencyPerMonth,
          r.visitFrequencyPeriod,
          r.visitFrequencyCount,
        ),
    },
    {
      key: "added",
      label: "Added by",
      render: (r) => r.addedByName || "Not recorded",
      text: (r) => r.addedByName || "Not recorded",
    },
    {
      key: "lastVisit",
      label: "Last visit",
      render: (r) =>
        r.lastVisitAt == null ? "Not recorded" : formatDateTime(r.lastVisitAt),
      text: (r) =>
        r.lastVisitAt == null ? "Not recorded" : formatDateTime(r.lastVisitAt),
      sortValue: (r) => r.lastVisitAt,
    },
    {
      key: "lastOrder",
      label: "Last order",
      render: (r) =>
        r.lastOrderAt == null ? "Not recorded" : formatDateTime(r.lastOrderAt),
      text: (r) =>
        r.lastOrderAt == null ? "Not recorded" : formatDateTime(r.lastOrderAt),
      sortValue: (r) => r.lastOrderAt,
    },
    {
      key: "balance",
      label: "Open balance",
      render: (r) =>
        r.balanceCentavos == null
          ? "Not recorded"
          : formatPhp(r.balanceCentavos, { cents: true }),
      text: (r) =>
        r.balanceCentavos == null
          ? "Not recorded"
          : formatPhp(r.balanceCentavos, { cents: true }),
      sortValue: (r) => r.balanceCentavos,
      align: "right",
    },
    {
      key: "addedDate",
      label: "Added on",
      render: (r) => formatDate(r.addedAt),
      text: (r) => formatDate(r.addedAt),
      sortValue: (r) => r.addedAt,
    },
    {
      key: "address",
      label: "Customer Address",
      render: (r) => r.customerAddress || "Not set",
      text: (r) => r.customerAddress || "Not set",
    },
    {
      key: "territory",
      label: "Territory",
      render: (r) => r.territoryName || "Not assigned",
      text: (r) => r.territoryName || "Not assigned",
    },
    {
      key: "barangay",
      label: "Barangay",
      render: (r) => r.barangayName || "Not set",
      text: (r) => r.barangayName || "Not set",
    },
    {
      key: "completeness",
      label: "Completeness",
      render: (r) =>
        r.completeness === "complete" ? "Complete" : "Incomplete",
      text: (r) => (r.completeness === "complete" ? "Complete" : "Incomplete"),
    },
    {
      key: "next",
      label: "Next step",
      render: customerNextStep,
      text: customerNextStep,
    },
    {
      key: "municipality",
      label: "Municipality",
      render: (r) => r.municipalityName ?? "",
      text: (r) => r.municipalityName ?? "",
    },
    {
      key: "status",
      label: "Status",
      render: (r) => statusLabel(r),
      text: (r) => statusLabel(r),
    },
    {
      key: "missing",
      label: "Missing details",
      render: (r) =>
        fieldMissingLabels(r.fieldMissing ?? []).join(", ") || "None recorded",
      text: (r) =>
        fieldMissingLabels(r.fieldMissing ?? []).join(", ") || "None recorded",
    },
  ];
}

/** Assignment filters as dropdowns, each "Description (Code)" and narrowed by its parent. */
export function CustomerFilterBar({
  index,
  filters,
  onFilter,
  adders = [],
}: {
  index: ReferenceIndex;
  filters: CustomerFilters;
  onFilter: (key: keyof CustomerFilters, value: string | null) => void;
  /** People who added stores in scope, for the "Added by" filter. */
  adders?: Adder[];
}) {
  const org = filters.salesOrgCode ?? null;
  const ch = filters.distributionChannelCode ?? null;
  const g1 = filters.customerGroup1Code ?? null;
  const opts = (
    list: string,
    parent: Record<string, string | null> = {},
  ): { code: string; label: string }[] => {
    const seen = new Set<string>();
    return (index.options(list, parent) as RefOption[])
      .filter((r) => !seen.has(r.code) && Boolean(seen.add(r.code)))
      .map((r) => ({ code: r.code, label: optionLabel(r) }));
  };
  const selects: {
    key: keyof CustomerFilters;
    label: string;
    options: { code: string; label: string }[];
  }[] = [
    {
      key: "salesOrgCode",
      label: "Sales Organization",
      options: opts("sales_organization"),
    },
    {
      key: "salesOfficeCode",
      label: "Sales Office",
      options: opts("sales_office", { salesOrgCode: org }),
    },
    {
      key: "distributionChannelCode",
      label: "Distribution Channel",
      options: opts("distribution_channel", { salesOrgCode: org }),
    },
    {
      key: "customerGroup1Code",
      label: "Customer Grp 1",
      options: ch
        ? opts("customer_group_1", { salesOrgCode: org, channelCode: ch })
        : [],
    },
    {
      key: "customerGroup2Code",
      label: "Customer Grp 2",
      options: g1
        ? opts("customer_group_2", {
            salesOrgCode: org,
            channelCode: ch,
            group1Code: g1,
          })
        : [],
    },
    {
      key: "customerGroupCode",
      label: "Customer Group",
      options: opts("customer_group"),
    },
  ];
  return (
    <div
      className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4"
      aria-label="Customer filters"
      role="group"
    >
      <DataKindSelect
        value={filters.dataKind ?? ""}
        onChange={(value) => onFilter("dataKind", value || null)}
      />
      {selects.map((s) => (
        <label key={s.key} className="grid gap-1 text-[12px] text-muted">
          {s.label}
          <select
            className={`${inputClass} border-border text-foreground`}
            value={filters[s.key] ?? ""}
            disabled={s.options.length === 0}
            onChange={(e) => onFilter(s.key, e.target.value || null)}
          >
            <option value="">All</option>
            {s.options.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      <label className="grid gap-1 text-[12px] text-muted">
        Completeness
        <select
          className={`${inputClass} border-border text-foreground`}
          value={filters.completeness ?? ""}
          onChange={(e) => onFilter("completeness", e.target.value || null)}
        >
          <option value="">All</option>
          <option value="complete">Complete</option>
          <option value="draft">Incomplete</option>
        </select>
      </label>
      <label className="grid gap-1 text-[12px] text-muted">
        Added by
        <select
          className={`${inputClass} border-border text-foreground`}
          value={filters.addedBy ?? ""}
          onChange={(e) => onFilter("addedBy", e.target.value || null)}
        >
          <option value="">Anyone</option>
          {filters.addedBy && !adders.some((a) => a.id === filters.addedBy) ? (
            <option value={filters.addedBy}>Selected person</option>
          ) : null}
          {adders.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-[12px] text-muted">
        Added on
        <input
          type="date"
          className={`${inputClass} border-border text-foreground`}
          value={filters.addedOn ?? ""}
          onChange={(e) => onFilter("addedOn", e.target.value || null)}
        />
      </label>
    </div>
  );
}

type ListResponse = {
  rows: CustomerRow[];
  adders?: Adder[];
  nextCursor: string | null;
  total?: number;
  statusCounts?: StatusCounts | null;
};

export type StatusCounts = {
  all: number;
  prospect: number;
  active: number;
  inactive: number;
};

/** WEB-040: each status chip carries its count for the current search and filters. */
export function statusFilters(counts?: StatusCounts | null): ListFilter[] {
  return CUSTOMER_STATUS_FILTERS.map((f) => ({
    ...f,
    count: counts ? (counts[f.id as keyof StatusCounts] ?? null) : null,
  }));
}

/** Reads the list for the URL state; `offset` paging so the shared pager can jump pages. */
export function useCustomerList(
  q: string,
  status: CustomerStatus | null,
  filters: CustomerFilters,
  page: number,
  awaitingApproval = false,
) {
  const query = {
    ...customerListQuery(q, status, filters, awaitingApproval),
    limit: 200,
    offset: 0,
  };
  return useApi<ListResponse>(["customers", "list", query], async (ctx) => {
    const first = await apiFetch<ListResponse>("/api/v1/customers", {
      query,
      signal: ctx.signal,
    });
    // The old file-size safeguard must not become a new directory-size limit.
    const rows = await collectTablePages(
      async (cursor) => {
        const result =
          cursor === null
            ? first
            : await apiFetch<ListResponse>("/api/v1/customers", {
                query: { ...query, offset: undefined, cursor },
                signal: ctx.signal,
              });
        return { rows: result.rows, next: result.nextCursor };
      },
      (row) => row.id,
      ctx.signal,
    );
    if (first.total !== undefined && first.total !== rows.length)
      throw new Error("The customer list changed. Try again.");
    return { ...first, rows, total: rows.length, nextCursor: null };
  });
}

export function CustomerListView({
  index,
  rows,
  total,
  page,
  q,
  status,
  filters,
  loading = false,
  canAdd,
  onSearch,
  onStatus,
  onPage,
  onAdd,
  onFilter,
  onClearFilters,
  onClearAll,
  onEdit,
  customerHref,
  adders: providedAdders = [],
  canManageFrequency = false,
  canExport = false,
  loadActivity,
  canMarkData = false,
  awaitingApproval = false,
  enrollmentFields = [],
  statusCounts,
  approvalTotal,
  error,
  onRetry,
}: {
  canManageFrequency?: boolean;
  canExport?: boolean;
  loadActivity?: (signal: AbortSignal) => Promise<CustomerActivity[]>;
  canMarkData?: boolean;
  awaitingApproval?: boolean;
  enrollmentFields?: EnrollmentField[];
  adders?: Adder[];
  index: ReferenceIndex;
  rows: CustomerRow[] | null;
  total: number | null;
  page: number;
  q: string;
  status: CustomerStatus | null;
  filters: CustomerFilters;
  statusCounts?: StatusCounts | null;
  approvalTotal?: number;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  canAdd: boolean;
  onSearch: (q: string) => void;
  onPage: (page: number) => void;
  onAdd: (name: string) => void;
  onStatus: (status: CustomerStatus | null) => void;
  onFilter: (key: keyof CustomerFilters, value: string | null) => void;
  onClearFilters?: () => void;
  onClearAll?: () => void;
  /** Omit when the person may not edit customers. */
  onEdit?: (row: CustomerRow) => void;
  customerHref: (row: CustomerRow) => string;
}) {
  const adders = [
    ...new Map([
      ...providedAdders.map((person) => [person.id, person] as const),
      ...(rows ?? []).flatMap((row) =>
        row.addedById && row.addedByName
          ? [
              [
                row.addedById,
                { id: row.addedById, name: row.addedByName },
              ] as const,
            ]
          : [],
      ),
    ]).values(),
  ].sort((a, b) => a.name.localeCompare(b.name));
  const tableFilters: TableFilter<CustomerRow>[] = (
    [
      ["branch", "Branch", (r: CustomerRow) => r.branchName || "Not assigned"],
      [
        "responsible",
        "Salesperson",
        (r: CustomerRow) => r.responsibleNames || "Not assigned",
      ],
    ] as const
  ).map(([key, label, value]) => ({
    key,
    label,
    value: filters[key] ?? "",
    options: [...new Set((rows ?? []).map(value))]
      .sort()
      .map((v) => ({ value: v, label: v })),
    onChange: (v) => onFilter(key, v || null),
    match: (r, v) => value(r) === v,
  }));
  const localFilteredRows = rows ? filterTableRows(rows, tableFilters) : null;
  const visibleTotal = localFilteredRows?.length ?? total;
  const hasLocalFilters = tableFilters.some((f) => !!f.value);
  const pageKey = (rows ?? []).map((r) => r.id).join("|");
  const dataActions = useDataKindActions("outlets");
  const [frequencySelection, setFrequencySelection] = useState<{
    page: string;
    ids: string[];
  }>({ page: "", ids: [] });
  const frequencyCustomers =
    frequencySelection.page === pageKey ? frequencySelection.ids : [];
  const columns: ListColumn<CustomerRow>[] = [
    ...customerColumns(index),
    ...enrollmentFields.map((f) => {
      const text = (r: CustomerRow) =>
        f.kind === "photo"
          ? r.customFields?.[f.key]
            ? "Photo attached"
            : ""
          : f.kind === "boolean"
            ? r.customFields?.[f.key] === "true"
              ? "Yes"
              : r.customFields?.[f.key] === "false"
                ? "No"
                : ""
            : (r.customFields?.[f.key] ?? "");
      return { key: f.key, label: f.label, render: text, text };
    }),
  ];
  return (
    <div
      className={
        canMarkData
          ? "grid gap-4 max-sm:[&_[data-testid=compact-row-action]]:col-span-2 max-sm:[&_[data-testid=compact-row-action]]:col-start-2 max-sm:[&_[data-testid=compact-row-action]]:pb-3 max-sm:[&_[data-testid=compact-row-action]]:pt-0"
          : "grid gap-4"
      }
    >
      <details className="rounded-xl border border-border">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
          Customer totals
        </summary>
        <NumberOverview
          label="Customer summary"
          tiles={[
            {
              label: awaitingApproval ? "Prospects" : "Customers",
              value: visibleTotal?.toLocaleString("en-PH") ?? "—",
              detail: "Current filters",
            },
            {
              label: "Active",
              value: hasLocalFilters
                ? (localFilteredRows ?? [])
                    .filter(
                      (r) =>
                        r.customerState === "active" ||
                        (!r.customerState && r.status === "active"),
                    )
                    .length.toLocaleString("en-PH")
                : (statusCounts?.active.toLocaleString("en-PH") ?? "—"),
            },
            {
              label: "Awaiting approval",
              value: approvalTotal?.toLocaleString("en-PH") ?? "—",
              detail: "All prospects",
            },
            {
              label: "Inactive",
              value: hasLocalFilters
                ? (localFilteredRows ?? [])
                    .filter(
                      (r) =>
                        r.customerState === "inactive" ||
                        (!r.customerState && r.status === "inactive"),
                    )
                    .length.toLocaleString("en-PH")
                : (statusCounts?.inactive.toLocaleString("en-PH") ?? "—"),
            },
          ]}
          chart={{
            label: `Channels · matching customers (${visibleTotal ?? "—"})`,
            data: categoryCounts(
              localFilteredRows ?? [],
              (r) => r.distributionChannelName || "Not set",
            ),
          }}
        />
      </details>
      {canManageFrequency && frequencyCustomers.length ? (
        <CustomerFrequencyEditor
          key={frequencyCustomers.join("|")}
          customerIds={frequencyCustomers}
          canManage
          onCancel={() => setFrequencySelection({ page: pageKey, ids: [] })}
        />
      ) : null}
      {dataActions.message ? (
        <p role="status" className="text-sm">
          {dataActions.message}
        </p>
      ) : null}
      <ListPage
        noun={{ one: "customer", many: "customers" }}
        filterPanel={{
          // WEB-177: at phone width the seven dropdowns fold behind "Filters".
          node: (
            <CustomerFilterBar
              index={index}
              filters={filters}
              onFilter={onFilter}
              adders={adders}
            />
          ),
          active: Object.entries(filters).filter(
            ([key, value]) => key !== "section" && value,
          ).length,
        }}
        onClearFilters={onClearFilters}
        onClearAll={onClearAll}
        rows={rows}
        empty={
          awaitingApproval
            ? {
                title: "No customers waiting for approval",
                detail: "New requests appear here when they are sent.",
                action: (
                  <Link href="/customers" className={rowActionClass}>
                    View customers
                  </Link>
                ),
              }
            : undefined
        }
        total={total}
        page={page}
        onPage={onPage}
        q={q}
        onSearch={onSearch}
        searchPlaceholder="Name or code"
        onAdd={canAdd ? onAdd : undefined}
        addLabel="Add"
        columns={columns}
        rowKey={(r) => r.id}
        rowHref={customerHref}
        paginate
        tableFilters={tableFilters}
        selectionScope={JSON.stringify([q, status, filters, !!loadActivity])}
        filters={awaitingApproval ? undefined : statusFilters(statusCounts)}
        filter={status}
        onFilter={(value) => onStatus(value as CustomerStatus | null)}
        activeFilters={Object.entries(filters)
          .filter(
            ([key, value]) =>
              !["section", "branch", "responsible"].includes(key) && value,
          )
          .map(([key, value]) => ({
            key,
            label: `${CUSTOMER_FILTER_LABELS[key] ?? key}: ${key === "addedBy" ? (adders.find((a) => a.id === value)?.name ?? "Selected person") : key === "addedOn" ? formatDate(value) : String(value)}`,
            clear: () => onFilter(key as keyof CustomerFilters, null),
          }))}
        download={
          canExport
            ? {
                scope: JSON.stringify([
                  q,
                  status,
                  filters,
                  awaitingApproval,
                  !!loadActivity,
                ]),
                filtered:
                  !!q ||
                  !!status ||
                  Object.entries(filters).some(
                    ([key, value]) => key !== "section" && !!value,
                  ),
                note: "Includes every page in this customer tab that you are allowed to see.",
                load: async (scope, signal) => {
                  let loaded = await collectCustomers(
                    customerListQuery(
                      scope === "all" ? "" : q,
                      scope === "all" ? null : status,
                      scope === "all" ? { section: filters.section } : filters,
                      awaitingApproval,
                    ),
                    signal,
                  );
                  if (loadActivity)
                    loaded = withCustomerActivity(
                      loaded,
                      await loadActivity(signal),
                    );
                  return scope === "filtered"
                    ? filterTableRows(loaded, tableFilters)
                    : loaded;
                },
              }
            : undefined
        }
        // Main tabs select the lifecycle; no second All/Prospect/Active/Inactive strip.
        exportName="customers"
        bulkActions={[
          ...(canMarkData && !dataActions.pending
            ? [
                {
                  label: "Mark as live",
                  run: (chosen: CustomerRow[]) =>
                    dataActions.mark(
                      chosen.map((r) => r.id),
                      "live",
                    ),
                },
                {
                  label: "Mark as test",
                  run: (chosen: CustomerRow[]) =>
                    dataActions.mark(
                      chosen.map((r) => r.id),
                      "test",
                    ),
                },
              ]
            : []),
          ...(canManageFrequency
            ? [
                {
                  label: "Set visit frequency",
                  run: (chosen: CustomerRow[]) =>
                    setFrequencySelection({
                      page: pageKey,
                      ids: chosen.map((r) => r.id),
                    }),
                },
              ]
            : []),
        ]}
        rowEnd={
          onEdit || canMarkData
            ? (r) => (
                <div className="flex flex-wrap items-center gap-2">
                  {canMarkData ? (
                    <DataKindCheckbox
                      kind={r.dataKind}
                      name={r.customerName || r.code}
                      disabled={dataActions.pending}
                      onChange={(kind) => void dataActions.mark([r.id], kind)}
                    />
                  ) : null}
                  {onEdit ? (
                    <button
                      type="button"
                      className="inline-flex h-9 items-center rounded-lg border border-border px-3 text-[13px] font-medium text-foreground hover:bg-default-soft"
                      aria-label={`${awaitsApproval(r) ? (awaitingApproval ? "Review" : "Complete") : "Edit"} ${r.customerName || r.code}`}
                      onClick={() => onEdit(r)}
                    >
                      {awaitsApproval(r)
                        ? awaitingApproval
                          ? "Review"
                          : "Complete"
                        : "Edit"}
                    </button>
                  ) : null}
                </div>
              )
            : undefined
        }
        loading={loading}
        error={error}
        onRetry={onRetry}
      />
    </div>
  );
}
