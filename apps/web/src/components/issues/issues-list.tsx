"use client";
import { DataTable } from "../list-page/data-table";
import { formatDateTime } from "../../lib/format";
import { ISSUE_STATUS_LABELS } from "../../lib/issues";
import type { IssueCard } from "./issue-access";
import { IssuePriorityPill, IssueStatusPill } from "./issue-pills";
import { IssueTimestamp } from "./issue-timestamp";
import { IssueTestSigns } from "./issue-test-signs";

export function IssuesList({ issues }: { issues: IssueCard[] }) {
  return (
    <section
      aria-label="Issue list"
      className="min-w-0 rounded-2xl border border-border bg-surface"
    >
      <DataTable
        id="issues"
        noun="issue"
        rows={issues.map((issue) => ({ ...issue, id: issue._id }))}
        rowHref={(issue) => `/issues/${issue.number}`}
        columns={[
          {
            key: "title",
            label: "Issue",
            primary: true,
            render: (issue) => issue.title,
          },
          { key: "key", label: "Number", render: (issue) => issue.key },
          {
            key: "test",
            label: "How to test",
            text: (issue) =>
              [
                issue.hasTestSteps && "Guide",
                issue.screenshotCount && `Screenshots ${issue.screenshotCount}`,
                issue.recordingCount && `Recording ${issue.recordingCount}`,
                issue.fileCount && `Files ${issue.fileCount}`,
              ]
                .filter(Boolean)
                .join(", ") || "No guide yet",
            render: (issue) => <IssueTestSigns issue={issue} />,
          },
          {
            key: "area",
            label: "Area",
            filter: true,
            render: (issue) => issue.area,
          },
          {
            key: "status",
            label: "Status",
            filter: true,
            text: (issue) => ISSUE_STATUS_LABELS[issue.status],
            render: (issue) => <IssueStatusPill status={issue.status} />,
          },
          {
            key: "priority",
            label: "Priority",
            filter: true,
            text: (issue) =>
              issue.priority.charAt(0).toUpperCase() + issue.priority.slice(1),
            render: (issue) => <IssuePriorityPill priority={issue.priority} />,
          },
          {
            key: "assignee",
            label: "Assignee",
            filter: true,
            render: (issue) => issue.assigneeName ?? "Unassigned",
          },
          {
            key: "updated",
            label: "Updated",
            sortValue: (issue) => issue.updatedAt,
            text: (issue) => formatDateTime(issue.updatedAt),
            render: (issue) => <IssueTimestamp value={issue.updatedAt} />,
          },
        ]}
      />
    </section>
  );
}
