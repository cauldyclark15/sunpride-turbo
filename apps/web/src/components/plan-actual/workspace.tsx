"use client";

import { useState } from "react";
import Link from "next/link";
import { apiFetch, useApi, useLive } from "../../lib/api";
import { currentManilaDate } from "../../lib/coverage-calendar";
import { formatDate, formatPeriod, formatTime } from "../../lib/format";
import { CountSummary, ReportDetails, SummaryStrip } from "../visual-summary";
import { TrendChart } from "../cockpit/kit/trend-chart";
import { DataTable, type DataColumn } from "../list-page/data-table";
import { TableDownloadButton } from "../list-page/table-download";
import { ReportFilters } from "../list-page/report-filters";
import {
  actualLabel,
  changeText,
  codeLabel,
  pointChange,
  reasonLabel,
  visitActivitiesLabel,
  planActualColumns,
  planActualRows,
  percent,
  type Day,
  type Option,
  type PlanActual,
  type Totals,
} from "./model";

/** Target, actual and percent stay side by side. */
const stopColumns: DataColumn<{ id: string; totals: Totals }>[] = [
  {
    key: "planned",
    label: "Planned stops",
    sortValue: (r) => r.totals.planned,
    render: (r) => r.totals.planned,
  },
  {
    key: "visited",
    label: "Completed stops",
    sortValue: (r) => r.totals.visited,
    render: (r) => r.totals.visited,
  },
  {
    key: "followed",
    label: "% followed",
    sortValue: (r) => r.totals.followedPct,
    render: (r) => percent(r.totals.followedPct),
  },
];
const workColumns: DataColumn<{ id: string; totals: Totals }>[] = [
  {
    key: "activities",
    label: "Activities done",
    sortValue: (r) => r.totals.doneActivities,
    render: (r) => r.totals.doneActivities,
  },
  {
    key: "plannedActivities",
    label: "Activities planned",
    sortValue: (r) => r.totals.plannedActivities,
    render: (r) => r.totals.plannedActivities,
  },
  {
    key: "missed",
    label: "Missed",
    sortValue: (r) => r.totals.missed,
    render: (r) => r.totals.missed,
  },
  {
    key: "unplanned",
    label: "Unplanned",
    sortValue: (r) => r.totals.unplanned,
    render: (r) => r.totals.unplanned,
  },
];
const totalColumns = [...stopColumns, ...workColumns];
type SalesmanRow = PlanActual["salesmen"][number] & { id: string };
const salesmanColumns: DataColumn<SalesmanRow>[] = [
  {
    key: "person",
    label: "Salesman",
    primary: true,
    render: (p) => p.person,
  },
  ...(stopColumns as DataColumn<SalesmanRow>[]),
  {
    key: "followedBefore",
    label: "% followed before",
    sortValue: (p) => p.prior.followedPct,
    render: (p) => percent(p.prior.followedPct),
  },
  {
    key: "change",
    label: "Change",
    sortValue: (p) => pointChange(p.totals.followedPct, p.prior.followedPct),
    render: (p) =>
      changeText(pointChange(p.totals.followedPct, p.prior.followedPct)),
  },
  ...(workColumns as DataColumn<SalesmanRow>[]),
];
function Counts({ totals: t }: { totals: Totals }) {
  return (
    <>
      {t.visited}/{t.planned} stops · {t.doneActivities}/{t.plannedActivities}{" "}
      activities · {percent(t.followedPct)} followed
    </>
  );
}
export function DayDetail({ day }: { day: Day }) {
  return (
    <section
      aria-label={`Stops for ${day.person} ${day.date}`}
      className="grid gap-3 rounded-xl border border-border bg-surface p-4"
    >
      <h3 className="font-semibold">
        {day.person} · {formatDate(day.date)}
      </h3>
      <p className="text-sm">
        <Counts totals={day.totals} />
      </p>
      <DataTable
        id="plan-stops"
        noun="stop"
        rows={day.stops.map((s) => ({ ...s, id: s.key }))}
        rowHref={(s) =>
          `/customers/customer?storeId=${encodeURIComponent(s.outletId)}`
        }
        columns={[
          {
            key: "outlet",
            label: "Store",
            primary: true,
            render: (s) => s.outlet,
          },
          { key: "code", label: "Code", render: (s) => s.outletCode },
          {
            key: "route",
            label: "Route",
            filter: true,
            render: (s) =>
              s.planVersion !== null
                ? `${s.route} · plan v${s.planVersion}`
                : s.route,
          },
          {
            key: "branch",
            label: "Branch",
            filter: true,
            render: (s) => s.branch,
          },
          {
            key: "territory",
            label: "Territory",
            filter: true,
            render: (s) => s.territory,
          },
          {
            key: "group",
            label: "Customer group",
            filter: true,
            render: (s) => s.group,
          },
          {
            key: "result",
            label: "Result",
            filter: true,
            render: (s) => codeLabel(s.status),
          },
          {
            key: "activities",
            label: "Planned activities",
            render: (s) =>
              s.activities
                .map((a) => `${a.done ? "Done" : "Not done"} — ${a.name}`)
                .join("; ") || "No store activities planned",
          },
          {
            key: "visits",
            label: "Visits actually recorded",
            render: (s) =>
              s.visits
                .map((v) =>
                  [
                    actualLabel(v),
                    v.checkedInAt &&
                      `In ${formatTime(v.checkedInAt)}${v.checkedOutAt ? ` · Out ${formatTime(v.checkedOutAt)}` : ""}`,
                    v.activities.length > 0 &&
                      visitActivitiesLabel(v.activities),
                    v.reason && reasonLabel(v.reason),
                  ]
                    .filter(Boolean)
                    .join(" · "),
                )
                .join("; ") || "No visit recorded",
          },
        ]}
      />
    </section>
  );
}
type Query = Record<string, string>;
const PICKS = [
  ["profileId", "Salesman", "people"],
  ["unitId", "Branch", "branches"],
  ["territoryId", "Territory", "territories"],
  ["territoryType", "Territory type", null],
  ["groupId", "Customer group", "groups"],
] as const;
const TERRITORY_TYPES = [
  { id: "location", name: "Location" },
  { id: "customer_group", name: "Customer group" },
];
/** The range view carries day totals only; one day's stores are fetched when opened (SP-0226). */
function RemoteDay({ query, dayKey }: { query: Query; dayKey: string }) {
  const r = useApi<PlanActual>(
    ["coverage", "plan-actual", { ...query, day: dayKey }],
    ({ signal }) =>
      apiFetch("/api/v1/coverage/plan-actual", {
        query: { ...query, day: dayKey },
        signal,
      }),
  );
  const day = r.data?.days.find((d) => d.key === dayKey);
  if (r.error) return <p role="alert">{r.error.userMessage}</p>;
  return day ? <DayDetail day={day} /> : <p role="status">Loading the day…</p>;
}
export function PlanActualView({
  data,
  query,
}: {
  data: PlanActual;
  query?: Query;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const inline = data.days.find((d) => d.key === selected);
  const remote =
    !!selected && !!query && data.detail !== "all" && data.detail !== selected;
  const narrowed = !!query && PICKS.some(([key]) => !!query[key]);
  const readRows = async (scope: "all" | "filtered", signal: AbortSignal) => {
    if (!query) return planActualRows(data);
    const { from, to } = query;
    return planActualRows(
      await apiFetch<PlanActual>("/api/v1/coverage/plan-actual", {
        query: {
          ...(scope === "all" ? { from: from!, to: to! } : query),
          detail: "all",
        },
        signal,
      }),
    );
  };
  const dates = [...new Set(data.days.map((d) => d.date))].sort();
  const s = data.summary;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          {formatPeriod(data.from, data.to)} · {data.days.length} salesman-days
          with planned or recorded work
        </p>
        <TableDownloadButton
          config={{
            load: readRows,
            filtered: narrowed,
            scope: JSON.stringify(query ?? [data.from, data.to]),
          }}
          columns={planActualColumns}
          chosen={[]}
          rowKey={(row) => row.key}
          name={`plan-vs-actual-${data.from}-${data.to}`}
          disabled={!data.days.length}
        />
      </div>
      <SummaryStrip
        label="Plan at a glance"
        tiles={[
          {
            label: "Plan followed",
            value: percent(s.followedPct),
            detail: `${s.followed}/${s.planned} stops · prior ${percent(data.prior.followedPct)}`,
          },
          {
            label: "Visits completed",
            value: `${s.visited}/${s.planned}`,
            detail: `${percent(s.visitPct)} · prior ${data.prior.visited}/${data.prior.planned}`,
          },
          {
            label: "Needs follow-up",
            value: `${s.missed} missed`,
            detail: `${s.outstanding} outstanding today`,
          },
          {
            label: "Outside the plan",
            value: String(s.unplanned),
            detail: `${data.prior.unplanned} prior visits`,
          },
        ]}
      />
      <CountSummary
        label="Plan vs completed work"
        data={[
          { label: "Planned stops", value: s.planned },
          { label: "Completed stops", value: s.visited },
          { label: "Plan followed", value: s.followed },
        ]}
      />
      <ReportDetails label="Report totals and comparison">
        <div className="grid gap-2 border-y border-border py-4 sm:grid-cols-4">
          <div>
            <p className="text-sm text-muted">Plan followed</p>
            <p className="text-2xl">{percent(s.followedPct)}</p>
            <p className="text-xs">
              {s.followed}/{s.planned} stops including all planned activities
            </p>
          </div>
          <div>
            <p className="text-sm text-muted">Visits completed</p>
            <p className="text-2xl">
              {s.visited}/{s.planned}
            </p>
            <p className="text-xs">
              {percent(s.visitPct)} of planned stops · {s.actualVisits} closed
              visits in total
            </p>
          </div>
          <div>
            <p className="text-sm text-muted">Needs follow-up</p>
            <p className="text-2xl">{s.missed} missed</p>
            <p className="text-xs">
              {s.outstanding} not yet completed today ·{" "}
              {s.plannedActivities - s.doneActivities} activities unfinished
            </p>
          </div>
          <div>
            <p className="text-sm text-muted">Outside the plan</p>
            <p className="text-2xl">{s.unplanned} visits</p>
            <p className="text-xs">Never added to plan-following credit</p>
          </div>
        </div>
        <p className="text-sm text-muted">
          Stores: {s.visitedStores} visited / {s.plannedStores} planned.
          Salesman-days: {s.visitedDays} with completed visits / {s.plannedDays}{" "}
          planned. Activities: {s.doneActivities}/{s.plannedActivities} done.
        </p>
        <p className="text-sm">
          Prior equal period ({formatPeriod(data.priorFrom, data.priorTo)}):{" "}
          <Counts totals={data.prior} />.
        </p>
      </ReportDetails>
      {!data.days.length ? (
        <div className="grid gap-1 rounded-xl border border-border p-4 text-sm">
          <p>No planned stops or visits match.</p>
          <p className="text-muted">
            Try another date or choose All for the salesman and territory.
          </p>
        </div>
      ) : (
        <>
          <h3 className="font-semibold">By salesman</h3>
          <DataTable
            id="plan-salesmen"
            noun="salesman"
            many="salesmen"
            rows={data.salesmen.map((p) => ({ ...p, id: p.profileId }))}
            columns={salesmanColumns}
          />
          <h3 className="font-semibold">Daily trend and exceptions</h3>
          <div className="rounded-2xl border border-border bg-surface p-4">
            <TrendChart
              label="Daily completed vs planned stops"
              dates={dates}
              unit="count"
              height={150}
              series={[
                {
                  key: "visited",
                  label: "Completed",
                  kind: "bar",
                  values: dates.map((date) =>
                    data.days
                      .filter((d) => d.date === date)
                      .reduce((n, d) => n + d.totals.visited, 0),
                  ),
                },
                {
                  key: "planned",
                  label: "Planned",
                  kind: "target",
                  values: dates.map((date) =>
                    data.days
                      .filter((d) => d.date === date)
                      .reduce((n, d) => n + d.totals.planned, 0),
                  ),
                },
              ]}
            />
          </div>
          <p className="text-sm text-muted">
            Missed stops first. Open a day to see each store and its activities.
          </p>
          <DataTable
            id="plan-days"
            noun="day"
            rows={data.days.map((d) => ({ ...d, id: d.key }))}
            onRow={(d) => setSelected(d.key)}
            columns={[
              {
                key: "person",
                label: "Salesman",
                primary: true,
                filter: true,
                render: (d) => d.person,
              },
              {
                key: "date",
                label: "Date",
                sortValue: (d) => d.date,
                render: (d) => formatDate(d.date),
              },
              ...totalColumns,
            ]}
          />
          {remote && query && selected ? (
            <RemoteDay query={query} dayKey={selected} />
          ) : (
            inline && <DayDetail day={inline} />
          )}
          <Link className="text-sm underline" href="/sales-force">
            Review the next coverage plan
          </Link>
        </>
      )}
    </div>
  );
}
export function PlanActualWorkspace() {
  const today = currentManilaDate();
  const monthStart = today.slice(0, 8) + "01";
  const reset = {
    from: monthStart,
    to: today,
    profileId: "",
    unitId: "",
    territoryId: "",
    territoryType: "",
    groupId: "",
  };
  const [query, setQuery] = useState(reset);
  const [filters, setFilters] = useState(query);
  const apply = (change: Partial<typeof reset>) => {
    const next = { ...query, ...change };
    setFilters(next);
    setQuery(next);
  };
  const result = useApi<PlanActual>(
    ["coverage", "plan-actual", query],
    ({ signal }) => apiFetch("/api/v1/coverage/plan-actual", { query, signal }),
  );
  useLive(["coverage", "visits", "analytics"], [["coverage", "plan-actual"]]);
  const options = result.data?.options;
  const select = (
    key: "profileId" | "unitId" | "territoryId" | "territoryType" | "groupId",
    label: string,
    choices: Option[] = [],
  ) => (
    <label className="grid gap-1 text-sm">
      {label}
      <select
        className="h-10 min-w-40 rounded-lg border border-border pl-2 pr-8"
        aria-label={label}
        value={filters[key]}
        onChange={(e) => setFilters({ ...filters, [key]: e.target.value })}
      >
        <option value="">All</option>
        {choices.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <section
      aria-label="Plan vs actual"
      className="visual-report grid gap-4 text-foreground"
    >
      <ReportDetails label="About this report">
        <header>
          <h2 className="text-xl font-semibold">Plan vs visits</h2>
          <p className="text-sm text-muted">
            Salesman-reported visits and activities.
          </p>
        </header>
      </ReportDetails>
      <ReportFilters
        active={[
          ...(query.from !== monthStart || query.to !== today
            ? [
                {
                  key: "dates",
                  label: `Dates: ${formatPeriod(query.from, query.to)}`,
                  clear: () => apply({ from: monthStart, to: today }),
                },
              ]
            : []),
          ...PICKS.flatMap(([key, label, source]) => {
            if (!query[key]) return [];
            const choices = source ? options?.[source] : TERRITORY_TYPES;
            const name = choices?.find((o) => o.id === query[key])?.name;
            return [
              {
                key,
                label: `${label}: ${name ?? "Chosen"}`,
                clear: () => apply({ [key]: "" }),
              },
            ];
          }),
        ]}
        onClear={() => apply(reset)}
      >
        <form
          data-telemetry-id="plan_actual"
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(filters);
          }}
        >
          <label className="grid gap-1 text-sm">
            From
            <input
              aria-label="From"
              type="date"
              className="h-10"
              required
              max={today}
              value={filters.from}
              onChange={(e) => setFilters({ ...filters, from: e.target.value })}
            />
          </label>
          <label className="grid gap-1 text-sm">
            To
            <input
              aria-label="To"
              type="date"
              className="h-10"
              required
              min={filters.from}
              max={today}
              value={filters.to}
              onChange={(e) => setFilters({ ...filters, to: e.target.value })}
            />
          </label>
          {select("profileId", "Salesman", options?.people)}
          {select("unitId", "Branch", options?.branches)}
          {select("territoryId", "Territory", options?.territories)}
          {select("territoryType", "Territory type", TERRITORY_TYPES)}
          {select("groupId", "Customer group", options?.groups)}
          <button
            className="h-11 rounded-lg bg-foreground px-5 font-medium text-background"
            type="submit"
          >
            Show report
          </button>
          <button
            className="h-10 px-3 underline"
            type="button"
            onClick={() => void result.refetch()}
          >
            Refresh
          </button>
        </form>
      </ReportFilters>
      <ReportDetails label="Reading this report">
        <p className="text-xs text-muted">Up to 93 days · Received work only</p>
      </ReportDetails>
      {result.error ? (
        <p role="alert">{result.error.userMessage}</p>
      ) : result.isFetching ? (
        <p role="status">Loading plan vs actual…</p>
      ) : result.data ? (
        <PlanActualView data={result.data} query={query} />
      ) : (
        <p role="status">Loading plan vs actual…</p>
      )}
    </section>
  );
}
