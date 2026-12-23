"use client";
import { formatDate } from "../../lib/format";

import type { ReactNode } from "react";
import { apiFetch, useApi } from "@/lib/api";
import { RecordTable, fact } from "../list-page/record-table";
import {
  useTableLocation,
  setTableLocation,
} from "../list-page/table-location";
import { money } from "../orders/model";
import { Peso } from "../ops/peso";

export type TaxTotals = {
  documents: number;
  gross: string;
  vatable: string;
  vat: string;
  vat_exempt: string;
  zero_rated: string;
  promo_discount: string;
  privilege_discount: string;
  vat_removed: string;
  total_due: string;
};
export type TaxDay = TaxTotals & { date: string };
export type TaxPrivilegeRow = {
  type: string;
  label: string;
  documents: number;
  discount: string;
  vat_removed: string;
  gross: string;
};
export type TaxSummaryData = {
  days: TaxDay[];
  totals: TaxTotals;
  privilege: TaxPrivilegeRow[];
};

const c = (v: string | null | undefined) => Number(v ?? 0);

function Line({
  label,
  centavos,
  strong,
  minus,
  hint,
}: {
  label: string;
  centavos: number;
  strong?: boolean;
  minus?: boolean;
  hint?: string;
}) {
  return (
    <div
      className={`flex items-baseline justify-between gap-3 py-1 ${strong ? "border-t border-field-border font-bold" : ""}`}
    >
      <span>
        {label}
        {hint ? <span className="block text-xs text-muted">{hint}</span> : null}
      </span>
      <span>
        {minus ? "−" : ""}
        <Peso centavos={centavos} />
      </span>
    </div>
  );
}

/**
 * Tax summary for a period. Senior/PWD/solo-parent/athlete/uniformed discounts and the VAT removed on those
 * sales are separate lines per type, never folded into "discounts". Voided invoices are already left out.
 */
export function TaxPeriodSummary({
  data,
  load = async () => data.days,
  periodFilters,
  scope = "",
}: {
  data: TaxSummaryData;
  load?: (signal: AbortSignal) => Promise<TaxDay[]>;
  periodFilters?: ReactNode;
  scope?: string;
}) {
  const t = data.totals;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section aria-label="Sales" className="rounded-2xl bg-white p-4">
        <h2 className="mb-2 text-lg font-bold">Sales and discounts</h2>
        <Line label="Gross sales" centavos={c(t.gross)} />
        {c(t.promo_discount) > 0 ? (
          <Line label="Promo discounts" centavos={c(t.promo_discount)} minus />
        ) : null}
        {data.privilege.map((p) => (
          <Line
            key={p.type}
            label={`${p.label} discount`}
            hint={`${p.documents} ${p.documents === 1 ? "invoice" : "invoices"}`}
            centavos={c(p.discount)}
            minus
          />
        ))}
        {c(t.vat_removed) > 0 ? (
          <Line
            label="VAT removed on discounted sales"
            centavos={c(t.vat_removed)}
            minus
          />
        ) : null}
        <Line label="Amount collected" centavos={c(t.total_due)} strong />
        <p className="mt-1 text-xs text-muted">
          {t.documents} {t.documents === 1 ? "invoice" : "invoices"}, voided
          ones left out.
        </p>
      </section>
      <section aria-label="Tax" className="rounded-2xl bg-white p-4">
        <h2 className="mb-2 text-lg font-bold">Tax</h2>
        <Line label="VATable sales" centavos={c(t.vatable)} />
        <Line label="VAT" centavos={c(t.vat)} />
        <Line label="VAT-exempt sales" centavos={c(t.vat_exempt)} />
        <Line label="Zero-rated sales" centavos={c(t.zero_rated)} />
        <p className="mt-1 text-xs text-muted">
          These are shown before the senior/PWD discount, as BIR requires.
        </p>
      </section>
      <section
        aria-label="By day"
        className="rounded-2xl bg-white p-4 lg:col-span-2"
      >
        <h2 className="mb-2 text-lg font-bold">By day</h2>
        <RecordTable<TaxDay>
          id="tax-days"
          scope={scope}
          noun={{ one: "day", many: "days" }}
          rows={data.days}
          rowKey={(r) => r.date}
          load={load}
          downloadNote="All records includes every permitted day in the chosen period."
          filterPanel={
            periodFilters ? { node: periodFilters, active: 0 } : undefined
          }
          columns={[
            {
              ...fact<TaxDay>(
                "date",
                "Day",
                (r) => formatDate(r.date),
                (r) => r.date,
              ),
              primary: true,
            },
            fact(
              "documents",
              "Invoices",
              (r) => String(r.documents),
              (r) => r.documents,
            ),
            ...(
              [
                ["gross", "Gross sales"],
                ["vatable", "VATable sales"],
                ["vat", "VAT"],
                ["vat_exempt", "VAT-exempt sales"],
                ["zero_rated", "Zero-rated sales"],
                ["promo_discount", "Promo discounts"],
                ["privilege_discount", "Senior/PWD discount"],
                ["vat_removed", "VAT removed"],
                ["total_due", "Collected"],
              ] as const
            ).map(([key, label]) =>
              fact<TaxDay>(
                key,
                label,
                (r) => money(c(r[key])),
                (r) => c(r[key]),
              ),
            ),
          ]}
        />
      </section>
    </div>
  );
}

/** Office screen: pick dates, see the summary. Exported, not mounted. */
export function TaxPeriodSummaryScreen({ unitId }: { unitId?: string }) {
  const location = useTableLocation();
  const from = location.get("tax_from") ?? "",
    to = location.get("tax_to") ?? "";
  const setFrom = (value: string) =>
    setTableLocation({ tax_from: value || null, "tax-days_page": null });
  const setTo = (value: string) =>
    setTableLocation({ tax_to: value || null, "tax-days_page": null });
  const params = new URLSearchParams();
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (unitId) params.set("unitId", unitId);
  const q = params.toString();
  const result = useApi<TaxSummaryData>(
    ["fiscal", "tax-summary", { from, to, unitId }],
    `/api/v1/fiscal/tax-summary${q ? `?${q}` : ""}`,
  );
  const periodFilters = (
    <div className="flex flex-wrap gap-3">
      <label className="grid gap-1">
        <span className="text-xs font-medium uppercase text-muted">From</span>
        <input
          type="date"
          value={from}
          onChange={(e) => setFrom(e.target.value)}
          className="min-h-12 rounded-[10px] border border-field-border bg-field-background px-3"
        />
      </label>
      <label className="grid gap-1">
        <span className="text-xs font-medium uppercase text-muted">To</span>
        <input
          type="date"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="min-h-12 rounded-[10px] border border-field-border bg-field-background px-3"
        />
      </label>
    </div>
  );
  return (
    <div className="grid min-w-0 gap-4 p-4">
      {result.error ? (
        <p role="alert">
          Tax summary could not load. {result.error.userMessage}
        </p>
      ) : !result.data ? (
        <p>Loading tax summary…</p>
      ) : (
        <TaxPeriodSummary
          data={result.data}
          scope={q}
          periodFilters={periodFilters}
          load={async (signal) =>
            (
              await apiFetch<TaxSummaryData>(
                `/api/v1/fiscal/tax-summary${q ? `?${q}` : ""}`,
                { signal },
              )
            ).days
          }
        />
      )}
    </div>
  );
}
