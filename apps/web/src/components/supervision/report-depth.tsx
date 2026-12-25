"use client";
import { SummaryStrip } from "../visual-summary";
import { TrendChart } from "../cockpit/kit/trend-chart";
import { formatDate } from "../../lib/format";

import Link from "next/link";

import { percentText, pesoText } from "../../lib/daily-sales";
import { cellText, DataTable, type DataColumn } from "../list-page/data-table";
import type { ReportColumn } from "../../lib/report-csv";
import { useReport } from "./report-api";
import type { TeamCockpit, TeamDsr } from "./depth-model";
import type { SupervisionFilters } from "./supervision-model";

export function Sparkline({
  values,
  label,
}: {
  values: number[];
  label: string;
}) {
  const min = Math.min(0, ...values);
  const max = Math.max(1, ...values);
  const points = values
    .map(
      (v, i) =>
        `${values.length > 1 ? (i * 110) / (values.length - 1) : 0},${28 - ((v - min) * 24) / (max - min)}`,
    )
    .join(" ");
  return (
    <svg
      viewBox="0 0 112 32"
      role="img"
      aria-label={label}
      className="h-8 w-28"
    >
      <title>{label}</title>
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
export function MyTeam({ filters }: { filters: SupervisionFilters }) {
  const report = useReport("supervision.team.cockpit", filters);
  const permissions = useReport("lib.capabilities.currentPermissions", {});
  return report ? (
    <MyTeamView
      report={report}
      canPrepare={
        permissions?.capabilities.includes("deliverable.submit") ?? false
      }
    />
  ) : (
    <p role="status">Loading team priorities…</p>
  );
}

type PriorityRow = TeamCockpit["rows"][number] & { id: string };

function priorityColumns(canPrepare: boolean): DataColumn<PriorityRow>[] {
  const count = (
    key: string,
    label: string,
    value: (r: PriorityRow) => number,
  ): DataColumn<PriorityRow> => ({
    key,
    label,
    align: "right",
    sortValue: value,
    render: value,
  });
  const report = (r: PriorityRow) =>
    r.darMissing
      ? canPrepare
        ? "Prepare missing DAR"
        : "View missing DAR"
      : "View report";
  return [
    { key: "name", label: "Person", primary: true, render: (r) => r.name },
    {
      key: "position",
      label: "Position",
      filter: true,
      render: (r) => r.position ?? "Position needs setup",
    },
    {
      key: "channel",
      label: "Channel",
      filter: true,
      render: (r) => r.channel,
    },
    count("planned", "Planned today", (r) => r.today.planned),
    count("visited", "Visited today", (r) => r.today.visited),
    count("productive", "Productive today", (r) => r.today.productive),
    {
      key: "standard",
      label: "Call standard",
      sortValue: (r) => r.today.standard,
      render: (r) =>
        r.today.standard === null
          ? "Call standard needs setup"
          : `${r.today.standard} calls required`,
    },
    count("week", "Visited this week", (r) => r.week.visited),
    count("priorWeek", "Visited prior week", (r) => r.week.priorVisited),
    count("weekPlanned", "Planned this week", (r) => r.week.planned),
    count("weekProductive", "Productive this week", (r) => r.week.productive),
    {
      key: "workWith",
      label: "Work-With done",
      align: "right",
      sortValue: (r) => r.workWith.done,
      text: (r) => String(r.workWith.done),
      render: (r) => (
        <Link href={r.actions.workWith} className="underline">
          {r.workWith.done}
        </Link>
      ),
    },
    {
      key: "workWithRequired",
      label: "Work-With required",
      align: "right",
      sortValue: (r) => r.workWith.required,
      render: (r) => r.workWith.required ?? "Needs setup",
    },
    {
      key: "actions",
      label: "Open actions",
      align: "right",
      sortValue: (r) => r.talkActions,
      text: (r) => String(r.talkActions),
      render: (r) => (
        <Link href={r.actions.talk} className="underline">
          {r.talkActions}
        </Link>
      ),
    },
    {
      key: "overdue",
      label: "Overdue actions",
      align: "right",
      sortValue: (r) => r.overdue,
      text: (r) => String(r.overdue),
      render: (r) => (
        <Link
          href={r.actions.talk}
          className={`underline ${r.overdue ? "text-danger" : ""}`}
        >
          {r.overdue}
        </Link>
      ),
    },
    {
      key: "perDiem",
      label: "Per diem",
      sortValue: (r) => r.perDiemWaiting,
      text: (r) => `${r.perDiemWaiting} waiting`,
      render: (r) => (
        <Link href={r.actions.perDiem} className="underline">
          {r.perDiemWaiting} waiting
        </Link>
      ),
    },
    {
      key: "dar",
      label: "DAR",
      filter: true,
      text: report,
      render: (r) => (
        <Link
          href={r.actions.report}
          className={`underline ${r.darMissing ? "text-danger" : ""}`}
        >
          {report(r)}
        </Link>
      ),
    },
    {
      key: "trend",
      label: "Trend",
      text: (r) => r.trend.join(", "),
      render: (r) => (
        <Sparkline values={r.trend} label={`${r.name}: calls this week`} />
      ),
    },
  ];
}

/** The file carries the report day, one detail per column. */
export function priorityDownload(
  report: TeamCockpit,
  canPrepare: boolean,
): ReportColumn<PriorityRow>[] {
  return [
    ...priorityColumns(canPrepare).map((c) => ({
      label: c.label,
      text: c.text ?? ((r: PriorityRow) => cellText(c.render(r))),
    })),
    { label: "Report date", text: () => report.serviceDate },
  ];
}

export function MyTeamView({
  report,
  canPrepare = false,
}: {
  report: TeamCockpit;
  canPrepare?: boolean;
}) {
  return (
    <section
      className="grid gap-4 rounded-xl border border-border p-5"
      aria-label="My team today and this week"
    >
      <PrintButton />
      <div>
        <h2 className="text-lg font-semibold">My team today and this week</h2>
        <p className="text-sm text-muted">
          {formatDate(report.serviceDate)} · Week of{" "}
          {formatDate(report.week.start)}. Exceptions first.
        </p>
      </div>
      {report.rows.length === 0 ? (
        <p>No active people in this scope. Assign a team in Setup.</p>
      ) : (
        <DataTable
          id="team-priorities"
          noun="person"
          many="people"
          rows={report.rows.map((r) => ({ ...r, id: r.profileId }))}
          columns={priorityColumns(canPrepare)}
          downloadColumns={priorityDownload(report, canPrepare)}
          rowHref={(r) => r.actions.day}
        />
      )}
      <p className="text-xs text-muted">{report.definition}</p>
    </section>
  );
}
export function TeamSales({
  serviceDate,
  onPerson,
}: {
  serviceDate: string;
  onPerson: (id: string) => void;
}) {
  const report = useReport("dsr.report.team", { serviceDate });
  return report ? (
    <TeamSalesView report={report} onPerson={onPerson} />
  ) : (
    <p role="status">Loading whole-team sales…</p>
  );
}

type SalesRow = TeamDsr["rows"][number] & { id: string };

const onePlace = (n: number) => Math.round(n * 10) / 10;

export function salesColumns(report: TeamDsr): DataColumn<SalesRow>[] {
  const money = (
    key: string,
    label: string,
    value: (r: SalesRow) => number | null,
  ): DataColumn<SalesRow> => ({
    key,
    label,
    align: "right",
    sortValue: value,
    render: (r) => {
      const amount = value(r);
      return amount === null ? "Not set" : pesoText(amount);
    },
  });
  const count = (
    key: string,
    label: string,
    value: (r: SalesRow) => number,
  ): DataColumn<SalesRow> => ({
    key,
    label,
    align: "right",
    sortValue: value,
    render: value,
  });
  const percentColumn = (
    key: string,
    label: string,
    value: (r: SalesRow) => number | null,
    empty: string,
    text: (pct: number) => string = percentText,
  ): DataColumn<SalesRow> => ({
    key,
    label,
    align: "right",
    sortValue: value,
    render: (r) => {
      const pct = value(r);
      return pct === null ? empty : text(pct);
    },
  });
  const ofTarget = (sales: number, target: number | null) =>
    target ? onePlace((sales / target) * 100) : null;
  const next = (r: SalesRow) =>
    r.target === null ? "Set target" : "Review calls";
  const columns: DataColumn<SalesRow>[] = [
    { key: "name", label: "Salesman", primary: true, render: (r) => r.name },
    {
      key: "date",
      label: "Date",
      sortValue: () => report.serviceDate,
      render: () => formatDate(report.serviceDate),
    },
    count("calls", "Visits", (r) => r.calls),
    count("productive", "Productive visits", (r) => r.productive),
    count("orders", "Orders", (r) => r.orders),
    money("today", "Sales today", (r) => r.todaySales),
    money("dailyTarget", "Daily target", (r) => r.dailyTarget),
    percentColumn(
      "todayPercent",
      "Percent of daily target",
      (r) => ofTarget(r.todaySales, r.dailyTarget),
      "Not set",
    ),
    money("mtd", "Month to date", (r) => r.mtdSales),
    money("target", "Monthly target", (r) => r.target),
    percentColumn(
      "monthPercent",
      "Percent of monthly target",
      (r) => ofTarget(r.mtdSales, r.target),
      "Not set",
    ),
    money("prior", "Prior MTD", (r) => r.prior),
    percentColumn(
      "change",
      "Change from prior MTD",
      (r) =>
        r.prior > 0 ? onePlace(((r.mtdSales - r.prior) / r.prior) * 100) : null,
      "No earlier sales",
      // Words, not signs: a leading "+" is escaped in spreadsheet files.
      (pct) =>
        pct === 0
          ? "No change"
          : `${pct > 0 ? "Up" : "Down"} ${percentText(Math.abs(pct))}`,
    ),
    money("balance", "Balance to sell", (r) => r.balanceToSell),
    {
      key: "trend",
      label: "MTD trend",
      text: (r) => r.trend.map((t) => pesoText(t.cumulative)).join(", "),
      render: (r) => (
        <Sparkline
          values={r.trend.map((t) => t.cumulative)}
          label={`${r.name}: cumulative sales this month`}
        />
      ),
    },
    {
      key: "next",
      label: "Next action",
      filter: true,
      text: next,
      render: (r) => (
        <Link
          className="underline"
          href={
            r.target === null
              ? "/analytics?view=sales"
              : `/activity-reports?profileId=${r.profileId}&date=${report.serviceDate}`
          }
        >
          {next(r)}
        </Link>
      ),
    },
  ];
  return columns;
}

export function TeamSalesView({
  report,
  onPerson,
}: {
  report: TeamDsr;
  onPerson: (id: string) => void;
}) {
  const trendDates = [
    ...new Set(report.rows.flatMap((r) => r.trend.map((t) => t.date))),
  ].sort();
  const columns = salesColumns(report);
  return (
    <section className="grid gap-4" aria-label="Whole team daily sales">
      <PrintButton />
      <div>
        <h2 className="text-lg font-semibold">Whole team · daily sales</h2>
        <p className="text-sm">
          Today {pesoText(report.totals.todaySales)} · MTD{" "}
          {pesoText(report.totals.mtdSales)} · Target{" "}
          {report.totals.target === null
            ? "Needs setup"
            : pesoText(report.totals.target)}{" "}
          · Prior MTD {pesoText(report.totals.prior)}
        </p>
      </div>
      <SummaryStrip
        label="Team sales at a glance"
        tiles={[
          { label: "Today's sales", value: pesoText(report.totals.todaySales) },
          {
            label: "MTD sales",
            value: pesoText(report.totals.mtdSales),
            detail: `Prior ${pesoText(report.totals.prior)}`,
          },
          { label: "Monthly target", value: pesoText(report.totals.target) },
          { label: "Salesmen", value: String(report.rows.length) },
        ]}
      />
      <div className="rounded-2xl border border-border bg-surface p-4">
        <TrendChart
          label="Whole team MTD sales trend"
          dates={trendDates}
          height={160}
          series={[
            {
              key: "sales",
              label: "MTD sales",
              kind: "line",
              values: trendDates.map((date) =>
                report.rows.reduce(
                  (n, r) =>
                    n + (r.trend.find((t) => t.date === date)?.cumulative ?? 0),
                  0,
                ),
              ),
            },
          ]}
        />
      </div>
      <DataTable
        id="team-sales"
        noun="salesman"
        many="salesmen"
        rows={[...report.rows]
          .sort((a, b) => b.mtdSales - a.mtdSales)
          .map((r) => ({ ...r, id: r.profileId }))}
        columns={columns}
        onRow={(r) => onPerson(r.profileId)}
      />
      <p className="text-xs text-muted">{report.definition}</p>
    </section>
  );
}

function PrintButton() {
  return (
    <div className="flex gap-3 print:hidden">
      <button type="button" onClick={() => window.print()}>
        Print / Save PDF
      </button>
    </div>
  );
}
