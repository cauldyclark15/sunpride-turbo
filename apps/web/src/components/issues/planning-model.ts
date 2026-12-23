import type { IssueCard, IssueAttachment } from "./model";
import type { IssueStatus } from "../../lib/issues";
export type Sprint = {
  id: string;
  name: string;
  goal: string;
  description?: string;
  startDate: string;
  endDate: string;
  closedAt: string | null;
};
export type Wave = { id: string; name: string; goal: string; source: string };
export type Planning = {
  today: string;
  issues: IssueCard[];
  sprints: Sprint[];
  waves: Wave[];
  features: { code: string; name: string; waveId: string }[];
  memberships: {
    sprint_id: string;
    issue_id: string;
    wave_id: string | null;
    outcome: string;
    exit_status: IssueStatus | null;
    destination_id: string | null;
  }[];
};
export type SprintReview = {
  id: string;
  result: "pass" | "fail";
  comment: string;
  author: string;
  createdAt: number;
  attachments: IssueAttachment[];
};
export type SprintIssue = IssueCard & {
  proof?: import("./model").IssueProof | null;
  archived?: boolean;
  outcome: "active" | "finished" | "rolled_over" | "removed";
  exitStatus: IssueStatus | null;
  destinationId: string | null;
  reviews: SprintReview[];
};
export type SprintDetail = {
  sprint: Sprint;
  issues: SprintIssue[];
  burnup: { date: string; total: number; done: number }[];
  recordedFrom: string | null;
};

export function progress(issues: { status: IssueStatus }[]) {
  const done = issues.filter((i) => i.status === "completed").length;
  const testing = issues.filter(
    (i) => i.status === "ongoing_test" || i.status === "for_retest",
  ).length;
  const notStarted = issues.filter((i) => i.status === "draft").length;
  return {
    total: issues.length,
    done,
    testing,
    inProgress: issues.length - done - testing - notStarted,
    notStarted,
  };
}
export function daysLeft(sprint: Sprint, today: string) {
  return Math.max(
    0,
    Math.round((Date.parse(sprint.endDate) - Date.parse(today)) / 86400000) + 1,
  );
}
export function reviewCsv(detail: SprintDetail) {
  const cell = (value: unknown) => {
    const s = String(value ?? "");
    return `"${(/^[\s]*[=+@-]/.test(s) ? "'" + s : s).replaceAll('"', '""')}"`;
  };
  return (
    "\uFEFF" +
    [
      [
        "Sprint",
        "Issue",
        "Title",
        "Result",
        "Steps followed and result",
        "Checked by",
        "Proof",
        "Outcome",
      ],
      ...detail.issues.map((i) => {
        const r = i.reviews[0];
        return [
          detail.sprint.name,
          i.key,
          i.title,
          r?.result ?? "Not checked",
          r?.comment ?? "",
          r?.author ?? "",
          r?.attachments
            .map((a) => a.url ?? `${a.fileName} (unavailable)`)
            .join("; ") ?? "",
          i.outcome,
        ];
      }),
    ]
      .map((row) => row.map(cell).join(","))
      .join("\r\n") +
    "\r\n"
  );
}
export function issueShortcut(
  event: {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    repeat: boolean;
    defaultPrevented: boolean;
  },
  editing: boolean,
  canWrite: boolean,
) {
  if (
    editing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.repeat ||
    event.defaultPrevented
  )
    return null;
  if (event.key === "/") return "search";
  if (event.key.toLowerCase() === "c" && canWrite) return "create";
  return null;
}
