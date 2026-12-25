"use client";

import type { EndpointResult } from "../supervision/report-api";

import { Button } from "@heroui/react";
import type { Id } from "../supervision/report-dto";
import {
  Card,
  FormField,
  MetricCard,
  Notice,
  StatusPill,
  UnderlineTabs,
  WorkspaceIcon,
} from "@sunpride/ui";
import { DataTable, type DataColumn } from "../list-page/data-table";
import { ReportFilters } from "../list-page/report-filters";
import {
  useReportCommand,
  useReport,
  useReportSearch,
  replaceReportSearch,
} from "../supervision/report-api";
import { useEffect, useState, type ReactNode } from "react";
import type { ActiveFilter } from "../list-page/table-model";
import {
  activitySummary,
  callStatusMeta,
  completenessMark,
  completenessMeta,
  dayHeader,
  formatMinutes,
  formatPct,
  longDate,
  REPORT_SHORT,
  REPORT_TITLES,
  submissionLine,
  type ReportKind,
} from "../../lib/activity-reports";
import { PanelErrorBoundary } from "../panel-error-boundary";
import { formatTime, manilaToday } from "../supervision/supervision-model";
import { MODE_LABELS, OBJECTIVE_LABELS } from "../supervision/work-with-model";
import { CountSummary, ReportDetails, SummaryStrip } from "../visual-summary";
import { TrendChart } from "../cockpit/kit/trend-chart";
import "./activity-reports-print.css";

export type DayReport = NonNullable<
  EndpointResult<"field_reports.reports.day">
>;
export type CompletenessGrid =
  EndpointResult<"field_reports.reports.completeness">;
type Stop = DayReport["stops"][number] & { id: string };
type WorkWithRow = DayReport["workWith"][number] & { id: string };
type GridPerson = CompletenessGrid["people"][number] & { id: string };

const WEEK = 7;

/** The DAR or ROAR itself: generated figures, stops, Work-With and what was filed. */
export function ReportView({ report }: { report: DayReport }) {
  const s = report.summary;
  const status = completenessMeta(report.status);
  const stops: Stop[] = report.stops.map((stop) => ({ ...stop, id: stop.key }));
  const stopColumns: DataColumn<Stop>[] = [
    {
      key: "seq",
      label: "#",
      align: "right",
      render: (stop) => (
        <span className="font-mono text-[13px]">{stop.sequence ?? "—"}</span>
      ),
    },
    {
      key: "outlet",
      label: "Outlet",
      primary: true,
      render: (stop) => stop.outletName,
    },
    { key: "code", label: "Code", render: (stop) => stop.outletCode },
    {
      key: "route",
      label: "Route",
      filter: true,
      render: (stop) => stop.routeCode ?? "Not set",
    },
    {
      key: "status",
      label: "Call",
      filter: true,
      text: (stop) => callStatusMeta(stop.callStatus).label,
      render: (stop) => {
        const meta = callStatusMeta(stop.callStatus);
        return <StatusPill tone={meta.tone}>{meta.label}</StatusPill>;
      },
    },
    {
      key: "activities",
      label: "Done at the store",
      render: (stop) => (
        <span
          className="truncate text-[13px]"
          title={activitySummary(stop.activityKinds, stop.collections)}
        >
          {activitySummary(stop.activityKinds, stop.collections)}
        </span>
      ),
    },
    {
      key: "in",
      label: "In",
      align: "right",
      render: (stop) => (
        <span className="font-mono text-[13px]">
          {formatTime(stop.checkedInAt)}
        </span>
      ),
    },
    {
      key: "out",
      label: "Out",
      align: "right",
      render: (stop) => (
        <span className="font-mono text-[13px]">
          {formatTime(stop.checkedOutAt)}
        </span>
      ),
    },
    {
      key: "minutes",
      label: "Time",
      align: "right",
      render: (stop) => formatMinutes(stop.callMinutes),
    },
    {
      key: "notes",
      label: "Notes",
      render: (stop) =>
        [stop.reasonCode?.replaceAll("_", " "), ...stop.notes]
          .filter(Boolean)
          .join(" · ") || "—",
    },
  ];
  const workWith: WorkWithRow[] = report.workWith.map((row) => ({
    ...row,
    id: row.sessionId,
  }));
  const workWithColumns: DataColumn<WorkWithRow>[] = [
    { key: "trainee", label: "With", render: (row) => row.traineeName },
    {
      key: "objective",
      label: "Objective",
      render: (row) =>
        OBJECTIVE_LABELS[row.objective as keyof typeof OBJECTIVE_LABELS] ??
        row.objective,
    },
    {
      key: "mode",
      label: "Mode",
      render: (row) =>
        MODE_LABELS[row.mode as keyof typeof MODE_LABELS] ?? row.mode,
    },
    {
      key: "mcp",
      label: "MCP stops",
      align: "right",
      render: (row) =>
        row.mcpPlanned === null ? "—" : `${row.mcpDone ?? 0}/${row.mcpPlanned}`,
    },
    {
      key: "status",
      label: "Status",
      render: (row) => (
        <StatusPill tone={row.status === "completed" ? "success" : "neutral"}>
          {row.status === "completed" ? "Done" : "Open"}
        </StatusPill>
      ),
    },
  ];
  const target = report.standard;
  return (
    <section
      className="field-report-print-view grid min-w-0 gap-4 [&_tbody_td]:whitespace-nowrap"
      aria-label={REPORT_TITLES[report.kind]}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-foreground">
            {REPORT_TITLES[report.kind]}
          </h2>
          <p className="text-[13px] text-muted">
            {[
              report.person.name,
              report.person.employeeCode,
              report.person.positionLabel,
              report.person.unitName,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex items-center gap-2 text-[13px] text-muted">
          <span>{longDate(report.serviceDate)}</span>
          {!report.sellingDay && <span>· not a selling day</span>}
          <StatusPill tone={status.tone}>{status.label}</StatusPill>
        </div>
      </div>
      <SummaryStrip
        label="Activity at a glance"
        tiles={[
          {
            label: "Calls",
            value: String(s.calls),
            detail:
              target?.dailyCallsTarget != null
                ? `Target ${target.dailyCallsTarget}`
                : `${s.plannedDone}/${s.planned} planned stops`,
          },
          {
            label: "Productive",
            value: String(s.productiveCalls),
            detail: formatPct(s.productivePct),
          },
          {
            label: "Not visited",
            value: String(s.notVisited),
            detail: `${s.unplanned} unplanned`,
          },
          report.kind === "dar"
            ? {
                label: "Work-With",
                value: `${s.workWithCompleted}/${s.workWithSessions}`,
                detail: "completed / planned",
              }
            : {
                label: "Field time",
                value: formatMinutes(s.fieldMinutes),
                detail: `${formatTime(s.firstCheckInAt)}–${formatTime(s.lastCheckOutAt)}`,
              },
        ]}
      />
      <CountSummary
        label="Calls against plan"
        data={[
          { label: "Planned stops", value: s.planned },
          { label: "Planned stops done", value: s.plannedDone },
          { label: "Productive calls", value: s.productiveCalls },
        ]}
      />
      <ReportDetails label="Call standards and figures">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Calls"
            value={String(s.calls)}
            detail={
              target?.dailyCallsTarget != null
                ? `target ${target.dailyCallsTarget}`
                : `${s.plannedDone}/${s.planned} planned stops`
            }
          />
          <MetricCard
            label="Productive"
            value={`${s.productiveCalls}`}
            detail={`${formatPct(s.productivePct)}${target?.productiveCallTargetPct != null ? ` · target ${target.productiveCallTargetPct}%` : ""}`}
          />
          <MetricCard
            label="Not visited"
            value={String(s.notVisited)}
            detail={`${s.unplanned} unplanned`}
          />
          {report.kind === "dar" ? (
            <MetricCard
              label="Work-With"
              value={`${s.workWithCompleted}/${s.workWithSessions}`}
              detail="done"
            />
          ) : (
            <MetricCard
              label="Field time"
              value={formatMinutes(s.fieldMinutes)}
              detail={`${formatTime(s.firstCheckInAt)}–${formatTime(s.lastCheckOutAt)}`}
            />
          )}
        </div>
      </ReportDetails>
      {report.kind === "roar" && report.routes.length > 1 && (
        <p className="text-[13px] text-muted">
          {report.routes
            .map(
              (route) =>
                `${route.routeCode ?? "No route"}: ${route.calls} calls, ${formatPct(route.productivePct)} productive`,
            )
            .join(" · ")}
        </p>
      )}
      {report.kind === "dar" && (
        <CountSummary
          label="Work-With completed"
          data={[
            { label: "Sessions", value: s.workWithSessions },
            { label: "Completed", value: s.workWithCompleted },
          ]}
        />
      )}
      {report.kind === "dar" && (
        <Card
          label="Work-With sessions"
          count={workWith.length}
          icon={<WorkspaceIcon name="user" />}
          flush
        >
          <DataTable
            id="day-work-with"
            noun="session"
            rows={workWith}
            columns={workWithColumns}
          />
          {!workWith.length && (
            <p className="p-4 text-[13px] text-muted">None this day</p>
          )}
        </Card>
      )}
      <Card
        label={report.kind === "roar" ? "Route" : "Store calls"}
        count={stops.length}
        icon={<WorkspaceIcon name="field" />}
        flush
      >
        <DataTable
          id="day-stops"
          noun="call"
          rows={stops}
          columns={stopColumns}
        />
        {!stops.length && (
          <p className="p-4 text-[13px] text-muted">No calls this day</p>
        )}
      </Card>
      <Card label="Submission" icon={<WorkspaceIcon name="document" />}>
        {report.submission ? (
          <div className="grid gap-2 text-[13px]">
            <p className="whitespace-pre-wrap text-foreground">
              {report.submission.remarks || "No remarks"}
            </p>
            <p className="text-muted">
              {submissionLine(report)} · filed{" "}
              {formatTime(report.submission.submittedAt)} by{" "}
              {report.submission.submittedByName}
              {report.submission.revision > 1 &&
                ` · first filed ${formatTime(report.submission.firstSubmittedAt)}`}
            </p>
            <p className="text-muted">
              As filed: {report.submission.summary.calls} calls,{" "}
              {report.submission.summary.productiveCalls} productive,{" "}
              {report.submission.summary.notVisited} not visited
              {report.kind === "dar" &&
                `, ${report.submission.summary.workWithCompleted} Work-With done`}
            </p>
          </div>
        ) : (
          <p className="text-[13px] text-muted">
            Not submitted yet · due {formatTime(report.dueAt)}
          </p>
        )}
      </Card>
    </section>
  );
}

/** The filer's remarks box and Submit / Resubmit button. */
export function SubmitPanel({
  report,
  submit,
}: {
  report: DayReport;
  submit: (args: {
    serviceDate: string;
    remarks: string;
  }) => Promise<{ revision: number; late: boolean }>;
}) {
  const [remarks, setRemarks] = useState(report.submission?.remarks ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  if (!report.canSubmit)
    return report.submitBlockedReason ? (
      <p className="text-[13px] text-muted">{report.submitBlockedReason}</p>
    ) : null;
  const send = async () => {
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await submit({
        serviceDate: report.serviceDate,
        remarks,
      });
      setMessage({
        text: result.late
          ? `Filed as revision ${result.revision} · after 10 PM, counted late`
          : `Filed as revision ${result.revision}`,
        error: false,
      });
    } catch (error) {
      setMessage({
        text:
          error instanceof Error
            ? "userMessage" in error
              ? String(error.userMessage)
              : error.message
            : "Could not submit. Try again.",
        error: true,
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid max-w-2xl gap-2 print:hidden">
      <FormField
        label="Remarks"
        hint="Issues, opportunities, reasons for missed stops"
      >
        <textarea
          aria-label="Remarks"
          rows={3}
          maxLength={2000}
          value={remarks}
          onChange={(event) => setRemarks(event.target.value)}
        />
      </FormField>
      <div className="flex items-center gap-3">
        <Button
          variant="primary"
          className="h-10"
          isPending={busy}
          onPress={() => void send()}
        >
          {report.submission
            ? "Resubmit"
            : `Submit ${REPORT_SHORT[report.kind]}`}
        </Button>
        {message && (
          <span
            role={message.error ? "alert" : "status"}
            className={`text-[12px] ${message.error ? "text-danger" : "text-muted"}`}
          >
            {message.text}
          </span>
        )}
      </div>
    </div>
  );
}

const dayCount = (person: GridPerson, ...statuses: string[]) =>
  person.days.filter((day) => statuses.includes(day.status)).length;

/** Per-person, per-day submission grid with totals. */
export function CompletenessView({
  grid,
  selected,
  onSelect,
}: {
  grid: CompletenessGrid;
  selected: { profileId: string; serviceDate: string } | null;
  onSelect: (profileId: Id<"profiles">, serviceDate: string) => void;
}) {
  const people: GridPerson[] = grid.people.map((person) => ({
    ...person,
    id: person.profileId,
  }));
  const last = grid.totals.at(-1);
  const columns: DataColumn<GridPerson>[] = [
    {
      key: "person",
      label: "Person",
      primary: true,
      render: (person) => person.name,
    },
    {
      key: "kind",
      label: "Report",
      filter: true,
      render: (person) => REPORT_SHORT[person.kind as ReportKind],
    },
    {
      key: "position",
      label: "Position",
      filter: true,
      render: (person) => person.positionLabel ?? "Not set",
    },
    {
      key: "code",
      label: "Employee code",
      render: (person) => person.employeeCode ?? "Not set",
    },
    {
      key: "filed",
      label: "Filed",
      sortValue: (person) => dayCount(person, "submitted", "late"),
      render: (person) => dayCount(person, "submitted", "late"),
    },
    {
      key: "late",
      label: "Late",
      sortValue: (person) => dayCount(person, "late"),
      render: (person) => dayCount(person, "late"),
    },
    {
      key: "missing",
      label: "Missing",
      sortValue: (person) => dayCount(person, "missing"),
      render: (person) => dayCount(person, "missing"),
    },
    {
      key: "next",
      label: "Next step",
      filter: true,
      render: (person) =>
        dayCount(person, "missing")
          ? "Follow up missing reports"
          : "Nothing missing",
    },
    ...grid.dates.map((serviceDate, index): DataColumn<GridPerson> => ({
      key: serviceDate,
      label: dayHeader(serviceDate),
      align: "right",
      text: (person) => completenessMeta(person.days[index]!.status).label,
      render: (person) => {
        const day = person.days[index]!;
        const meta = completenessMeta(day.status);
        const active =
          selected?.profileId === person.profileId &&
          selected.serviceDate === serviceDate;
        return (
          <button
            type="button"
            title={`${person.name} · ${longDate(serviceDate)} · ${meta.label}`}
            aria-label={`${person.name} ${serviceDate} ${meta.label}`}
            aria-pressed={active}
            onClick={() => onSelect(person.profileId, serviceDate)}
            className={`inline-grid h-7 min-w-7 place-items-center rounded-md px-1 font-mono text-[13px] ${
              day.status === "missing"
                ? "text-danger"
                : day.status === "late"
                  ? "text-warning"
                  : "text-foreground"
            } ${active ? "ring-1 ring-accent" : ""}`}
          >
            {completenessMark(day.status) || "\u00a0"}
          </button>
        );
      },
    })),
  ];
  return (
    <div className="grid gap-4">
      <SummaryStrip
        label="Team submissions at a glance"
        tiles={[
          {
            label: "Filed",
            value: last
              ? `${last.submitted + last.late}/${last.required}`
              : "—",
            detail: last ? longDate(last.serviceDate) : "No reports yet",
          },
          {
            label: "Late",
            value: last ? String(last.late) : "—",
            detail: "Latest day",
          },
          {
            label: "Missing this week",
            value: String(grid.totals.reduce((n, d) => n + d.missing, 0)),
            detail: `${grid.dates.length} days`,
          },
        ]}
      />
      <div className="rounded-2xl border border-border bg-surface p-4">
        <TrendChart
          label="Reports filed against required"
          dates={grid.totals.map((d) => d.serviceDate)}
          unit="count"
          height={150}
          series={[
            {
              key: "filed",
              label: "Filed",
              kind: "bar",
              values: grid.totals.map((d) => d.submitted + d.late),
            },
            {
              key: "required",
              label: "Required",
              kind: "target",
              values: grid.totals.map((d) => d.required),
            },
          ]}
        />
      </div>
      <ReportDetails label="Submission figures">
        {last && (
          <div className="grid gap-4 sm:grid-cols-3">
            <MetricCard
              label="Filed"
              value={`${last.submitted + last.late}/${last.required}`}
              detail={longDate(last.serviceDate)}
            />
            <MetricCard
              label="Late"
              value={String(last.late)}
              detail="after 10 PM"
            />
            <MetricCard
              label="Missing this week"
              value={String(grid.totals.reduce((n, day) => n + day.missing, 0))}
              detail={`${grid.dates.length} days`}
            />
          </div>
        )}
      </ReportDetails>
      {grid.truncated && (
        <p className="text-[13px] text-muted">
          First {people.length} shown. Pick a branch.
        </p>
      )}
      <Card
        label="DAR / ROAR submissions"
        count={people.length}
        icon={<WorkspaceIcon name="document" />}
        actions={
          <span className="text-[12px] text-muted">
            ✓ on time · L late · ✕ missing · · due
          </span>
        }
        flush
      >
        <DataTable
          id="report-grid"
          truncated={grid.truncated}
          noun="person"
          many="people"
          rows={people}
          columns={columns}
        />
        {!people.length && (
          <p className="p-4 text-[13px] text-muted">
            Nobody here files a DAR or ROAR
          </p>
        )}
      </Card>
    </div>
  );
}

function MyReport({ serviceDate }: { serviceDate: string }) {
  const report = useReport("field_reports.reports.day", { serviceDate });
  const submit = useReportCommand("field_reports.reports.submit");
  if (report === undefined)
    return <p className="text-[13px] text-muted">Loading report…</p>;
  if (report === null)
    return (
      <Notice
        tone="neutral"
        title="No daily report for your position"
        meta="Channel Development Managers and other supervisors file a daily activity report; route salesmen file a route activity report."
      />
    );
  return (
    <div className="grid gap-4">
      <SubmitPanel
        key={`${report.serviceDate}-${report.revisions}`}
        report={report}
        submit={submit}
      />
      <ReportView report={report} />
    </div>
  );
}

function PersonReport({
  profileId,
  serviceDate,
}: {
  profileId: Id<"profiles">;
  serviceDate: string;
}) {
  const report = useReport("field_reports.reports.day", {
    serviceDate,
    profileId,
  });
  if (report === undefined)
    return <p className="text-[13px] text-muted">Loading report…</p>;
  if (report === null)
    return <p className="text-[13px] text-muted">No report for this person</p>;
  return <ReportView report={report} />;
}

function TeamReports({
  endDate,
  dateField,
  dateTags,
}: {
  endDate: string;
  dateField: ReactNode;
  dateTags: ActiveFilter[];
}) {
  const [orgUnitId, setOrgUnitId] = useState<Id<"orgUnits"> | "">("");
  const [kind, setKind] = useState<ReportKind | "">("");
  const [selected, setSelected] = useState<{
    profileId: Id<"profiles">;
    serviceDate: string;
  } | null>(null);
  const grid = useReport("field_reports.reports.completeness", {
    endDate,
    days: WEEK,
    ...(orgUnitId ? { orgUnitId } : {}),
    ...(kind ? { kind } : {}),
  });
  return (
    <div className="grid gap-4">
      <ReportFilters
        active={[
          ...dateTags,
          ...(orgUnitId
            ? [
                {
                  key: "unit",
                  label: `Branch: ${grid?.units.find((u) => u.id === orgUnitId)?.name ?? "Chosen"}`,
                  clear: () => setOrgUnitId(""),
                },
              ]
            : []),
          ...(kind
            ? [
                {
                  key: "kind",
                  label: `Report: ${REPORT_SHORT[kind]} only`,
                  clear: () => setKind(""),
                },
              ]
            : []),
        ]}
        onClear={() => {
          dateTags.forEach((tag) => tag.clear());
          setOrgUnitId("");
          setKind("");
        }}
      >
        {dateField}
        {grid && grid.units.length > 1 && (
          <div className="w-[220px] max-w-full">
            <FormField label="Branch">
              <select
                aria-label="Branch"
                className="h-10 w-full"
                value={orgUnitId}
                onChange={(event) =>
                  setOrgUnitId(event.target.value as Id<"orgUnits"> | "")
                }
              >
                <option value="">All branches</option>
                {grid.units.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.name}
                  </option>
                ))}
              </select>
            </FormField>
          </div>
        )}
        <div className="w-[200px] max-w-full">
          <FormField label="Report">
            <select
              aria-label="Report"
              className="h-10 w-full"
              value={kind}
              onChange={(event) =>
                setKind(event.target.value as ReportKind | "")
              }
            >
              <option value="">DAR and ROAR</option>
              <option value="dar">DAR only</option>
              <option value="roar">ROAR only</option>
            </select>
          </FormField>
        </div>
      </ReportFilters>
      {grid === undefined ? (
        <p className="text-[13px] text-muted">Loading submissions…</p>
      ) : (
        <div className="print:hidden">
          <CompletenessView
            grid={grid}
            selected={selected}
            onSelect={(profileId, serviceDate) =>
              setSelected({ profileId, serviceDate })
            }
          />
        </div>
      )}
      {selected && (
        <PanelErrorBoundary
          key={`${selected.profileId}-${selected.serviceDate}`}
          label="Person report"
        >
          <PersonReport
            profileId={selected.profileId}
            serviceDate={selected.serviceDate}
          />
        </PanelErrorBoundary>
      )}
    </div>
  );
}

type Tab = "mine" | "team";

/** SOP-009: the filer's own DAR/ROAR and the supervisor's submission completeness. */
export function ActivityReportsWorkspace() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const [pickedDate, setServiceDate] = useState(() => manilaToday());
  const kind = useReport("field_reports.reports.myKind", {});
  const permissions = useReport("lib.capabilities.currentPermissions", {});
  const canSupervise = !!permissions?.capabilities.includes("people.read");
  const tabs: [Tab, string][] = [
    ...(kind
      ? ([["mine", `My ${REPORT_SHORT[kind]}`]] as [Tab, string][])
      : []),
    ...(canSupervise
      ? ([["team", "Team submissions"]] as [Tab, string][])
      : []),
  ];
  const [picked, setPicked] = useState<Tab | null>(null);
  const params = new URLSearchParams(useReportSearch());
  const id = params.get("profileId");
  const date = params.get("date");
  const linkedPerson =
    canSupervise && id && /^[a-f0-9-]{36}$/i.test(id) ? id : null;
  const serviceDate =
    date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : pickedDate;
  const tab = tabs.some(([id]) => id === picked) ? picked! : tabs[0]?.[0];
  if (kind === undefined || permissions === undefined)
    return <p className="text-[13px] text-muted">Loading…</p>;
  const pickDate = (value: string) => {
    setServiceDate(value);
    replaceReportSearch({ date: value });
  };
  const dateTags =
    serviceDate !== manilaToday(now)
      ? [
          {
            key: "date",
            label: `Date: ${longDate(serviceDate)}`,
            clear: () => pickDate(manilaToday(now)),
          },
        ]
      : [];
  const dateField = (
    <div className="w-[180px] max-w-full">
      <FormField label={tab === "team" ? "Week ending" : "Date"}>
        <input
          type="date"
          aria-label="Service date"
          className="h-10 w-full"
          value={serviceDate}
          max={manilaToday(now)}
          onChange={(event) => {
            if (event.target.value) pickDate(event.target.value);
          }}
        />
      </FormField>
    </div>
  );
  return (
    <div className="visual-report grid gap-4 text-foreground">
      {tabs.length > 1 && tab && (
        <UnderlineTabs
          items={tabs}
          activeId={tab}
          onChange={(id) => {
            setPicked(id);
            replaceReportSearch({ profileId: null });
          }}
          label="Activity report views"
        />
      )}
      <div className="flex flex-wrap items-start gap-3 print:hidden">
        {(tab !== "team" || linkedPerson) && (
          <ReportFilters active={dateTags}>{dateField}</ReportFilters>
        )}
        <Button
          variant="outline"
          className="h-12"
          onPress={() => window.print()}
        >
          Print / Save PDF
        </Button>
      </div>
      <div role="tabpanel">
        <PanelErrorBoundary
          key={`${tab}-${serviceDate}`}
          label="Activity reports"
        >
          {linkedPerson && canSupervise ? (
            <PersonReport profileId={linkedPerson} serviceDate={serviceDate} />
          ) : tab === "team" ? (
            <TeamReports
              endDate={serviceDate}
              dateField={dateField}
              dateTags={dateTags}
            />
          ) : (
            <MyReport serviceDate={serviceDate} />
          )}
        </PanelErrorBoundary>
      </div>
    </div>
  );
}
