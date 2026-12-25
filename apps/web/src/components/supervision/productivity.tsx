"use client";
import { formatPeriod } from "../../lib/format";

import type { EndpointResult } from "./report-api";

import type { Id } from "./report-dto";
import {
  Card,
  FormField,
  MetricCard,
  StatusPill,
  WorkspaceIcon,
} from "@sunpride/ui";
import { DataTable, type DataColumn } from "../list-page/data-table";
import { ReportFilters } from "../list-page/report-filters";
import { useReport } from "./report-api";
import { useCallback, useEffect, useState } from "react";
import {
  combineFigures,
  PERIOD_PRESETS,
  pctText,
  periodFor,
  pesoText,
  productivityFlags,
  ratesOf,
  type PeriodPreset,
} from "../../lib/supervisor-productivity";
import type { SupervisionFilters } from "./supervision-model";

type Roster = EndpointResult<"analytics.productivity.roster">;
type PersonFigures = EndpointResult<"analytics.productivity.person">;
type Row = {
  id: string;
  person: Roster["people"][number];
  data?: PersonFigures;
};

type SortKey =
  | "name"
  | "productive"
  | "conversion"
  | "salesPerCall"
  | "missed"
  | "exceptions";
const SORTS: [SortKey, string][] = [
  ["name", "Name"],
  ["productive", "Productive %"],
  ["conversion", "Order conversion"],
  ["salesPerCall", "Sales per call"],
  ["missed", "Missed calls"],
  ["exceptions", "Exception rate"],
];

function sortRows(rows: Row[], key: SortKey) {
  const value = (row: Row) => {
    if (!row.data) return null;
    const rates = ratesOf(row.data.figures);
    if (key === "productive") return rates.productivePct;
    if (key === "conversion") return rates.conversionPct;
    if (key === "salesPerCall") return rates.salesPerCall;
    if (key === "missed") return row.data.figures.missed;
    if (key === "exceptions") return rates.exceptionRatePct;
    return null;
  };
  if (key === "name") return rows;
  // Missed calls and exceptions: worst (highest) first; the rest: lowest first.
  const worstHigh = key === "missed" || key === "exceptions";
  return [...rows].sort((a, b) => {
    const va = value(a),
      vb = value(b);
    if (va === null || vb === null)
      return Number(va === null) - Number(vb === null);
    return worstHigh ? vb - va : va - vb;
  });
}

/** One number per column; "…" while that person's figures load. */
function figure<V extends number | null>(
  key: string,
  label: string,
  value: (data: PersonFigures) => V,
  format: (value: V) => string = (v) => (v === null ? "Not set" : String(v)),
): DataColumn<Row> {
  return {
    key,
    label,
    align: "right",
    sortValue: (row) => (row.data ? value(row.data) : null),
    render: (row) => (row.data ? format(value(row.data)) : "…"),
  };
}

const columns: DataColumn<Row>[] = [
  {
    key: "person",
    label: "Person",
    primary: true,
    render: (row) => row.person.name,
  },
  {
    key: "code",
    label: "Employee code",
    render: (row) => row.person.employeeCode ?? "Not set",
  },
  {
    key: "position",
    label: "Position",
    filter: true,
    render: (row) => row.person.positionLabel ?? "Not set",
  },
  {
    key: "direct",
    label: "Reports to you",
    filter: true,
    render: (row) => (row.person.direct ? "Direct" : "No"),
  },
  {
    key: "channel",
    label: "Channel",
    filter: true,
    render: (row) => row.person.channel,
  },
  {
    key: "next",
    label: "Next step",
    filter: true,
    render: (row) =>
      !row.data
        ? "…"
        : productivityFlags(row.data.figures, row.data.productiveCallTargetPct)
              .length
          ? "Check the flags"
          : "Nothing flagged",
  },
  figure("calls", "Calls made", (d) => d.figures.calls),
  figure("planned", "Calls planned", (d) => d.figures.planned),
  figure(
    "callsPct",
    "Calls against plan",
    (d) => ratesOf(d.figures).callsPct,
    pctText,
  ),
  figure("callsTarget", "Call target", (d) => d.figures.callsTarget),
  figure(
    "callsTargetPct",
    "Calls against target",
    (d) => ratesOf(d.figures).callsTargetPct,
    pctText,
  ),
  figure(
    "productive",
    "Productive",
    (d) => ratesOf(d.figures).productivePct,
    pctText,
  ),
  figure(
    "productiveCalls",
    "Productive calls",
    (d) => d.figures.productiveCalls,
  ),
  figure(
    "productiveTarget",
    "Productive target",
    (d) => d.productiveCallTargetPct,
    pctText,
  ),
  figure(
    "conversion",
    "Order conversion",
    (d) => ratesOf(d.figures).conversionPct,
    pctText,
  ),
  figure("converted", "Calls with order", (d) => d.figures.convertedCalls),
  figure(
    "salesPerCall",
    "Sales / call",
    (d) => ratesOf(d.figures).salesPerCall,
    pesoText,
  ),
  figure("sales", "Sales", (d) => d.figures.sales, pesoText),
  figure("missed", "Missed", (d) => d.figures.missed),
  figure("pending", "Still due", (d) => d.figures.pending),
  figure(
    "missedPct",
    "Missed rate",
    (d) => ratesOf(d.figures).missedPct,
    pctText,
  ),
  figure(
    "exceptions",
    "Exception rate",
    (d) => ratesOf(d.figures).exceptionRatePct,
    pctText,
  ),
  figure(
    "exceptionVisits",
    "Exception visits",
    (d) => d.figures.exceptionVisits,
  ),
  figure("visits", "Visits", (d) => d.figures.visits),
  {
    key: "flags",
    label: "Flags",
    render: (row) => {
      const list = row.data
        ? productivityFlags(row.data.figures, row.data.productiveCallTargetPct)
        : [];
      return list.length ? (
        <span className="flex flex-wrap gap-1">
          {list.map((flag) => (
            <StatusPill key={flag.key} tone={flag.tone}>
              {flag.label}
            </StatusPill>
          ))}
        </span>
      ) : (
        <span className="text-muted">—</span>
      );
    },
  },
];

export function ProductivityView({
  roster,
  results,
  period,
  preset,
  onPreset,
  sort,
  onSort,
  directOnly,
}: {
  roster: Roster;
  results: ReadonlyMap<string, PersonFigures>;
  period: { from: string; to: string };
  preset: PeriodPreset;
  onPreset: (preset: PeriodPreset) => void;
  sort: SortKey;
  onSort: (sort: SortKey) => void;
  directOnly: boolean;
}) {
  const rows: Row[] = roster.people.map((person) => ({
    id: person.profileId,
    person,
    data: results.get(person.profileId),
  }));
  const loaded = rows.flatMap((row) => (row.data ? [row.data] : []));
  const team = combineFigures(loaded.map((row) => row.figures));
  const rates = ratesOf(team);
  const pending = rows.length - loaded.length;
  const choices = (
    <div>
      <div className="w-[180px] max-w-full">
        <FormField label="Period">
          <select
            aria-label="Period"
            className="h-10 w-full"
            value={preset}
            onChange={(event) => onPreset(event.target.value as PeriodPreset)}
          >
            {PERIOD_PRESETS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </FormField>
      </div>
      <div className="w-[200px] max-w-full">
        <FormField label="Sort by">
          <select
            aria-label="Sort by"
            className="h-10 w-full"
            value={sort}
            onChange={(event) => onSort(event.target.value as SortKey)}
          >
            {SORTS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </FormField>
      </div>
    </div>
  );
  return (
    <div className="grid gap-4">
      <span className="font-mono text-[13px] text-muted">
        {formatPeriod(period.from, period.to)}
      </span>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <MetricCard
          label="Actual / planned calls"
          value={`${team.calls}/${team.planned}`}
          detail={pctText(rates.callsPct)}
        />
        <MetricCard
          label="Productive calls"
          value={pctText(rates.productivePct)}
          detail={`${team.productiveCalls} of ${team.calls} calls`}
        />
        <MetricCard
          label="Order conversion"
          value={pctText(rates.conversionPct)}
          detail={`${team.convertedCalls} calls with an order`}
        />
        <MetricCard
          label="Sales per call"
          value={pesoText(rates.salesPerCall)}
          detail={`${pesoText(team.sales)} sales · ${team.orders} orders`}
        />
        <MetricCard
          label="Missed calls"
          value={String(team.missed)}
          detail={
            team.pending
              ? `${pctText(rates.missedPct)} · ${team.pending} still due`
              : pctText(rates.missedPct)
          }
        />
        <MetricCard
          label="Exception rate"
          value={pctText(rates.exceptionRatePct)}
          detail={`${team.exceptionVisits} of ${team.visits} visits`}
        />
      </div>
      {roster.truncated && (
        <p className="text-[13px] text-muted">
          First {rows.length} shown. Pick a branch.
        </p>
      )}
      {rows.length === 0 ? (
        <>
          <ReportFilters>{choices}</ReportFilters>
          <Card label="Productivity" icon={<WorkspaceIcon name="user" />}>
            <p className="text-[13px] text-muted">
              {directOnly
                ? "No direct reports here. Turn off My team only to see everyone in your area."
                : "No field people here"}
            </p>
          </Card>
        </>
      ) : (
        <Card
          label={directOnly ? "Direct reports" : "Field people"}
          count={rows.length}
          icon={<WorkspaceIcon name="user" />}
          actions={
            pending ? (
              <span className="text-[13px] text-muted">Loading {pending}…</span>
            ) : undefined
          }
          flush
        >
          <DataTable
            id="productivity"
            truncated={roster.truncated}
            noun="person"
            many="people"
            rows={sortRows(rows, sort)}
            columns={columns}
            filterPanel={{ node: choices, active: preset !== "7" ? 1 : 0 }}
            externalFilters={
              preset !== "7"
                ? [
                    {
                      key: "period",
                      label: `Period: ${PERIOD_PRESETS.find(([id]) => id === preset)?.[1]}`,
                      clear: () => onPreset("7"),
                    },
                  ]
                : []
            }
            onClearExternal={() => onPreset("7")}
          />
        </Card>
      )}
      <p className="text-[12px] text-muted">
        A call is a route-plan store visited and checked out; productive when
        any one listed activity was recorded. Conversion counts calls where an
        order was written for that store the same day. Missed calls are planned
        stops not visited by the 10 PM close. Exceptions are visits outside the
        store radius, out of route order or unplanned. Draft rules: do not use
        for pay or discipline.
      </p>
    </div>
  );
}

function PersonLoader({
  profileId,
  from,
  to,
  onResult,
}: {
  profileId: Id<"profiles">;
  from: string;
  to: string;
  onResult: (key: string, data: PersonFigures) => void;
}) {
  const data = useReport("analytics.productivity.person", {
    profileId,
    from,
    to,
  });
  useEffect(() => {
    if (data) onResult(`${profileId}:${from}:${to}`, data);
  }, [data, profileId, from, to, onResult]);
  return null;
}

export function Productivity({ filters }: { filters: SupervisionFilters }) {
  const [preset, setPreset] = useState<PeriodPreset>("7");
  const [sort, setSort] = useState<SortKey>("name");
  const [results, setResults] = useState<Map<string, PersonFigures>>(
    () => new Map(),
  );
  const period = periodFor(preset, filters.serviceDate);
  const roster = useReport("analytics.productivity.roster", {
    endDate: filters.serviceDate,
    ...(filters.orgUnitId ? { orgUnitId: filters.orgUnitId } : {}),
    ...(filters.channel ? { channel: filters.channel } : {}),
    ...(filters.directOnly ? { directOnly: true } : {}),
  });
  const onResult = useCallback((key: string, data: PersonFigures) => {
    setResults((prev) =>
      prev.get(key) === data ? prev : new Map(prev).set(key, data),
    );
  }, []);
  if (roster === undefined)
    return (
      <span className="text-[13px] text-muted">Loading productivity…</span>
    );
  const current = new Map<string, PersonFigures>();
  for (const person of roster.people) {
    const hit = results.get(`${person.profileId}:${period.from}:${period.to}`);
    if (hit) current.set(person.profileId, hit);
  }
  return (
    <>
      {roster.people.map((person) => (
        <PersonLoader
          key={`${person.profileId}:${period.from}:${period.to}`}
          profileId={person.profileId}
          from={period.from}
          to={period.to}
          onResult={onResult}
        />
      ))}
      <ProductivityView
        roster={roster}
        results={current}
        period={period}
        preset={preset}
        onPreset={setPreset}
        sort={sort}
        onSort={setSort}
        directOnly={!!filters.directOnly}
      />
    </>
  );
}
