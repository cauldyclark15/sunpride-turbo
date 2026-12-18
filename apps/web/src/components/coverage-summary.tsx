"use client";
import { Card, CompactQueueRow, WorkspaceIcon } from "@sunpride/ui";
import { NumberOverview, PlanDoneChart, rowActionClass } from "./page-visuals";
import { apiFetch, useApi, useLive } from "../lib/api";
import type { CoverageResponse } from "./cockpit/types";
import { api, type Summary, type Review } from "./coverage-model";
import { useCoverageQuery } from "./coverage-data";
import { coverageStatusLabel } from "../lib/coverage-view-model";
import { deadlineDate, deadlineStateLabel } from "../lib/mcp-deadlines";
import { formatDate } from "./cockpit/format";
import { countOf } from "../lib/format";
import { ListPage, PAGE_SIZE } from "./list-page/list-page";

/** `Oct 2026` for a `YYYY-MM` month. */
export function monthLabel(month: string) {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return month;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(Date.UTC(Number(m[1]), Number(m[2]) - 1, 15));
}
type Person = Summary["rows"][number];
export const planStatus = (row: Pick<Person, "status">) =>
  row.status === "not_started"
    ? "Not started"
    : coverageStatusLabel(row.status);
/** The one row button: Add plan for nobody's plan yet, Review when it waits on me, else Edit/Open. */
export function planAction(
  row: Pick<Person, "status" | "awaitsMyApproval">,
  canPlan: boolean,
) {
  if (row.status === "not_started") return canPlan ? "Add plan" : null;
  if (row.awaitsMyApproval) return "Review";
  return canPlan ? "Edit" : "Open";
}

/** Coverage plans: one row per person for the month (search · status chips · pages). */
export function CoveragePlansListView({
  data,
  canPlan = false,
  q,
  status,
  page,
  onSearch,
  onFilter,
  onPage,
  onOpen,
  onAdd,
  progress,
}: {
  data: Summary;
  progress?: CoverageResponse;
  canPlan?: boolean;
  q: string;
  status: string | null;
  page: number;
  onSearch: (q: string) => void;
  onFilter: (status: string | null) => void;
  onPage: (page: number) => void;
  onOpen: (person: Person) => void;
  onAdd?: () => void;
}) {
  const needle = q.trim().toLowerCase();
  const hits = data.rows.filter(
    (r) =>
      (!status || r.status === status) &&
      (!needle || r.name.toLowerCase().includes(needle)),
  );
  return (
    <div className="grid gap-4">
      {!data.rows.length && (
        <p className="text-sm text-muted">Assign people in Setup</p>
      )}
      <NumberOverview
        label="Plan summary"
        tiles={[
          {
            label: "People",
            value: String(data.target),
            detail: monthLabel(data.month),
          },
          {
            label: "Ready",
            value: String(data.ready),
            detail: `${data.ready - data.priorReady > 0 ? "+" : ""}${data.ready - data.priorReady} vs prior month`,
          },
          { label: "Waiting on me", value: String(data.awaitingMine) },
          { label: "Overdue", value: String(data.lateCount) },
        ]}
        chart={{
          label: "Plans by status · whole month",
          data: Object.entries(data.counts).map(([status, value]) => ({
            label: planStatus({ status }),
            value,
          })),
        }}
      >
        {progress && <PlanDoneChart rows={progress.rows} flat />}
      </NumberOverview>
      <ListPage<Person>
        noun={{ one: "plan", many: "plans" }}
        rows={hits.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)}
        total={hits.length}
        page={page}
        onPage={onPage}
        q={q}
        onSearch={onSearch}
        searchPlaceholder="Search by person"
        onAdd={canPlan && onAdd ? () => onAdd() : undefined}
        filters={Object.entries(data.counts).map(([id, count]) => ({
          id,
          label: planStatus({ status: id }),
          count,
        }))}
        filter={status}
        onFilter={onFilter}
        rowKey={(r) => `${r.name}·${data.rows.indexOf(r)}`}
        compactRow={(r) => {
          const calls = progress?.rows.find((p) => p.key === r.profileId);
          const action = planAction(r, canPlan);
          return (
            <div className="min-w-0">
              <CompactQueueRow
                name={r.name}
                meta={deadlineStateLabel(r.state).label}
                amount={
                  calls ? `${calls.visited} / ${calls.planned} visits` : "—"
                }
                age={planStatus(r)}
                action={
                  action ? (
                    <button
                      type="button"
                      className={rowActionClass}
                      onClick={() => onOpen(r)}
                    >
                      {action}
                    </button>
                  ) : (
                    <span className="text-[12px] text-muted">No plan</span>
                  )
                }
              />
            </div>
          );
        }}
        columns={[
          {
            key: "name",
            label: "Person",
            primary: true,
            render: (r) => r.name,
            text: (r) => r.name,
          },
          {
            key: "status",
            label: "Plan",
            render: (r) =>
              `${planStatus(r)}${r.version ? ` · v${r.version}` : ""}`,
            text: (r) => planStatus(r),
          },
          {
            key: "deadline",
            label: "Deadline",
            render: (r) =>
              `${deadlineStateLabel(r.state).label}${r.submittedLate ? " · late" : ""}`,
            text: (r) => deadlineStateLabel(r.state).label,
          },
          {
            key: "action",
            label: "",
            align: "right",
            render: (r) => {
              const label = planAction(r, canPlan);
              return label ? (
                <button
                  type="button"
                  className="h-10 rounded-[10px] border border-border px-3 text-sm font-medium"
                  onClick={() => onOpen(r)}
                >
                  {label}
                </button>
              ) : null;
            },
          },
        ]}
      />
    </div>
  );
}

export function CoveragePlansList({
  month,
  ...rest
}: Omit<Parameters<typeof CoveragePlansListView>[0], "data" | "canPlan"> & {
  month: string;
}) {
  const result = useCoverageQuery(api.coverage.summary, { month });
  const to = new Date(
    Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0),
  )
    .toISOString()
    .slice(0, 10);
  const query = { from: `${month}-01`, to, groupBy: "agent" };
  const permissions = useCoverageQuery(
    api.lib.capabilities.currentPermissions,
    {},
  );
  const progress = useApi<CoverageResponse>(
    result && permissions?.capabilities.includes("report.read")
      ? ["coverage-progress", query]
      : null,
    ({ signal }) => apiFetch("/api/v1/analytics/coverage", { query, signal }),
  );
  useLive("analytics", [["coverage-progress"]]);
  return result ? (
    <CoveragePlansListView
      data={result}
      progress={progress.error ? undefined : progress.data}
      canPlan={permissions?.capabilities.includes("mcp.plan") ?? false}
      {...rest}
    />
  ) : (
    <p>Loading plans…</p>
  );
}

export function CoverageSummaryView({
  data,
}: {
  data: Summary;
  canPlan?: boolean;
  onOpen?: (person: Person) => void;
}) {
  return (
    <div className="grid gap-4">
      <Card label="Coverage commitments" icon={<WorkspaceIcon name="field" />}>
        <p className="text-lg">
          {data.ready} of {data.target} people ready for{" "}
          {monthLabel(data.month)}
        </p>
        <p className="text-sm text-muted">
          Prior month: {data.priorReady} ready in {monthLabel(data.priorMonth)}.
        </p>
        <p className="text-sm">
          {data.awaitingMine} waiting for my approval · {data.lateCount} overdue
        </p>
        <p className="text-sm text-muted">
          Submit {deadlineDate(data.deadlines.submissionOpensDate)}–
          {deadlineDate(data.deadlines.submissionDueDate)}. Approve by{" "}
          {deadlineDate(data.deadlines.approvalDueDate)}.
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
          {Object.entries(data.counts).map(([status, count]) => (
            <div key={status}>
              <dt className="text-xs text-muted">
                {status === "not_started"
                  ? "Not started"
                  : coverageStatusLabel(status)}
              </dt>
              <dd className="text-2xl tabular-nums">{count}</dd>
            </div>
          ))}
        </dl>
      </Card>
      <Card
        label="Approval readiness trend"
        icon={<WorkspaceIcon name="field" />}
      >
        <ul aria-label="Monthly readiness trend" className="grid gap-2">
          {data.trend.map((point) => (
            <li
              key={point.month}
              className="grid grid-cols-[80px_1fr_70px] gap-3 text-sm"
            >
              <span>{monthLabel(point.month)}</span>
              <meter
                className="w-full"
                min={0}
                max={Math.max(point.target, 1)}
                value={point.ready}
              />
              <span>
                {point.ready}/{point.target}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
export function CoverageSummary({ month }: { month: string }) {
  const result = useCoverageQuery(api.coverage.summary, { month });
  return result ? (
    <CoverageSummaryView data={result} />
  ) : (
    <p>Loading coverage summary…</p>
  );
}
export function CoverageStandardsReview({ review }: { review: Review }) {
  return (
    <section
      aria-label="Plan versus standard"
      className="grid gap-3 rounded-xl border border-border p-4"
    >
      <h3 className="font-semibold">Plan versus standard</h3>
      <p>
        {countOf(review.planned, "planned call")} · {review.visited} visited ·{" "}
        {review.productive} verified productive
      </p>
      <p className="text-sm text-muted">
        {review.standardSource
          ? "Uses the office's visit standard for this position."
          : "No position standard configured — calls target is unknown, not zero."}{" "}
        Activity figures are received evidence, not proof an unsynced phone did
        nothing.
      </p>
      <details open>
        <summary>Calls per day</summary>
        <ul className="grid gap-1 text-sm">
          {review.daily.map((d) => (
            <li key={d.date}>
              {formatDate(d.date)}: {countOf(d.calls, "call")} /{" "}
              {d.target === null ? "no selling target" : `${d.target} standard`}
              {d.target !== null && d.calls < d.target
                ? " · below standard"
                : ""}
            </li>
          ))}
        </ul>
      </details>
      <div>
        <h4>Stores per route</h4>
        <ul>
          {review.routes.map((r) => (
            <li key={r.code}>
              {r.code} · {r.stores} stores
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h4>Frequency gaps</h4>
        {review.frequencyGaps.length ? (
          <ul>
            {review.frequencyGaps.map((r) => (
              <li key={r.outletId}>
                {r.name}: {r.planned} planned / {r.expected} required visits
              </li>
            ))}
          </ul>
        ) : (
          <p>No frequency gaps.</p>
        )}
        <p className="text-xs text-muted">
          Customer visit requirements are set by the office. Complete all
          required visits and correct their spacing before submitting or
          approving.
        </p>
      </div>
    </section>
  );
}
