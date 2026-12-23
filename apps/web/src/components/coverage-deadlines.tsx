"use client";
import { formatMonth } from "../lib/format";

import { Card, FormField, ListRow, WorkspaceIcon } from "@sunpride/ui";
import { api, type Summary } from "./coverage-model";
import { apiFetch } from "../lib/api";
import { ReportTable } from "./list-page/report-table";
import { coveragePlanColumns, planStatus } from "./coverage-summary";
import { NumberOverview } from "./page-visuals";
import type { Id } from "./coverage-model";
import { useCoverageMutation, useCoverageQuery } from "./coverage-data";
import { useState } from "react";
import { currentManilaDate } from "../lib/coverage-calendar";
import {
  capacityLabel,
  deadlineDate,
  deadlineStateLabel,
  needsSubmissionReminder,
} from "../lib/mcp-deadlines";

const secondaryAction =
  "h-10 rounded-[10px] border border-border bg-surface px-3 text-sm text-foreground";

/** Record, list and end away periods for one MCP approver. */
export function SupervisorAwayPanel({
  profileId,
  label,
}: {
  profileId: Id<"profiles">;
  label: string;
}) {
  const [asOf] = useState(() => Date.now());
  const periods = useCoverageQuery(api.coverage.away.list, { profileId, asOf });
  const record = useCoverageMutation(api.coverage.away.record);
  const end = useCoverageMutation(api.coverage.away.end);
  const [fromDate, setFromDate] = useState(currentManilaDate);
  const [toDate, setToDate] = useState(currentManilaDate);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      setReason("");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? "userMessage" in cause
            ? String(cause.userMessage)
            : cause.message
          : String(cause),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label={label} className="grid gap-3">
      <h3 className="font-semibold">{label}</h3>
      <p className="text-[13px] text-muted">
        While an away period is in effect, the supervisor&apos;s manager
        approves Master Coverage Plans (MCPs) as backup.
      </p>
      <ul className="overflow-hidden rounded-xl border border-border">
        {periods && !periods.length && (
          <li className="px-4 py-3 text-[13px] text-muted">
            No current or upcoming away period.
          </li>
        )}
        {periods?.map((period) => (
          <li key={period._id}>
            <ListRow
              icon={<WorkspaceIcon name="field" />}
              title={`${deadlineDate(manilaDay(period.effectiveFrom))} – ${deadlineDate(manilaDay(period.effectiveTo - 86_400_000))}`}
              meta={period.reason}
              value={
                <button
                  className={secondaryAction}
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => end({ awayId: period._id }))}
                >
                  End
                </button>
              }
            />
          </li>
        ))}
      </ul>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField label="Away from">
          <input
            aria-label="Away from"
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
          />
        </FormField>
        <FormField label="Away until">
          <input
            aria-label="Away until"
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
          />
        </FormField>
        <FormField label="Reason">
          <input
            aria-label="Away reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </FormField>
      </div>
      <button
        className={`${secondaryAction} w-fit`}
        type="button"
        disabled={busy || !fromDate || !toDate}
        onClick={() =>
          void run(() =>
            record({ profileId, fromDate, toDate, reason: reason.trim() }),
          )
        }
      >
        Add away period
      </button>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

function manilaDay(instant: number) {
  return new Date(instant + 8 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * MCP calendar for a month: the submission week, the approval deadline, who still has
 * no submitted MCP (the reminder list) and which approvals are late.
 */
export function CoverageDeadlines({
  localMonth,
  profileId,
  canApprove,
}: {
  localMonth: string;
  profileId: Id<"profiles">;
  canApprove: boolean;
}) {
  const summary = useCoverageQuery(
    api.coverage.summary,
    /^\d{4}-(0[1-9]|1[0-2])$/.test(localMonth) ? { month: localMonth } : "skip",
  );
  const result = summary
    ? { page: summary.rows, deadlines: summary.deadlines, isDone: true }
    : undefined;
  if (!result)
    return (
      <span className="text-[13px] text-muted">Loading MCP deadlines…</span>
    );
  const { deadlines } = result;
  const reminders = result.page.filter((row) =>
    needsSubmissionReminder(row.state),
  );
  const awaiting = result.page.filter(
    (row) =>
      row.state === "awaiting_approval" || row.state === "approval_overdue",
  );
  const approved = result.page.filter(
    (row) => row.state === "approved" || row.state === "approved_late",
  );
  return (
    <div className="grid gap-4">
      <Card
        label={`Master Coverage Plan (MCP) deadlines · ${formatMonth(localMonth)}`}
        icon={<WorkspaceIcon name="field" />}
      >
        <ul className="grid gap-1 text-sm">
          <li>
            Submit between {deadlineDate(deadlines.submissionOpensDate)} and{" "}
            {deadlineDate(deadlines.submissionDueDate)} (last week of the
            previous month).
          </li>
          <li>
            Direct supervisor approves by{" "}
            {deadlineDate(deadlines.approvalDueDate)}; later approvals are shown
            as late.
          </li>
          <li>
            If the supervisor is away, the supervisor&apos;s manager approves as
            backup.
          </li>
        </ul>
      </Card>
      <NumberOverview
        label="Deadline summary"
        chart={{
          label: "Deadline status",
          data: [
            { label: "No submitted MCP", value: reminders.length },
            { label: "Awaiting approval", value: awaiting.length },
            { label: "Approved", value: approved.length },
          ],
        }}
        tiles={[
          { label: "No submitted MCP", value: String(reminders.length) },
          { label: "Awaiting approval", value: String(awaiting.length) },
          { label: "Approved", value: String(approved.length) },
        ]}
      />
      <ReportTable
        id="coverage-deadlines"
        label="Coverage deadlines"
        rows={result.page}
        columns={[
          ...coveragePlanColumns(localMonth),
          {
            key: "capacity",
            label: "Approval type",
            render: (r) =>
              r.approvalCapacity
                ? capacityLabel(r.approvalCapacity)
                : "Not approved",
            text: (r) =>
              r.approvalCapacity
                ? capacityLabel(r.approvalCapacity)
                : "Not approved",
          },
          {
            key: "late",
            label: "Submitted late",
            render: (r) => (r.submittedLate ? "Yes" : "No"),
            text: (r) => (r.submittedLate ? "Yes" : "No"),
            sortValue: (r) => Number(r.submittedLate),
          },
          {
            key: "supervisor",
            label: "Supervisor",
            render: (r) => r.supervisorName ?? "Not recorded",
            text: (r) => r.supervisorName ?? "Not recorded",
          },
          {
            key: "submissionDue",
            label: "Submit by",
            render: () => deadlineDate(deadlines.submissionDueDate),
            text: () => deadlineDate(deadlines.submissionDueDate),
            sortValue: () => deadlines.submissionDueDate,
          },
          {
            key: "approvalDue",
            label: "Approve by",
            render: () => deadlineDate(deadlines.approvalDueDate),
            text: () => deadlineDate(deadlines.approvalDueDate),
            sortValue: () => deadlines.approvalDueDate,
          },
        ]}
        filters={[
          {
            key: "branch",
            label: "Branch",
            text: (r) => r.branch ?? "Not recorded",
          },
          { key: "status", label: "Status", text: planStatus },
          {
            key: "deadline",
            label: "Deadline",
            text: (r) => deadlineStateLabel(r.state).label,
          },
          { key: "person", label: "Salesman", text: (r) => r.name },
        ]}
        rowKey={(r) => r.profileId}
        rowHref={(r) =>
          r.planId
            ? `/sales-force?tab=review&month=${localMonth}&plan=${r.planId}&person=${r.profileId}`
            : null
        }
        scope={localMonth}
        loadRows={async (signal) =>
          (
            await apiFetch<Summary>(api.coverage.summary.path, {
              query: { month: localMonth },
              signal,
            })
          ).rows
        }
      />
      {canApprove && (
        <Card label="Away periods" icon={<WorkspaceIcon name="field" />}>
          <SupervisorAwayPanel profileId={profileId} label="My away periods" />
        </Card>
      )}
    </div>
  );
}
