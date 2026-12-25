"use client";

import Link from "next/link";

import { Button } from "@heroui/react";
import type { Id } from "../supervision/report-dto";
import { Card, FormField, WorkspaceIcon } from "@sunpride/ui";
import { useReport } from "../supervision/report-api";
import { useState } from "react";
import {
  callStatusText,
  dailyTargetNote,
  dateLabel,
  manilaToday,
  percentText,
  pesoText,
  remarksText,
  type DsrReport,
} from "../../lib/daily-sales";
import { isBetaFeatureOn } from "../../config/beta";
import { PanelErrorBoundary } from "../panel-error-boundary";
import {
  DataTable,
  withReportFacts,
  type DataColumn,
} from "../list-page/data-table";
import { ReportFilters } from "../list-page/report-filters";
import "./daily-sales-print.css";
import { TeamSales } from "../supervision/report-depth";
import { CountSummary, ReportDetails, SummaryStrip } from "../visual-summary";
import { TrendChart } from "../cockpit/kit/trend-chart";

export function DailySalesWorkspace() {
  const [serviceDate, setServiceDate] = useState(() => manilaToday());
  const [chosen, setChosen] = useState<Id<"profiles"> | null>(null);
  const [teamMode, setTeamMode] = useState(false);
  const options = useReport("dsr.report.salesmen", { serviceDate });
  const people = options?.people ?? [];
  const profileId =
    options?.self || (chosen === null && people.length === 1)
      ? (people[0]?.profileId ?? null)
      : chosen && people.some((p) => p.profileId === chosen)
        ? chosen
        : null;
  return (
    <div className="visual-report grid gap-4 text-foreground">
      <ReportFilters
        active={[
          ...(serviceDate !== manilaToday()
            ? [
                {
                  key: "date",
                  label: `Date: ${dateLabel(serviceDate)}`,
                  clear: () => setServiceDate(manilaToday()),
                },
              ]
            : []),
          ...(chosen && profileId && !teamMode
            ? [
                {
                  key: "salesman",
                  label: `Salesman: ${people.find((p) => p.profileId === profileId)?.name}`,
                  clear: () => setChosen(null),
                },
              ]
            : []),
        ]}
        onClear={() => {
          setServiceDate(manilaToday());
          setChosen(null);
        }}
      >
        <div className="w-[180px] max-w-full">
          <FormField label="Date">
            <input
              type="date"
              aria-label="Date"
              className="h-10 w-full"
              value={serviceDate}
              max={manilaToday()}
              onChange={(event) => {
                if (event.target.value) setServiceDate(event.target.value);
              }}
            />
          </FormField>
        </div>
        {options && !options.self && people.length > 0 && (
          <div className="w-[280px] max-w-full">
            <FormField label="Salesman">
              <select
                aria-label="Salesman"
                className="h-10 w-full"
                value={profileId ?? ""}
                onChange={(event) =>
                  setChosen(
                    event.target.value
                      ? (event.target.value as Id<"profiles">)
                      : null,
                  )
                }
              >
                <option value="">Choose a salesman…</option>
                {people.map((person) => (
                  <option key={person.profileId} value={person.profileId}>
                    {person.name}
                    {person.position ? ` · ${person.position}` : ""}
                  </option>
                ))}
              </select>
            </FormField>
          </div>
        )}
      </ReportFilters>
      {options && !options.self && (
        <div className="flex gap-3" aria-label="Report mode">
          <button
            type="button"
            aria-pressed={!teamMode}
            onClick={() => setTeamMode(false)}
          >
            Single salesman
          </button>
          <button
            type="button"
            aria-pressed={teamMode}
            onClick={() => setTeamMode(true)}
          >
            Whole team
          </button>
        </div>
      )}
      {options?.truncated && (
        <p role="status" className="text-sm text-muted">
          Showing the first salesmen in your area only.
        </p>
      )}
      {options === undefined ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : teamMode && !options.self ? (
        <PanelErrorBoundary label="Whole team daily sales">
          <TeamSales
            serviceDate={serviceDate}
            onPerson={(id) => {
              setChosen(id);
              setTeamMode(false);
            }}
          />
        </PanelErrorBoundary>
      ) : profileId ? (
        <PanelErrorBoundary
          key={`${profileId}:${serviceDate}`}
          label="Daily sales report"
        >
          <DailySalesSheet profileId={profileId} serviceDate={serviceDate} />
        </PanelErrorBoundary>
      ) : (
        <Card
          label="Daily sales report"
          icon={<WorkspaceIcon name="reports" />}
        >
          <p className="text-sm text-muted">
            {people.length === 0
              ? "No salesmen in your area. Supervisors and the salesmen themselves can open this report."
              : "Choose a salesman to see their daily sales report."}
          </p>
        </Card>
      )}
    </div>
  );
}

function DailySalesSheet({
  profileId,
  serviceDate,
}: {
  profileId: Id<"profiles">;
  serviceDate: string;
}) {
  const report = useReport("dsr.report.day", { profileId, serviceDate });
  if (report === undefined)
    return <p className="text-sm text-muted">Loading…</p>;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-3">
        <Button
          variant="outline"
          className="h-10"
          onPress={() => window.print()}
        >
          Print / Save PDF
        </Button>
      </div>
      <DailySalesView report={report} />
    </div>
  );
}

function Figure({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <div className="grid gap-0.5 rounded-xl border border-border p-3">
      <span className="text-[11px] font-medium uppercase tracking-wide text-muted">
        {label}
      </span>
      <span className="text-base font-semibold tabular-nums">{value}</span>
      {note && <span className="text-[12px] text-muted">{note}</span>}
    </div>
  );
}

const reportFileName = (report: DsrReport, part: string) =>
  `daily-sales-${part}-${report.salesman.name.replace(/[^\p{L}\p{N}]+/gu, "-")}-${report.serviceDate}`;

/** Report facts the salesman's file carries, one per column. */
function reportFacts(
  report: DsrReport,
): [string, string | number | null | undefined][] {
  const { totals, targets, calls } = report;
  return [
    ["Position", report.salesman.position],
    ["Area covered", report.areaCovered.join(", ")],
    ["All SI numbers", report.invoiceNumbers.join(", ")],
    ["Day sale (all customers)", pesoText(totals.todaySales)],
    ["Day target", pesoText(targets.daily)],
    ["Day % of target", percentText(totals.todayPct)],
    ["Month sale (all customers)", pesoText(totals.mtdSales)],
    ["Month target", pesoText(targets.monthly)],
    ["Month % of target", percentText(totals.mtdPct)],
    ["Month balance to sell", pesoText(totals.balanceToSell)],
    ["Prior month to date", pesoText(report.priorMtd ?? null)],
    ["Planned calls", calls.planned],
    ["Calls", calls.calls],
    ["Productive calls", calls.productiveCalls],
    ["Productive %", percentText(calls.productivePct)],
  ];
}

const sheetFacts = (report: DsrReport): [string, string][] => [
  ["Date", dateLabel(report.serviceDate)],
  ["Salesman", report.salesman.name],
];

const CATEGORY_COLUMNS: DataColumn<
  DsrReport["categories"][number] & { id: string }
>[] = [
  {
    key: "category",
    label: "Category",
    primary: true,
    render: (row) => row.category,
  },
  {
    key: "today",
    label: "Today",
    sortValue: (row) => row.todaySales,
    render: (row) => pesoText(row.todaySales),
  },
  {
    key: "todayQuantity",
    label: "Today qty",
    sortValue: (row) => row.todayQuantity,
    render: (row) => row.todayQuantity,
  },
  {
    key: "mtd",
    label: "MTD",
    sortValue: (row) => row.mtdSales,
    render: (row) => pesoText(row.mtdSales),
  },
  {
    key: "mtdQuantity",
    label: "MTD qty",
    sortValue: (row) => row.mtdQuantity,
    render: (row) => row.mtdQuantity,
  },
];

const PROGRAM_COLUMNS: DataColumn<
  DsrReport["programs"][number] & { id: string }
>[] = [
  {
    key: "program",
    label: "Program",
    primary: true,
    render: (row) => row.programRef,
  },
  {
    key: "done",
    label: "Done",
    sortValue: (row) => row.executed,
    render: (row) => row.executed,
  },
  {
    key: "notDone",
    label: "Not done",
    sortValue: (row) => row.notExecuted,
    render: (row) => row.notExecuted,
  },
  {
    key: "notApplicable",
    label: "Not applicable",
    sortValue: (row) => row.notApplicable,
    render: (row) => row.notApplicable,
  },
];

function CustomerSales({ report }: { report: DsrReport }) {
  const { totals } = report;
  const columns: DataColumn<DsrReport["customers"][number] & { id: string }>[] =
    [
      {
        key: "name",
        label: "Customer",
        primary: true,
        render: (row) => row.name,
      },
      {
        key: "outletCode",
        label: "Outlet code",
        render: (row) => row.outletCode ?? "Not set",
      },
      {
        key: "customerCode",
        label: "Customer code",
        render: (row) => row.customerCode ?? "Not set",
      },
      {
        key: "date",
        label: "Date",
        render: () => dateLabel(report.serviceDate),
      },
      {
        key: "salesman",
        label: "Salesman",
        render: () => report.salesman.name,
      },
      {
        key: "plan",
        label: "Route plan",
        filter: true,
        render: (row) =>
          row.inRoutePlan ? "In route plan" : "Not in route plan",
      },
      {
        key: "call",
        label: "Call",
        filter: true,
        render: (row) => callStatusText(row.callStatus),
      },
      {
        key: "today",
        label: "Today's sale",
        sortValue: (row) => row.todaySales,
        render: (row) => pesoText(row.todaySales),
      },
      {
        key: "mtd",
        label: "MTD sale",
        sortValue: (row) => row.mtdSales,
        render: (row) => pesoText(row.mtdSales),
      },
      {
        key: "invoices",
        label: "SI number",
        render: (row) => row.invoiceNumbers.join(", ") || "—",
      },
      {
        key: "remarks",
        label: "Remarks",
        render: (row) => remarksText(row) || "—",
      },
    ];
  return (
    <DataTable
      id="dsr-customers"
      noun="customer"
      rows={report.customers.map((row) => ({ ...row, id: row.key }))}
      totals={
        <p className="text-sm font-medium">
          Total (all customers): today {pesoText(totals.todaySales)} · MTD{" "}
          {pesoText(totals.mtdSales)}
        </p>
      }
      columns={columns}
      // The file keeps the report's targets and calls.
      downloadColumns={withReportFacts(columns, reportFacts(report))}
      fileName={reportFileName(report, "customers")}
    />
  );
}

/** The Annex B sheet itself; also the print view. */
export function DailySalesView({ report }: { report: DsrReport }) {
  const { totals, targets, calls } = report;
  const showNewProducts = isBetaFeatureOn("dsr-new-products");
  return (
    <section
      className="daily-sales-print-view grid gap-4"
      aria-label="Daily sales report"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">
          Daily Sales Report · {report.salesman.name}
        </h2>
        <p className="text-[13px] text-muted">
          {dateLabel(report.serviceDate)}
        </p>
      </div>
      <ReportDetails label="Salesman and invoices">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {(
            [
              ["SI number", report.invoiceNumbers.join(", ") || "—"],
              [
                "Salesman",
                [report.salesman.name, report.salesman.position]
                  .filter(Boolean)
                  .join(" · "),
              ],
              ["Area covered", report.areaCovered.join(", ") || "—"],
              ["Date", report.serviceDate],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex gap-2">
              <dt className="min-w-32 text-muted">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </ReportDetails>
      <SummaryStrip
        label="Daily sales at a glance"
        tiles={[
          {
            label: "Today's sale",
            value: pesoText(totals.todaySales),
            detail: `${percentText(totals.todayPct)} · target ${pesoText(targets.daily)}`,
          },
          {
            label: "MTD performance",
            value: pesoText(totals.mtdSales),
            detail: `${percentText(totals.mtdPct)} · prior ${pesoText(report.priorMtd ?? null)}`,
          },
          {
            label: "MTD balance to sell",
            value: pesoText(totals.balanceToSell),
          },
          {
            label: "Productive calls",
            value: `${calls.productiveCalls} of ${calls.calls}`,
            detail: `${calls.planned} planned`,
          },
        ]}
      />
      <CountSummary
        label="Daily calls against plan"
        data={[
          { label: "Planned", value: calls.planned },
          { label: "Calls", value: calls.calls },
          { label: "Productive", value: calls.productiveCalls },
        ]}
      />
      <ReportDetails label="Targets and call standards">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Figure
            label="Today's sale"
            value={pesoText(totals.todaySales)}
            note={`Target ${pesoText(targets.daily)} · ${percentText(totals.todayPct)} · ${dailyTargetNote(report)}`}
          />
          <Figure
            label="MTD performance"
            value={pesoText(totals.mtdSales)}
            note={`Target ${pesoText(targets.monthly)} · ${percentText(totals.mtdPct)}`}
          />
          <Figure
            label="MTD balance to sell"
            value={pesoText(totals.balanceToSell)}
            note={
              targets.monthly === null ? "No monthly target set" : undefined
            }
          />
          <Figure
            label="Productive calls"
            value={`${calls.productiveCalls} of ${calls.calls}`}
            note={`${percentText(calls.productivePct)} · ${calls.planned} planned${
              calls.dailyCallsTarget !== null
                ? ` · standard ${calls.dailyCallsTarget} calls, ${percentText(calls.productiveCallTargetPct)} productive`
                : ""
            }`}
          />
        </div>
      </ReportDetails>
      {report.trend && (
        <div className="grid gap-2 rounded-2xl border border-border bg-surface p-4">
          <TrendChart
            dates={report.trend.map((t) => t.date)}
            series={[
              {
                key: "mtd",
                label: "MTD sales",
                kind: "line",
                values: report.trend.map((t) => t.cumulative),
              },
            ]}
            label="Month-to-date sales trend"
            height={140}
          />
          <span className="text-sm text-muted">
            Prior MTD {pesoText(report.priorMtd ?? null)} ·{" "}
            <Link href="/analytics?view=sales" className="underline">
              Review sales and targets
            </Link>
          </span>
        </div>
      )}
      <div className="grid gap-2">
        <h3 className="text-sm font-semibold">Actual coverage</h3>
        {report.customers.length === 0 ? (
          <p className="text-sm text-muted">
            No route-plan stores, visits or sales on this day.
          </p>
        ) : (
          <>
            <div className="min-w-0 rounded-xl border border-border print:hidden">
              <CustomerSales report={report} />
            </div>
            <div className="hidden overflow-x-auto rounded-xl border border-border print:block">
              <table className="min-w-full text-[13px] tabular-nums">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="px-2 py-1 font-normal">Customer</th>
                    <th className="px-2 py-1 font-normal">Call</th>
                    <th className="px-2 py-1 text-right font-normal">
                      Today&apos;s sale
                    </th>
                    <th className="px-2 py-1 text-right font-normal">
                      MTD sale
                    </th>
                    <th className="px-2 py-1 font-normal">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator">
                  {report.customers.map((row) => (
                    <tr key={row.key}>
                      <td className="px-2 py-1">
                        <span className="font-medium">{row.name}</span>
                        <span className="block text-[12px] text-muted">
                          {[row.outletCode, row.customerCode]
                            .filter(Boolean)
                            .join(" · ")}
                          {row.inRoutePlan ? "" : " · not in route plan"}
                        </span>
                      </td>
                      <td className="px-2 py-1">
                        {callStatusText(row.callStatus)}
                      </td>
                      <td className="px-2 py-1 text-right">
                        {pesoText(row.todaySales)}
                      </td>
                      <td className="px-2 py-1 text-right">
                        {pesoText(row.mtdSales)}
                      </td>
                      <td className="px-2 py-1">
                        <p>SI · {row.invoiceNumbers.join(", ") || "—"}</p>
                        <p>{remarksText(row)}</p>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-border font-medium">
                    <td className="px-2 py-1" colSpan={2}>
                      Total (all customers)
                    </td>
                    <td className="px-2 py-1 text-right">
                      {pesoText(totals.todaySales)}
                    </td>
                    <td className="px-2 py-1 text-right">
                      {pesoText(totals.mtdSales)}
                    </td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </div>

      <div
        className={`grid gap-4 ${showNewProducts ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}
      >
        <div className="grid content-start gap-2">
          <h3 className="text-sm font-semibold">Categories</h3>
          <CountSummary
            label="Category sales today"
            data={report.categories.map((row) => ({
              label: row.category,
              value: row.todaySales,
              displayValue: pesoText(row.todaySales),
            }))}
          />
          <div className="min-w-0 print:hidden">
            <DataTable
              id="dsr-categories"
              noun="category"
              many="categories"
              rows={report.categories.map((row) => ({
                ...row,
                id: row.category,
              }))}
              columns={CATEGORY_COLUMNS}
              downloadColumns={withReportFacts(
                CATEGORY_COLUMNS,
                sheetFacts(report),
              )}
              fileName={reportFileName(report, "categories")}
            />
          </div>
          <table className="hidden min-w-full text-[13px] tabular-nums print:table">
            <thead className="text-left text-muted">
              <tr>
                <th className="px-2 py-1 font-normal">Category</th>
                <th className="px-2 py-1 text-right font-normal">Today</th>
                <th className="px-2 py-1 text-right font-normal">MTD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-separator">
              {report.categories.map((row) => (
                <tr key={row.category}>
                  <td className="px-2 py-1">{row.category}</td>
                  <td className="px-2 py-1 text-right">
                    {pesoText(row.todaySales)}
                    <span className="block text-[12px] text-muted">
                      {row.todayQuantity} qty
                    </span>
                  </td>
                  <td className="px-2 py-1 text-right">
                    {pesoText(row.mtdSales)}
                    <span className="block text-[12px] text-muted">
                      {row.mtdQuantity} qty
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* Beta: an empty placeholder until Sunpride's list arrives (config/beta.ts). */}
        {showNewProducts ? (
          <div className="grid content-start gap-2">
            <h3 className="text-sm font-semibold">New products</h3>
            <p className="text-sm text-muted">
              Waiting for Sunpride&apos;s list of new products and the original
              report template.
            </p>
          </div>
        ) : null}
        <div className="grid content-start gap-2">
          <h3 className="text-sm font-semibold">Programs</h3>
          <CountSummary
            label="Program checks"
            data={[
              {
                label: "Done",
                value: report.programs.reduce((n, row) => n + row.executed, 0),
              },
              {
                label: "Not done",
                value: report.programs.reduce(
                  (n, row) => n + row.notExecuted,
                  0,
                ),
              },
            ]}
          />
          {report.programs.length === 0 ? (
            <p className="text-sm text-muted">No programs checked today.</p>
          ) : (
            <>
              <div className="min-w-0 print:hidden">
                <DataTable
                  id="dsr-programs"
                  noun="program"
                  rows={report.programs.map((row) => ({
                    ...row,
                    id: row.programRef,
                  }))}
                  columns={PROGRAM_COLUMNS}
                  downloadColumns={withReportFacts(
                    PROGRAM_COLUMNS,
                    sheetFacts(report),
                  )}
                  fileName={reportFileName(report, "programs")}
                />
              </div>
              <table className="hidden min-w-full text-[13px] tabular-nums print:table">
                <thead className="text-left text-muted">
                  <tr>
                    <th className="px-2 py-1 font-normal">Program</th>
                    <th className="px-2 py-1 text-right font-normal">Done</th>
                    <th className="px-2 py-1 text-right font-normal">
                      Not done
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator">
                  {report.programs.map((row) => (
                    <tr key={row.programRef}>
                      <td className="px-2 py-1">{row.programRef}</td>
                      <td className="px-2 py-1 text-right">{row.executed}</td>
                      <td className="px-2 py-1 text-right">
                        {row.notExecuted}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>

      <div className="daily-sales-signatures grid gap-6 pt-6 text-sm sm:grid-cols-2">
        {[
          "Salesman signature / date",
          "Channel Development Manager / COM signature / date",
        ].map((label) => (
          <div key={label} className="border-t border-border pt-1 text-muted">
            {label}
          </div>
        ))}
      </div>
    </section>
  );
}
