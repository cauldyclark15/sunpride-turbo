"use client";

import Link from "next/link";
import { NumberTile } from "@sunpride/ui";
import { PlanDoneChart, ShortRow, rowActionClass } from "../../page-visuals";
import { useEffect } from "react";
import { AvailabilityPanel, PolicyPanel } from "./tower";
import dynamic from "next/dynamic";
const PjpAdherencePanel = dynamic(() =>
  import("../../pjp-adherence").then((m) => m.PjpAdherencePanel),
);
import { csvHref, useAnalytics } from "../api";
import {
  formatCount,
  formatKpiValue,
  formatDate,
  formatMinutes,
  formatPct,
  formatPhp,
  formatTime,
} from "../format";
import {
  CockpitPage,
  DrillTable,
  EmptyState,
  KpiGrid,
  PageData,
  Panel,
  PeriodScopeBar,
  StatusChip,
  TrendChart,
  type DrillColumn,
} from "../kit";
import { manilaToday } from "../period";
import type {
  AgentDayResponse,
  CoverageResponse,
  CoverageRow,
  TimelineKind,
} from "../types";
import { buttonClass, Segmented, usePageQuery } from "./shared";
import { AvailabilityCoverage } from "../../availability/coverage";

function heatClass(pct: number | null | undefined) {
  if (pct === null || pct === undefined)
    return "border border-dashed border-[#a1a1aa] bg-transparent";
  if (pct >= 90) return "bg-[#18181b]";
  if (pct >= 80) return "bg-[#52525b]";
  if (pct >= 70) return "bg-[#d97706]";
  return "bg-[#c8102e]";
}

/** Weekly MCP compliance as a strip of squares: darker is better, red is under 70%. */
export function HeatStrip({
  weeks,
  values,
}: {
  weeks: CoverageResponse["weeks"];
  values: Array<number | null>;
}) {
  return (
    <span className="inline-flex gap-1" aria-label="Weekly compliance">
      {weeks.map((week, i) => {
        const v = values[i] ?? null;
        return (
          <span
            key={week.weekStart}
            title={`Week of ${formatDate(week.weekStart)}: ${v === null ? "no plan" : formatPct(v)}`}
            className={`inline-block size-4 rounded-[3px] ${heatClass(v)}`}
          >
            <span className="sr-only">
              {formatDate(week.weekStart)}{" "}
              {v === null ? "no plan" : formatPct(v)}
            </span>
          </span>
        );
      })}
    </span>
  );
}

export function coverageColumns(
  data: CoverageResponse,
  groupBy: "agent" | "territory",
): DrillColumn<CoverageRow>[] {
  return [
    {
      key: "label",
      label: groupBy === "agent" ? "Person" : "Territory",
      render: (r) => r.label,
      sort: (r) => r.label,
    },
    {
      key: "compliance",
      label: "Compliance",
      align: "right",
      render: (r) => formatPct(r.compliancePct),
      sort: (r) => r.compliancePct,
    },
    {
      key: "weekly",
      label: "Weeks",
      render: (r) => <HeatStrip weeks={data.weeks} values={r.weekly} />,
    },
    {
      key: "stops",
      label: "Visited of planned",
      align: "right",
      wrap: true,
      render: (r) => (
        <span className="flex flex-col items-end">
          <span>
            {formatCount(r.visited)} / {formatCount(r.planned)}
          </span>
          {r.missed || r.offPlan ? (
            <span className="text-[12px] text-muted">
              {r.missed ? (
                <span className="text-[#a15c07]">
                  {formatCount(r.missed)} missed
                </span>
              ) : null}
              {r.missed && r.offPlan ? " · " : null}
              {r.offPlan ? `${formatCount(r.offPlan)} off plan` : null}
            </span>
          ) : null}
        </span>
      ),
      sort: (r) => r.missed,
    },
    {
      key: "productive",
      label: "Productive calls",
      align: "right",
      render: (r) => (
        <span title="Governed by the definition snapshotted for each visit, not just an order">
          {formatCount(r.productive)} · {formatPct(r.productiveRatePct ?? null)}
        </span>
      ),
      sort: (r) => r.productiveRatePct ?? null,
    },
    {
      key: "strike",
      label: "Order strike rate",
      align: "right",
      render: (r) => (
        <span className="flex flex-col items-end">
          <span>{formatPct(r.strikeRatePct)}</span>
          <span className="text-[12px] text-muted">
            {r.linesPerCall === null
              ? "—"
              : `${formatCount(r.linesPerCall)} lines / call`}
          </span>
        </span>
      ),
      sort: (r) => r.strikeRatePct,
    },
    {
      key: "productiveCall",
      label: "Productive calls",
      align: "right",
      render: (r) => formatPct(r.productiveCallPct ?? null),
      sort: (r) => r.productiveCallPct ?? null,
    },
    {
      key: "dwell",
      label: "Time in store",
      align: "right",
      render: (r) => formatMinutes(r.dwellMin ?? null),
      sort: (r) => r.dwellMin ?? null,
    },
    {
      key: "drop",
      label: "Average drop",
      align: "right",
      render: (r) => formatPhp(r.dropSize ?? null),
      sort: (r) => r.dropSize ?? null,
    },
    {
      key: "rank",
      label: "Conversion rank",
      align: "right",
      render: (r) => r.rank ?? "—",
      sort: (r) => r.rank ?? null,
    },
    {
      key: "gained",
      label: "Stocking points gained",
      align: "right",
      render: (r) => formatCount(r.distributionGained ?? null),
      sort: (r) => r.distributionGained ?? null,
    },
    {
      key: "tim",
      label: "Day in market",
      align: "right",
      render: (r) => (
        <span>
          {formatTime(r.firstCallAt)} <span className="text-muted">·</span>{" "}
          {formatMinutes(r.timeInMarketMin)}
        </span>
      ),
      sort: (r) => r.timeInMarketMin,
    },
    {
      key: "ww",
      label: "Work-With",
      align: "right",
      render: (r) => (
        <span
          className={
            r.workWith.required !== null &&
            r.workWith.done < r.workWith.required
              ? "text-[#a15c07]"
              : ""
          }
        >
          {r.workWith.required == null
            ? `${r.workWith.done} recorded · no minimum`
            : `${r.workWith.done} of ${r.workWith.required}`}
        </span>
      ),
      sort: (r) => r.workWith.done / Math.max(1, r.workWith.required ?? 0),
    },
    {
      key: "status",
      label: "Status",
      render: (r) => <StatusChip status={r.status} />,
      sort: (r) => ({ behind: 0, watch: 1, ok: 2, unknown: 3 })[r.status],
    },
  ];
}

export function CoverageView({
  data,
  groupBy,
  csv,
  link = (href) => href,
  onGroupBy,
}: {
  data: CoverageResponse;
  groupBy: "agent" | "territory";
  csv: string;
  link?: (href: string) => string;
  onGroupBy?: (g: "agent" | "territory") => void;
}) {
  const day = data.period.to > manilaToday() ? manilaToday() : data.period.to;
  return (
    <div className="grid gap-4">
      <dl
        aria-label="Coverage numbers"
        className="grid grid-cols-2 divide-x divide-separator rounded-2xl border border-border bg-surface sm:grid-cols-4"
      >
        {data.kpis.slice(0, 4).map((kpi) => (
          <NumberTile
            key={kpi.key}
            label={kpi.label}
            value={formatKpiValue(kpi)}
            detail={
              kpi.deltaPct === null
                ? undefined
                : `${kpi.deltaPct > 0 ? "+" : ""}${kpi.deltaPct.toFixed(1)}% vs prior`
            }
          />
        ))}
      </dl>
      <PlanDoneChart rows={data.rows} />
      <details className="rounded-xl border border-border p-4">
        <summary className="cursor-pointer text-[13px] font-medium">
          More measures
        </summary>
        <KpiGrid kpis={data.kpis} />
        {data.availability && <AvailabilityCoverage data={data.availability} />}
        {data.productivityTrend ? (
          <Panel
            title="Conversion and productive calls"
            question="Ordering is one outcome; useful non-selling work is a separate measure."
          >
            <TrendChart
              label="Weekly call productivity"
              unit="pct"
              dates={data.productivityTrend.map((r) => r.date)}
              series={[
                {
                  key: "strike",
                  label: "Order conversion",
                  kind: "line",
                  values: data.productivityTrend.map((r) => r.strikeRatePct),
                },
                {
                  key: "productive",
                  label: "Productive calls",
                  kind: "prior",
                  values: data.productivityTrend.map(
                    (r) => r.productiveCallPct,
                  ),
                },
              ]}
            />
          </Panel>
        ) : null}
      </details>
      <Panel
        csvHref={csv}
        title={
          groupBy === "agent"
            ? "Each person against the plan"
            : "Each territory against the plan"
        }
        question="Plan vs done"
        flush
        actions={
          <Segmented
            label="Group by"
            value={groupBy}
            options={[
              { id: "agent", label: "People" },
              { id: "territory", label: "Territories" },
            ]}
            onChange={(g) => onGroupBy?.(g)}
          />
        }
      >
        <ul className="divide-y divide-separator">
          {[...data.rows]
            .sort((a, b) => (a.compliancePct ?? -1) - (b.compliancePct ?? -1))
            .map((r) => (
              <li key={r.key}>
                <ShortRow
                  name={r.label}
                  meta={`${formatCount(r.missed)} missed · ${formatCount(r.offPlan)} off plan`}
                  amount={`${formatCount(r.visited)} / ${formatCount(r.planned)} visits`}
                  status={
                    r.status === "ok"
                      ? "On track"
                      : r.status === "unknown"
                        ? "Unknown"
                        : r.status === "behind"
                          ? "Behind"
                          : "Watch"
                  }
                >
                  <dl className="grid gap-3 sm:grid-cols-3">
                    {coverageColumns(data, groupBy).map((c, i) => (
                      <div key={`${c.key}-${i}`}>
                        <dt className="text-muted">{c.label}</dt>
                        <dd>{c.render(r)}</dd>
                      </div>
                    ))}
                  </dl>
                  {groupBy === "agent" && (
                    <Link
                      className={`${rowActionClass} w-fit`}
                      href={link(
                        `/coverage-people/agent?profileId=${encodeURIComponent(r.key)}&date=${day}`,
                      )}
                    >
                      Open day
                    </Link>
                  )}
                </ShortRow>
              </li>
            ))}
        </ul>
        {!data.rows.length && (
          <p className="p-4 text-sm text-muted">No visits planned yet</p>
        )}
        <details className="p-4">
          <summary className="cursor-pointer text-[13px] font-medium">
            All figures
          </summary>
          <DrillTable
            label="MCP compliance"
            columns={coverageColumns(data, groupBy)}
            rows={data.rows}
            rowKey={(r) => r.key}
            rowHref={
              groupBy === "agent"
                ? (r) =>
                    link(
                      `/coverage-people/agent?profileId=${encodeURIComponent(r.key)}&date=${day}`,
                    )
                : undefined
            }
            initialSort={{ key: "compliance", dir: "asc" }}
            empty={
              <EmptyState
                variant="setup"
                title="No approved MCP in this period"
                action={{
                  label: "Open coverage plans",
                  href: link("/sales-force"),
                }}
              >
                Compliance is measured against an approved monthly coverage
                plan.
              </EmptyState>
            }
          />
          <p className="px-4 pb-3 pt-2 text-[12px] text-muted sm:px-5">
            Weeks:{" "}
            <span className="inline-block size-2.5 rounded-[2px] bg-[#18181b]" />{" "}
            90% and up ·{" "}
            <span className="inline-block size-2.5 rounded-[2px] bg-[#52525b]" />{" "}
            80–89% ·{" "}
            <span className="inline-block size-2.5 rounded-[2px] bg-[#d97706]" />{" "}
            70–79% ·{" "}
            <span className="inline-block size-2.5 rounded-[2px] bg-[#c8102e]" />{" "}
            under 70% ·{" "}
            <span className="inline-block size-2.5 rounded-[2px] border border-dashed border-[#a1a1aa]" />{" "}
            no plan
          </p>
        </details>
      </Panel>
    </div>
  );
}

/** SP-0175: Coverage & people opens on "This week" when the link names no period. */
export function needsDefaultPeriod(params: URLSearchParams) {
  return !params.get("from") && !params.get("to") && !params.get("period");
}

export function CoveragePage() {
  const { query, params, link, set } = usePageQuery(["groupBy"]);
  const groupBy = params.get("groupBy") === "territory" ? "territory" : "agent";
  const full = { ...query, groupBy };
  const defaulting = needsDefaultPeriod(params);
  useEffect(() => {
    if (defaulting) set({ period: "week" }, { replace: true });
  }, [defaulting, set]);
  const result = useAnalytics("coverage", defaulting ? null : full);
  return (
    <div className="text-foreground">
      <CockpitPage
        title="Coverage & people"
        question="Did my people do the plan?"
        header={result.data}
        bar={
          <div className="[&_input]:text-foreground [&_select]:text-foreground">
            <PeriodScopeBar scopeLabel={result.data?.scope.label} />
          </div>
        }
      >
        <PageData result={result} label="coverage figures">
          {(data) => (
            <CoverageView
              data={data}
              groupBy={groupBy}
              csv={csvHref("coverage", full)}
              link={link}
              onGroupBy={(g) => set({ groupBy: g === "agent" ? null : g })}
            />
          )}
        </PageData>
        <details className="rounded-xl border border-border p-4">
          <summary className="cursor-pointer text-[13px] font-medium">
            Journey plans & availability
          </summary>
          <PjpAdherencePanel
            asOf={query.to}
            unitId={query.unitId}
            channel={query.channel}
          />
          <AvailabilityPanel query={query} />
          <PolicyPanel unitId={result.data?.scope.unitId ?? null} />
        </details>
      </CockpitPage>
    </div>
  );
}

// ---------- agent day ----------

const KIND_TEXT: Record<TimelineKind, string> = {
  check_in: "Checked in",
  check_out: "Checked out",
  order: "Order",
  collection: "Collection",
  activity: "Activity",
  gap: "Gap",
  day_start: "Day started",
  day_end: "Day ended",
};

/** Static SVG of the day's GPS trail; no map tiles, so it works offline and prints. */
export function TrailMap({ trail }: { trail: AgentDayResponse["trail"] }) {
  if (trail.length < 2)
    return (
      <EmptyState variant="unknown" title="No location trail">
        The phone sent fewer than two positions for this day.
      </EmptyState>
    );
  const lats = trail.map((p) => p.lat);
  const lngs = trail.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const span = Math.max(maxLat - minLat, maxLng - minLng, 0.002);
  const size = 260;
  const pad = 18;
  const px = (lng: number) => pad + ((lng - minLng) / span) * (size - pad * 2);
  const py = (lat: number) =>
    size - pad - ((lat - minLat) / span) * (size - pad * 2);
  const path = trail
    .map(
      (p, i) =>
        `${i ? "L" : "M"}${px(p.lng).toFixed(1)},${py(p.lat).toFixed(1)}`,
    )
    .join("");
  const first = trail[0]!;
  const last = trail[trail.length - 1]!;
  return (
    <figure className="m-0">
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="aspect-square w-full max-w-[320px] rounded-xl border border-border bg-[repeating-linear-gradient(0deg,#f4f4f5_0_1px,transparent_1px_26px),repeating-linear-gradient(90deg,#f4f4f5_0_1px,transparent_1px_26px)]"
        aria-label="Location trail"
      >
        <path
          d={path}
          fill="none"
          stroke="#18181b"
          strokeWidth={2}
          strokeLinejoin="round"
        />
        {trail.map((p) => (
          <circle
            key={p.at}
            cx={px(p.lng)}
            cy={py(p.lat)}
            r={2.5}
            fill="#fff"
            stroke="#18181b"
            strokeWidth={1.25}
          />
        ))}
        <circle cx={px(first.lng)} cy={py(first.lat)} r={5} fill="#2e9d59" />
        <circle cx={px(last.lng)} cy={py(last.lat)} r={5} fill="#c8102e" />
      </svg>
      <figcaption className="mt-2 text-[12px] text-muted">
        {/* SP-0175: these are phone positions, not stops; sample positions are excluded. */}
        <span className="text-[#1f7a43]">●</span> first position{" "}
        {formatTime(first.at)} · <span className="text-[#b4101f]">●</span> last
        position {formatTime(last.at)}
      </figcaption>
    </figure>
  );
}

export function AgentDayView({
  data,
  link = (href) => href,
}: {
  data: AgentDayResponse;
  link?: (href: string) => string;
}) {
  const s = data.summary;
  const facts: Array<[string, string]> = [
    ["Stops", `${formatCount(s.visited)} of ${formatCount(s.planned)} planned`],
    [
      "Productive",
      `${formatCount(s.productive)} (${formatPct(s.visited ? Math.round((s.productive / s.visited) * 1000) / 10 : null)})`,
    ],
    ["Sales", formatPhp(s.sales)],
    ["First call", formatTime(s.firstCallAt)],
    ["Last call", formatTime(s.lastCallAt)],
    ["Distance", s.distanceKm === null ? "—" : `${s.distanceKm} km`],
  ];
  return (
    <div className="grid gap-4">
      <section className="rounded-2xl border border-border bg-surface px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold text-foreground">
              {data.person.name}
            </h2>
            <p className="text-[13px] text-muted">
              {[data.person.position, data.person.territory]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {s.status ? (
              <span data-testid="agent-status">
                <StatusChip status={s.status} />
              </span>
            ) : null}
            {s.lastSeenAt !== undefined ? (
              <span className="text-[12px] text-muted">
                {s.lastSeenAt === null
                  ? "Not seen this day"
                  : `Last seen ${formatTime(s.lastSeenAt)}`}
              </span>
            ) : null}
            <Link href={link("/coverage-people")} className={buttonClass}>
              Back to everyone
            </Link>
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt className="text-[12px] text-muted">{label}</dt>
              <dd className="text-[15px] font-semibold tabular-nums text-foreground">
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </section>
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Panel
          title="The day, step by step"
          question="Every check-in, order, collection and gap."
          className="lg:col-span-2"
        >
          {data.timeline.length ? (
            <ol className="relative grid gap-0 border-l border-border pl-4">
              {data.timeline.map((event, i) => (
                <li
                  key={`${event.at}${i}`}
                  data-kind={event.kind}
                  className={`relative py-1.5 ${event.kind === "gap" ? "my-1 rounded-lg bg-[#d97706]/[0.07] px-2" : ""} ${event.kind === "check_in" && i ? "mt-2 border-t border-separator pt-2.5" : ""}`}
                >
                  <span
                    aria-hidden
                    className={`absolute -left-[21px] top-3 size-2.5 rounded-full border-2 border-surface ${
                      event.kind === "gap"
                        ? "bg-[#d97706]"
                        : event.kind === "order"
                          ? "bg-[#18181b]"
                          : event.kind === "collection"
                            ? "bg-[#2e9d59]"
                            : "bg-[#a1a1aa]"
                    }`}
                  />
                  <div className="flex flex-wrap items-baseline gap-x-3 text-[13px]">
                    <span className="w-16 shrink-0 tabular-nums text-muted">
                      {formatTime(event.at)}
                    </span>
                    <span
                      className={`w-24 shrink-0 font-medium ${event.kind === "gap" ? "text-[#a15c07]" : "text-foreground"}`}
                    >
                      {KIND_TEXT[event.kind]}
                    </span>
                    {event.storeLabel ? (
                      event.storeId ? (
                        <Link
                          href={link(
                            `/customers/customer?storeId=${encodeURIComponent(event.storeId)}`,
                          )}
                          className="text-foreground hover:underline"
                        >
                          {event.storeLabel}
                        </Link>
                      ) : (
                        <span>{event.storeLabel}</span>
                      )
                    ) : null}
                    {event.amountCentavos !== null ? (
                      <span className="ml-auto font-semibold tabular-nums text-foreground">
                        {formatPhp(event.amountCentavos)}
                      </span>
                    ) : null}
                    {event.onPlan === false ? (
                      <span className="text-[12px] font-medium text-[#a15c07]">
                        Not on plan
                      </span>
                    ) : null}
                  </div>
                  {event.detail ? (
                    <p className="pl-[76px] text-[12.5px] text-muted">
                      {event.detail}
                    </p>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : (
            <EmptyState variant="zero" title="Nothing recorded this day">
              No check-ins reached the server for {formatDate(data.period.from)}
              .
            </EmptyState>
          )}
        </Panel>
        <div className="grid gap-4">
          <Panel title="Trail" question="Where the phone went.">
            <TrailMap trail={data.trail} />
          </Panel>
          {data.storesAdded ? (
            <Panel
              title="New stores added"
              question="Stores this person added on the phone that day."
              actions={
                <Link
                  href={link(
                    `/customers?addedBy=${encodeURIComponent(data.person.profileId)}&addedOn=${data.period.to}`,
                  )}
                  className={buttonClass}
                >
                  In Customers
                </Link>
              }
            >
              <StoresAddedList stores={data.storesAdded} link={link} />
            </Panel>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const ADDED_STATE: Record<string, string> = {
  waiting: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
  merged: "Merged with an existing store",
};

/** SP-0175 "who added what": the agent's new stores for the day and where each stands. */
export function StoresAddedList({
  stores,
  link = (href) => href,
}: {
  stores: NonNullable<AgentDayResponse["storesAdded"]>;
  link?: (href: string) => string;
}) {
  if (!stores.length)
    return <EmptyState variant="zero" title="No new stores this day" />;
  return (
    <ul className="grid gap-2" data-testid="stores-added">
      {stores.map((store) => (
        <li key={`${store.via}${store.id}`} className="text-[13px]">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="w-16 shrink-0 tabular-nums text-muted">
              {formatTime(store.at)}
            </span>
            {store.state === "waiting" ? (
              <Link
                href={link("/customers?tab=new")}
                className="font-medium text-foreground hover:underline"
              >
                {store.name}
              </Link>
            ) : store.code ? (
              <Link
                href={link(
                  `/customers/customer?storeId=${encodeURIComponent(store.id)}`,
                )}
                className="font-medium text-foreground hover:underline"
              >
                {store.name}
              </Link>
            ) : (
              <span className="font-medium text-foreground">{store.name}</span>
            )}
          </div>
          <p className="pl-[72px] text-[12.5px] text-muted">
            {ADDED_STATE[store.state] ?? store.state}
            {store.code ? ` · ${store.code}` : ""}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function AgentDayPage() {
  const { query, link } = usePageQuery(["profileId", "date"]);
  const result = useAnalytics("agent-day", query.profileId ? query : null);
  return (
    <CockpitPage
      title={
        result.data ? `${result.data.person.name}'s day` : "A person's day"
      }
      question="What did this person do that day?"
      header={result.data}
      bar={
        <PeriodScopeBar
          mode="day"
          showChannel={false}
          scopeLabel={result.data?.scope.label}
        />
      }
    >
      {query.profileId ? (
        <PageData result={result} label="this person's day">
          {(data) => <AgentDayView data={data} link={link} />}
        </PageData>
      ) : (
        <EmptyState
          variant="zero"
          title="Pick a person"
          action={{
            label: "Open Coverage & people",
            href: link("/coverage-people"),
          }}
        >
          Choose someone from the coverage table to see their day.
        </EmptyState>
      )}
    </CockpitPage>
  );
}
