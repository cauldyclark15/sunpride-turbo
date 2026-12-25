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
const reviewColumn = (
  label: string,
  text: (issue: SprintIssue) => string | null | undefined,
) => ({ label, text });
/** Every row of a sprint review, one detail per column. */
export const reviewColumns = (detail: SprintDetail) => [
  reviewColumn("Sprint", () => detail.sprint.name),
  reviewColumn("Issue", (i) => i.key),
  reviewColumn("Title", (i) => i.title),
  reviewColumn("Result", (i) => i.reviews[0]?.result ?? "Not checked"),
  reviewColumn("Steps followed and result", (i) => i.reviews[0]?.comment),
  reviewColumn("Checked by", (i) => i.reviews[0]?.author),
  reviewColumn("Proof", (i) =>
    i.reviews[0]?.attachments
      .map((a) => a.url ?? `${a.fileName} (unavailable)`)
      .join("; "),
  ),
  reviewColumn("Outcome", (i) => i.outcome),
];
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
