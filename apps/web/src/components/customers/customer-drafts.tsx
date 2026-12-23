"use client";

import { useState } from "react";
import { CompactQueueRow } from "@sunpride/ui";
import {
  NumberOverview,
  categoryCounts,
  rowActionClass,
} from "../page-visuals";
import { CUSTOMER_NAME_FIELDS, FIELDS } from "@sunpride/customer-master";
import { useApi } from "../../lib/api";
import { SetupTable, setupColumn } from "../list-page/setup-table";
import { readOffsetRows } from "../list-page/setup-reader";
import { Drawer } from "../cockpit/kit/drawer";
import { formatDate, formatDateTime } from "../../lib/format";
import { useCustomerReference } from "./customer-editor";
import type { EnrollmentField } from "@sunpride/customer-master";

export type SharedCustomerDraft = {
  id: string;
  rowKey?: string;
  customerCode?: string;
  addedByName: string;
  updatedAt: number;
  status: "draft";
  canApprove: false;
  profile: {
    form?: Record<string, string>;
    details?: Record<string, string>;
    customFields?: Record<string, string>;
    sameAsCustomer?: boolean;
    shipToParty?: string;
    shipToAddress?: string;
    shipToMobileNo?: string;
    shipToEmail?: string;
    photoPresent?: boolean;
    fix?: { latitude?: number; longitude?: number };
  };
};

/** Read-only on purpose: a shared draft is not a customer awaiting approval. */
export function CustomerDraftRows({
  rows,
  fields = [],
  expanded = false,
}: {
  rows: SharedCustomerDraft[];
  fields?: EnrollmentField[];
  expanded?: boolean;
}) {
  if (!rows.length) return <p>No shared drafts yet</p>;
  return (
    <div className="grid gap-3">
      {rows.map((r) => {
        const p = r.profile;
        const values = { ...p.form, ...p.details };
        const name =
          values.registeredName ||
          [values.firstName, values.middleName, values.lastName]
            .filter(Boolean)
            .join(" ") ||
          values.customerName ||
          "Unnamed customer";
        const specs = [
          ...CUSTOMER_NAME_FIELDS,
          ...FIELDS.filter((f) => f.key !== "coordinates" && !f.shipTo),
        ];
        return (
          <details
            open={expanded}
            key={r.rowKey ?? r.id}
            className="group rounded-xl border border-border"
            data-testid="customer-office-draft"
          >
            <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
              <CompactQueueRow
                name={name}
                meta={r.addedByName}
                amount={formatDate(
                  new Date(r.updatedAt + 8 * 3_600_000)
                    .toISOString()
                    .slice(0, 10),
                )}
                age="Draft"
                action={
                  <span className={rowActionClass}>
                    <span className="group-open:hidden">Open</span>
                    <span className="hidden group-open:inline">Close</span>
                  </span>
                }
              />
            </summary>
            <div className="border-t border-separator p-4 text-foreground">
              <p className="text-[13px] text-muted">
                Last shared {formatDateTime(r.updatedAt)}
              </p>
              <p className="my-3 text-[13px] text-muted">
                Finish on the phone, then Submit for approval.{" "}
                {r.customerCode
                  ? `Previously saved as ${r.customerCode}.`
                  : "No customer code has been assigned."}
                {r.customerCode ? (
                  <a
                    className="underline"
                    href={`/customers?tab=drafts&edit=${encodeURIComponent(r.id)}`}
                  >
                    Open saved customer
                  </a>
                ) : null}
              </p>
              <dl className="grid gap-2 text-[13px] sm:grid-cols-2">
                {specs
                  .filter((f) => values[f.key])
                  .map((f) => (
                    <div key={f.key}>
                      <dt className="text-muted">{f.label}</dt>
                      <dd className="break-words whitespace-pre-wrap">
                        {values[f.key]}
                      </dd>
                    </div>
                  ))}
                {fields
                  .filter((f) => p.customFields?.[f.key])
                  .map((f) => (
                    <div key={f.key}>
                      <dt className="text-muted">{f.label}</dt>
                      <dd className="break-words whitespace-pre-wrap">
                        {p.customFields![f.key]}
                      </dd>
                    </div>
                  ))}
                <div>
                  <dt className="text-muted">Storefront photo</dt>
                  <dd>
                    {p.photoPresent
                      ? "Kept on phone until submission"
                      : "Not taken yet"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Location</dt>
                  <dd>
                    {p.fix
                      ? `${p.fix.latitude ?? "—"}, ${p.fix.longitude ?? "—"}`
                      : "Not set yet"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Ship-to</dt>
                  <dd>
                    {p.sameAsCustomer !== false
                      ? "Same as customer"
                      : [
                          p.shipToParty,
                          p.shipToAddress,
                          p.form?.contactPerson,
                          p.shipToMobileNo,
                          p.shipToEmail,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "Not filled yet"}
                  </dd>
                </div>
              </dl>
            </div>
          </details>
        );
      })}
    </div>
  );
}

export function CustomerDraftList() {
  const [selected, setSelected] = useState<SharedCustomerDraft | null>(null);
  const { enrollmentFields } = useCustomerReference();
  const load = (signal?: AbortSignal) =>
    readOffsetRows<SharedCustomerDraft>(
      "/api/v1/customers/drafts",
      {},
      50,
      (r) => r.rowKey ?? r.id,
      signal,
    );
  const result = useApi<{ rows: SharedCustomerDraft[] }>(
    ["masters", "customer-drafts", "all"],
    async ({ signal }) => ({ rows: await load(signal) }),
  );
  const counts = useApi<{ total: number }>(
    ["masters", "customer-drafts", "count"],
    "/api/v1/customers/drafts?countOnly=true",
  );
  const rows = result.error ? [] : (result.data?.rows ?? []);
  return (
    <section
      className="grid gap-4 text-foreground"
      aria-label="Customer drafts"
    >
      <NumberOverview
        label="Draft summary"
        tiles={[
          {
            label: "Shared drafts",
            value: counts.error
              ? "—"
              : (counts.data?.total?.toLocaleString("en-PH") ?? "—"),
          },
          {
            label: "On this page",
            value: result.data && !result.error ? String(rows.length) : "—",
          },
          {
            label: "People · this page",
            value:
              result.data && !result.error
                ? String(new Set(rows.map((r) => r.addedByName)).size)
                : "—",
          },
          { label: "For approval", value: "0", detail: "Drafts only" },
        ]}
        chart={{
          label: "Shared by · this page",
          data: categoryCounts(rows, (r) => r.addedByName),
        }}
      />
      <details className="text-[13px] text-muted">
        <summary className="cursor-pointer">About drafts</summary>Drafts appear
        when phones send them. Not yet for approval.
      </details>
      <SetupTable<SharedCustomerDraft>
        id="customer-drafts"
        noun={{ one: "draft", many: "drafts" }}
        rows={result.data?.rows ?? null}
        rowKey={(r) => r.rowKey ?? r.id}
        load={load}
        error={result.error?.userMessage}
        onRetry={() => void result.refetch()}
        onRow={setSelected}
        columns={[
          setupColumn(
            "name",
            "Customer Name",
            (r) =>
              r.profile.form?.registeredName ||
              [
                r.profile.form?.firstName,
                r.profile.form?.middleName,
                r.profile.form?.lastName,
              ]
                .filter(Boolean)
                .join(" ") ||
              r.profile.form?.customerName ||
              "Unnamed customer",
            { primary: true },
          ),
          setupColumn(
            "code",
            "Customer Code",
            (r) => r.customerCode ?? "Not assigned",
          ),
          setupColumn("person", "Added by", (r) => r.addedByName, {
            filter: true,
          }),
          setupColumn(
            "address",
            "Address",
            (r) => r.profile.details?.address ?? r.profile.form?.address,
          ),
          setupColumn(
            "municipality",
            "Municipality",
            (r) =>
              r.profile.details?.municipalityName ??
              r.profile.form?.municipalityName,
            { filter: true },
          ),
          setupColumn(
            "channel",
            "Channel",
            (r) =>
              r.profile.details?.distributionChannelCode ??
              r.profile.form?.distributionChannelCode,
            { filter: true },
          ),
          setupColumn(
            "phone",
            "Phone",
            (r) => r.profile.form?.mobileNo ?? r.profile.details?.mobileNo,
          ),
          setupColumn("updated", "Last shared", (r) => r.updatedAt, {
            filter: "date",
          }),
          setupColumn("status", "Status", () => "Draft", { filter: true }),
          setupColumn("photo", "Photo", (r) =>
            r.profile.photoPresent ? "Kept on phone" : "Not taken",
          ),
          setupColumn(
            "next",
            "Next step",
            () => "Finish on the phone, then Submit for approval",
          ),
        ]}
      />
      <Drawer
        open={!!selected}
        title="Customer draft"
        onClose={() => setSelected(null)}
      >
        {selected && (
          <CustomerDraftRows
            rows={[selected]}
            fields={enrollmentFields}
            expanded
          />
        )}
      </Drawer>
    </section>
  );
}
