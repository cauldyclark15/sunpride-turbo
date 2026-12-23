"use client";

import Link from "next/link";
import { useState } from "react";
import { CompactQueueRow } from "@sunpride/ui";
import {
  CountSummary,
  ReportDetails,
  SummaryStrip,
} from "../../visual-summary";
import {
  setTableLocation,
  useTableLocation,
} from "../../list-page/table-location";
import { manilaToday } from "../period";
import { csvHref, fetchAnalytics, useAnalytics } from "../api";
import {
  formatAge,
  formatCount,
  formatDelta,
  formatPct,
  formatPhp,
  humanize,
} from "../format";
import {
  CockpitPage,
  cumulative,
  SharedDrillTable as DrillTable,
  EmptyState,
  ExceptionList,
  KpiGrid,
  PageData,
  Panel,
  PeriodScopeBar,
  StatusChip,
  TrendChart,
  type DrillColumn,
} from "../kit";
import { TONE_TEXT } from "../kit/tone";
import { canAccessWebModule } from "@/lib/module-access";
import { safeHref } from "../url";
import type { FieldStatus, TodayResponse } from "../types";
import {
  AttainmentBar,
  buttonClass,
  linkClass,
  Segmented,
  useCockpitAccess,
  usePageQuery,
} from "./shared";

const FIELD: Array<{
  status: FieldStatus;
  count: keyof TodayResponse["field"]["counts"];
  label: string;
}> = [
  { status: "no_plan", count: "noPlan", label: "No plan" },
  { status: "not_started", count: "notStarted", label: "Not started" },
  { status: "in_call", count: "inCall", label: "In a call" },
  { status: "working", count: "working", label: "Working" },
  { status: "idle", count: "idle", label: "Idle" },
  { status: "done", count: "done", label: "Done" },
];

/** SP-0175: office, admin and manager roles open Today on the field team first. */
export const FIELD_FIRST_ROLES = new Set([
  "super_admin",
  "admin",
  "operations",
  "manager",
  "approver",
]);

type Person = TodayResponse["field"]["people"][number];

/** The day's money first; the field measures sit with the field panel. */
const SALES_KPIS = new Set([
  "salesToday",
  "mtdSales",
  "balanceToSell",
  "perDayNeeded",
]);

export function TodayView({
  data,
  now: nowProp,
  link = (href: string) => href,
  canSetTarget = true,
  canOpenDecide = true,
  fieldFirst = false,
  orders,
  loadPeople,
  scope,
}: {
  data: TodayResponse;
  now?: number;
  link?: (href: string) => string;
  canSetTarget?: boolean;
  /** CROSS r6: only roles that may open /decide get "Open all in Decide". */
  canOpenDecide?: boolean;
  /** SP-0175: put "Field right now" above the sales cards (office roles). */
  fieldFirst?: boolean;
  orders?: { value: number | null; deltaPct: number | null };
  loadPeople?: (signal: AbortSignal) => Promise<Person[]>;
  scope?: string;
}) {
  const now = nowProp ?? data.freshness.asOf;
  const tableLocation = useTableLocation();
  const field =
    FIELD.find(
      (f) =>
        humanize(f.status) ===
        tableLocation.get("report-people-in-the-field.status"),
    )?.status ?? null;
  const [trendMode, setTrendMode] = useState<"daily" | "cumulative">("daily");
  const date = data.period.to;
  const people = data.field.people;
  const order: Record<FieldStatus, number> = {
    not_started: 0,
    idle: 1,
    no_plan: 2,
    in_call: 3,
    working: 4,
    done: 5,
  };
  const peopleColumns: DrillColumn<Person>[] = [
    {
      key: "name",
      label: "Person",
      render: (p) => p.name,
      sort: (p) => p.name,
    },
    {
      key: "territory",
      label: "Territory",
      render: (p) => p.territory,
      sort: (p) => p.territory,
    },
    {
      key: "status",
      label: "Status",
      render: (p) => <StatusChip status={p.status} />,
      text: (p) => humanize(p.status),
      sort: (p) => order[p.status],
    },
    {
      key: "seen",
      label: "Last seen",
      render: (p) =>
        p.lastSeenAt === null
          ? "Not today"
          : `${formatAge(p.lastSeenAt, now)} ago`,
      sort: (p) => p.lastSeenAt ?? 0,
    },
    {
      key: "planned",
      label: "Visits planned",
      align: "right",
      render: (p) => formatCount(p.planned),
      sort: (p) => p.planned,
    },
    {
      key: "visited",
      label: "Visits done",
      align: "right",
      render: (p) => formatCount(p.visited),
      sort: (p) => p.visited,
    },
    {
      key: "productive",
      label: "Productive",
      align: "right",
      render: (p) => formatCount(p.productive),
      sort: (p) => p.productive,
    },
    {
      key: "sales",
      label: "Sales",
      align: "right",
      render: (p) => formatPhp(p.sales),
      sort: (p) => p.sales,
    },
  ];
  const dates = data.trend.map((t) => t.date);
  const sales = data.trend.map((t) => t.sales);
  const targets = data.trend.map((t) => t.target);
  const hasTarget = targets.some((t) => t !== null);
  const salesKpis = data.kpis.filter((k) => SALES_KPIS.has(k.key));
  const fieldKpis = data.kpis.filter((k) => !SALES_KPIS.has(k.key));

  const fieldPanel = (
    <Panel
      title="Field right now"
      flush
      actions={
        <Link
          href={link(`/coverage-people?from=${date}&to=${date}`)}
          className={buttonClass}
        >
          Coverage & people
        </Link>
      }
    >
      <div className="grid grid-cols-3 gap-1.5 px-4 pb-3 min-[480px]:grid-cols-6 sm:gap-2 sm:px-5">
        {FIELD.map((item) => {
          const value = data.field.counts[item.count] ?? 0;
          const on = field === item.status;
          return (
            <button
              key={item.status}
              type="button"
              aria-pressed={on}
              onClick={() =>
                setTableLocation({
                  "report-people-in-the-field.status": on
                    ? null
                    : humanize(item.status),
                  "report-people-in-the-field.page": null,
                })
              }
              className={`rounded-xl border px-2 py-2 text-left transition-colors sm:px-3 ${
                on
                  ? "border-foreground bg-default-soft"
                  : "border-border hover:bg-default-soft/60"
              }`}
            >
              <span className="block text-[22px] font-semibold leading-none tabular-nums text-foreground">
                {formatCount(value)}
              </span>
              <span className="mt-1 block text-[11px] sm:text-[12px] [&>span]:whitespace-normal [&>span]:text-[11px] sm:[&>span]:text-[12px]">
                <StatusChip status={item.status} label={item.label} />
              </span>
            </button>
          );
        })}
      </div>
      <DrillTable
        label="People in the field"
        loadRows={loadPeople}
        scope={scope}
        columns={peopleColumns}
        rows={people}
        rowKey={(p) => p.profileId}
        rowHref={(p) =>
          link(
            `/coverage-people/agent?profileId=${encodeURIComponent(p.profileId)}&date=${date}`,
          )
        }
        initialSort={{ key: "status", dir: "asc" }}
        empty={<EmptyState variant="zero" title="Nobody with this status" />}
      />
    </Panel>
  );

  return (
    <div className="grid min-w-0 gap-4">
      <SummaryStrip
        label="Today at a glance"
        tiles={[
          {
            label: "Visits completed",
            value: `${formatCount(data.field.people.reduce((n, p) => n + p.visited, 0))} / ${formatCount(data.field.people.reduce((n, p) => n + p.planned, 0))}`,
            detail: "completed / planned",
          },
          {
            label: "Orders",
            value: formatCount(orders?.value),
            detail:
              orders?.deltaPct != null
                ? `${formatDelta(orders.deltaPct).text} vs prior`
                : "Selected day",
          },
          {
            label: "Sales today",
            value: formatPhp(
              data.kpis.find((k) => k.key === "salesToday")?.value,
            ),
            detail:
              data.kpis.find((k) => k.key === "salesToday")?.deltaPct == null
                ? "No earlier total"
                : `${formatDelta(data.kpis.find((k) => k.key === "salesToday")?.deltaPct).text} vs prior`,
          },
          {
            label: "Active now",
            value: formatCount(
              data.field.counts.inCall + (data.field.counts.working ?? 0),
            ),
            detail: `${data.field.people.length} salesmen · on calls or working`,
          },
          {
            label: "Follow-ups shown",
            value: formatCount(data.exceptions.length),
            detail: "Top five follow-ups",
          },
        ]}
      />
      <CountSummary
        label="Visits against plan"
        data={[
          {
            label: "Planned stops",
            value: data.field.people.reduce((n, p) => n + p.planned, 0),
          },
          {
            label: "Completed stops",
            value: data.field.people.reduce((n, p) => n + p.visited, 0),
          },
        ]}
      />
      {fieldFirst ? fieldPanel : null}
      <ReportDetails label="Sales this day and month">
        <KpiGrid
          kpis={salesKpis}
          canSetTarget={canSetTarget}
          strip
          label="Sales this day and month"
        />
      </ReportDetails>

      <div className="grid items-start gap-4 lg:grid-cols-5">
        <Panel
          title="Needs you now"
          question="Most urgent first"
          className="lg:col-span-3"
          actions={
            canOpenDecide ? (
              <Link href={link("/decide")} className={buttonClass}>
                Open all in Decide
              </Link>
            ) : undefined
          }
        >
          {data.exceptions.length ? (
            <ul className="divide-y divide-separator">
              {data.exceptions.map((item) => (
                <li
                  key={item.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2"
                >
                  <details>
                    <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                      <CompactQueueRow
                        name={item.subject.label}
                        meta={humanize(item.kind)}
                        amount={
                          typeof item.evidence.amountCentavos === "number"
                            ? formatPhp(item.evidence.amountCentavos)
                            : "—"
                        }
                        age={formatAge(item.openedAt, now)}
                        action={<span className={buttonClass}>Details</span>}
                      />
                    </summary>
                    <div className="p-4">
                      <ExceptionList items={[item]} now={now} link={link} />
                    </div>
                  </details>
                  {safeHref(item.action.href) ? (
                    <Link
                      href={link(safeHref(item.action.href)!)}
                      className={`${buttonClass} my-3 mr-3 min-h-11`}
                    >
                      {item.action.label}
                    </Link>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState variant="zero" title="Nothing waiting" />
          )}
        </Panel>
        <Panel
          title="Sales vs target by channel"
          question="Selected day against its daily target."
          className="lg:col-span-2"
        >
          {data.byChannel.length ? (
            <ul className="grid gap-3">
              {data.byChannel.map((row) => (
                <li key={row.channel} data-channel={row.channel}>
                  <div className="flex items-baseline justify-between gap-3 text-[13px]">
                    <Link
                      href={link(
                        `/sales?groupBy=territory&channel=${encodeURIComponent(row.channel)}`,
                      )}
                      className="font-medium text-foreground hover:underline max-lg:-my-3 max-lg:inline-block max-lg:py-3"
                    >
                      {humanize(row.label)}
                    </Link>
                    <span className="tabular-nums text-foreground">
                      {formatPhp(row.sales)}
                      <span
                        className={`ml-2 text-[12px] ${TONE_TEXT[row.status === "unknown" ? "neutral" : row.status]}`}
                      >
                        {row.attainmentPct === null
                          ? ""
                          : formatPct(row.attainmentPct)}
                      </span>
                    </span>
                  </div>
                  <div className="mt-1.5">
                    <AttainmentBar
                      pct={row.attainmentPct}
                      status={row.status}
                      scale={120}
                    />
                  </div>
                  <p className="mt-1 text-[12px] text-muted tabular-nums">
                    {row.target === null ? (
                      canSetTarget ? (
                        <>
                          No target ·{" "}
                          <Link
                            href={link(
                              `/sales?tab=targets&level=channel&key=${encodeURIComponent(row.channel)}`,
                            )}
                            className={linkClass}
                          >
                            Set target
                          </Link>
                        </>
                      ) : (
                        "No target set"
                      )
                    ) : (
                      <>
                        Daily target {formatPhp(row.target)} ·{" "}
                        {humanize(row.status)}
                      </>
                    )}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              variant="zero"
              title="No sales recorded on this day yet"
            />
          )}
        </Panel>
      </div>

      {fieldKpis.length ? (
        <ReportDetails label="Field, cash and vans">
          <KpiGrid
            kpis={fieldKpis}
            canSetTarget={canSetTarget}
            strip
            label="Field, cash and vans"
          />
        </ReportDetails>
      ) : null}

      {fieldFirst ? null : fieldPanel}

      <div className="grid items-start gap-4 lg:grid-cols-5">
        <Panel
          title="Vans"
          className="lg:col-span-5"
          actions={
            <Link href={link(`/vans?date=${date}`)} className={buttonClass}>
              Vans & cash
            </Link>
          }
        >
          {data.vans.length ? (
            <ul className="grid gap-2">
              {data.vans.map((van) => {
                const short = van.variance !== null && van.variance < 0;
                return (
                  <li
                    key={van.tripId}
                    data-van={van.tripId}
                    className={`border-b border-separator ${short || van.status === "unclosed" ? "bg-danger-soft" : ""}`}
                  >
                    <details>
                      <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                        <CompactQueueRow
                          name={van.truck}
                          meta={van.seller}
                          amount={formatPhp(van.salesCentavos)}
                          age={humanize(van.status)}
                          action={<span className={buttonClass}>Open</span>}
                        />
                      </summary>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-medium text-foreground">
                          {van.truck}
                        </span>
                        <StatusChip status={van.status} />
                      </div>
                      <p className="text-[12px] text-muted">{van.seller}</p>
                      <dl className="mt-2 grid grid-cols-3 gap-2 text-[12px]">
                        <div>
                          <dt className="text-muted">Sales</dt>
                          <dd className="font-medium tabular-nums text-foreground">
                            {formatPhp(van.salesCentavos)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted">Cash expected</dt>
                          <dd className="font-medium tabular-nums text-foreground">
                            {formatPhp(van.cashExpected)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted">Remitted</dt>
                          <dd className="font-medium tabular-nums text-foreground">
                            {van.cashRemitted === null ? (
                              <span className="text-muted">Not yet</span>
                            ) : (
                              formatPhp(van.cashRemitted)
                            )}
                          </dd>
                        </div>
                      </dl>
                      {van.variance !== null && van.variance !== 0 ? (
                        <p
                          className={`mt-2 text-[12.5px] font-semibold tabular-nums ${short ? "text-[#b4101f]" : "text-[#a15c07]"}`}
                        >
                          {short ? "Short" : "Over"}{" "}
                          {formatPhp(Math.abs(van.variance), { cents: true })}
                        </p>
                      ) : null}
                    </details>
                  </li>
                );
              })}
            </ul>
          ) : (
            <EmptyState variant="zero" title="No van trips today" />
          )}
        </Panel>
        <Panel
          title="Last 14 days"
          className="lg:col-span-5"
          actions={
            <Segmented
              label="Trend view"
              value={trendMode}
              options={[
                { id: "daily", label: "Daily" },
                { id: "cumulative", label: "Cumulative" },
              ]}
              onChange={setTrendMode}
            />
          }
        >
          <TrendChart
            label="Sales for the last 14 days"
            dates={dates}
            unit="php"
            series={[
              trendMode === "daily"
                ? { key: "sales", label: "Sales", kind: "bar", values: sales }
                : {
                    key: "sales",
                    label: "Sales",
                    kind: "line",
                    values: cumulative(sales),
                  },
              ...(hasTarget
                ? [
                    {
                      key: "target",
                      label: "Target",
                      kind: "target" as const,
                      values:
                        trendMode === "daily" ? targets : cumulative(targets),
                    },
                  ]
                : []),
            ]}
          />
        </Panel>
      </div>
    </div>
  );
}

export function TodayPage() {
  const { query, link } = usePageQuery(["date"]);
  const access = useCockpitAccess();
  const result = useAnalytics("today", query);
  // The Today response has no order count. Use the existing sales read for the
  // identical selected date and scope; visits are never an order-count proxy.
  const date = query.date ?? manilaToday();
  const daySales = useAnalytics("sales", {
    ...query,
    from: date,
    to: date,
    groupBy: "territory",
  });
  return (
    <CockpitPage
      tableOwnsDownload
      title="Today"
      question={
        access.isSales
          ? "My sales and follow-ups"
          : "Sales, visits and follow-ups"
      }
      header={result.data}
      bar={<PeriodScopeBar mode="day" scopeLabel={result.data?.scope.label} />}
    >
      <PageData result={result} label="today's figures">
        {(data) => (
          <TodayView
            data={data}
            loadPeople={async (signal) =>
              (await fetchAnalytics("today", query, signal)).field.people
            }
            scope={csvHref("today", query)}
            orders={daySales.data?.kpis.find((k) => k.key === "orders")}
            link={link}
            canSetTarget={access.canSetTarget}
            canOpenDecide={canAccessWebModule("decide", access.role)}
            fieldFirst={FIELD_FIRST_ROLES.has(access.role ?? "")}
          />
        )}
      </PageData>
    </CockpitPage>
  );
}
