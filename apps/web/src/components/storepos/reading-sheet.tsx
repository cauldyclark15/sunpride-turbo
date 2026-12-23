"use client";

import { formatDate } from "../../lib/format";
import { DocNumber } from "../ops";
import { RecordTable, fact, dateFilters } from "../list-page/record-table";
import { money as peso } from "../orders/model";
import { money, type PrintModel, type ZSummary } from "./store-day-model";

/**
 * The printed X or Z, on screen. It renders the SAME printer-neutral model the handheld prints, so what the
 * office reads is what the cashier's slip says. A reprint says so at the top.
 */
export function ReadingSheet({
  model,
  onPrint,
}: {
  model: PrintModel;
  onPrint?: () => void;
}) {
  return (
    <section
      aria-label={model.title}
      className="grid max-w-md gap-2 rounded-2xl border border-border bg-surface p-4"
    >
      <header className="grid gap-1 text-center">
        <h3 className="text-base font-semibold tracking-wide">{model.title}</h3>
        {model.reprint && (
          <p className="text-sm font-semibold uppercase text-danger">
            Reprint — copy of the original
          </p>
        )}
        <p className="text-sm">
          <DocNumber value={model.docNumber} />
        </p>
        {model.sample && (
          <p className="text-xs font-semibold uppercase text-warning">
            NOT FILED - SAMPLE
          </p>
        )}
      </header>
      <dl className="grid gap-1 text-sm">
        {model.lines.map((l, i) => (
          <div
            key={`${l.label}-${i}`}
            className={`flex items-baseline justify-between gap-3 border-b border-dashed border-separator py-1 ${l.strong ? "font-semibold" : ""}`}
          >
            <dt className="min-w-0">{l.label}</dt>
            <dd className="shrink-0 text-right tabular-nums">
              {l.value ?? "—"}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-center text-xs text-muted">{model.footer}</p>
      {onPrint && (
        <button
          type="button"
          onClick={onPrint}
          className="min-h-12 rounded-xl bg-[#EF5706] px-4 text-base font-semibold text-white"
        >
          {model.reprint ? "Print copy" : "Print"}
        </button>
      )}
    </section>
  );
}

/** Z history: newest first. Old (pre-typed) Z readings still show, marked as such. */
export function ZHistoryList({
  readings,
  onOpen,
  load = async () => readings,
}: {
  readings: ZSummary[];
  onOpen?: (z: ZSummary) => void;
  load?: (signal: AbortSignal) => Promise<ZSummary[]>;
}) {
  return (
    <RecordTable<ZSummary>
      id="z-readings"
      noun={{ one: "reading", many: "readings" }}
      rows={readings}
      rowKey={(r) => r.id}
      load={load}
      columns={[
        {
          ...fact<ZSummary>(
            "number",
            "Number",
            (r) => r.docNumber ?? `Z no. ${r.zCounter}`,
          ),
          primary: true,
        },
        fact(
          "date",
          "Day",
          (r) => formatDate(r.businessDate),
          (r) => r.businessDate,
        ),
        fact(
          "counter",
          "Z no.",
          (r) => String(r.zCounter),
          (r) => r.zCounter,
        ),
        fact("status", "Status", (r) => (r.legacy ? "Older record" : "Closed")),
        fact(
          "sales",
          "Net sales",
          (r) => peso(money(r.netSalesCentavos)),
          (r) => money(r.netSalesCentavos),
        ),
        fact(
          "total",
          "Grand total (net) after",
          (r) => (r.legacy ? "Not recorded" : peso(money(r.endingNetCentavos))),
          (r) => (r.legacy ? null : money(r.endingNetCentavos)),
        ),
        fact("next", "Next step", (r) =>
          r.legacy ? "Review older record" : "View and print",
        ),
      ]}
      filters={[
        {
          key: "status",
          label: "Status",
          value: (r) => (r.legacy ? "Older record" : "Closed"),
        },
        ...dateFilters<ZSummary>((r) => r.businessDate),
      ]}
      actions={(r) =>
        !r.legacy && onOpen ? (
          <button
            type="button"
            className="min-h-12 rounded-lg border border-border px-3"
            onClick={() => onOpen(r)}
          >
            View and print
          </button>
        ) : null
      }
    />
  );
}
