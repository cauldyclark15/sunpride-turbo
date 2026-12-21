import { StatusPill } from "@sunpride/ui";
import {
  ISSUE_STATUS_LABELS,
  ISSUE_STATUS_TONES,
  type IssuePriority,
  type IssueStatus,
} from "../../lib/issues";
export function IssueStatusPill({ status }: { status: IssueStatus }) {
  return (
    <StatusPill tone={ISSUE_STATUS_TONES[status]}>
      {ISSUE_STATUS_LABELS[status]}
    </StatusPill>
  );
}
export function IssuePriorityPill({ priority }: { priority: IssuePriority }) {
  return (
    <StatusPill
      tone={
        priority === "critical"
          ? "danger"
          : priority === "high"
            ? "warning"
            : "neutral"
      }
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        className="mr-1 inline-block size-3.5"
        fill="currentColor"
      >
        {priority === "critical" ? (
          <path d="M7 2h2v8H7zm0 10h2v2H7z" />
        ) : (
          [0, 1, 2].map((n) => (
            <rect
              key={n}
              x={2 + n * 5}
              y={10 - n * 3}
              width="3"
              height={4 + n * 3}
              opacity={
                n < (priority === "high" ? 3 : priority === "medium" ? 2 : 1)
                  ? 1
                  : 0.2
              }
            />
          ))
        )}
      </svg>
      {priority}
    </StatusPill>
  );
}
