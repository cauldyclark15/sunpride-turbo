import { formatStatus } from "../../lib/format";
import { activityLabel } from "../../lib/activity-reports";
export type Totals = {
  planned: number;
  visited: number;
  missed: number;
  outstanding: number;
  unplanned: number;
  actualVisits: number;
  plannedActivities: number;
  doneActivities: number;
  followed: number;
  followedPct: number | null;
  visitPct: number | null;
  plannedDays: number;
  visitedDays: number;
  plannedStores: number;
  visitedStores: number;
};
export type ActualVisit = {
  id: string;
  state: string;
  review: string | null;
  completed: boolean;
  checkedInAt: number | null;
  checkedOutAt: number | null;
  reason: string | null;
  activities: string[];
};
export type Stop = {
  key: string;
  profileId: string;
  person: string;
  date: string;
  unitId: string;
  branch: string;
  outletId: string;
  outlet: string;
  outletCode: string;
  territoryId: string | null;
  territory: string;
  territoryType: string | null;
  groupId: string | null;
  group: string;
  route: string;
  planned: boolean;
  planVersion: number | null;
  sequence: number | null;
  visited: boolean;
  completedVisits: number;
  activities: { activityId: string; name: string; done: boolean }[];
  visits: ActualVisit[];
  status: string;
};
export type Day = {
  key: string;
  profileId: string;
  person: string;
  date: string;
  stops: Stop[];
  /** Stops on the day; `stops` is filled only for the requested day or detail=all. */
  stopCount?: number;
  totals: Totals;
};
export type Option = { id: string; name: string };
export type PlanActual = {
  from: string;
  to: string;
  priorFrom: string;
  priorTo: string;
  options: {
    people: Option[];
    branches: Option[];
    territories: Option[];
    groups: Option[];
  };
  summary: Totals;
  prior: Totals;
  salesmen: {
    profileId: string;
    person: string;
    totals: Totals;
    /** The same salesman over the equal period just before. */
    prior: Totals;
  }[];
  /** "all" when every day carries its stops, else the one day key returned in full. */
  detail?: string | null;
  days: Day[];
};
export const percent = (n: number | null) => (n === null ? "No plan" : `${n}%`);
/** Change in percentage points; null when either period had no plan. */
export const pointChange = (now: number | null, before: number | null) =>
  now === null || before === null ? null : Math.round((now - before) * 10) / 10;
/** Words, not signs: a leading "+" is escaped in spreadsheet files. */
export const changeText = (points: number | null) =>
  points === null
    ? "No comparison"
    : points === 0
      ? "No change"
      : `${points > 0 ? "Up" : "Down"} ${Math.abs(points)} points`;
const REASON_LABELS: Record<string, string> = {
  no_sales_due_to_inventory: "No sale: store has enough stock",
};
/** Visit reason codes in plain words. */
export const reasonLabel = (code: string | null) =>
  !code
    ? ""
    : (REASON_LABELS[code] ??
      (/^[a-z]+(_[a-z]+)+$/.test(code) ? formatStatus(code) : code));
/** Territory type / stop status codes in plain words. */
export const codeLabel = (code: string | null) =>
  code
    ? formatStatus(code, {
        location: "Location",
        customer_group: "Customer group",
      })
    : "";
export const actualLabel = (v: ActualVisit) =>
  `${formatStatus(v.state)}${v.review ? ` · ${formatStatus(v.review)}` : ""}`;
export const visitActivitiesLabel = (kinds: readonly string[]) =>
  kinds.map(activityLabel).join(", ");
const time = (at: number | null) =>
  at === null ? "" : new Date(at).toISOString();
/** Full filtered detail, never only the expanded day. RFC 4180 + Excel formula protection. */
export function planActualCsv(data: PlanActual) {
  const rows: unknown[][] = [
    [
      "From",
      "To",
      "Salesman",
      "Date",
      "Branch",
      "Territory",
      "Territory type (current)",
      "Customer group (current)",
      "Route",
      "Store code",
      "Store",
      "Planned",
      "Plan version",
      "Status",
      "Completed visits",
      "Planned activities",
      "Activities done",
      "Activities unfinished",
      "Actual visit states",
      "Other recorded activities",
      "Check in (UTC)",
      "Check out (UTC)",
      "Reasons",
      "Day planned stops",
      "Day completed stops",
      "Day planned activities",
      "Day activities done",
      "Day % followed",
      "Range % followed",
    ],
  ];
  for (const d of data.days)
    for (const s of d.stops)
      rows.push([
        data.from,
        data.to,
        s.person,
        s.date,
        s.branch,
        s.territory,
        codeLabel(s.territoryType),
        s.group,
        s.route,
        s.outletCode,
        s.outlet,
        s.planned ? "Yes" : "No",
        s.planVersion,
        codeLabel(s.status),
        s.completedVisits,
        s.activities.map((a) => a.name).join("; "),
        s.activities
          .filter((a) => a.done)
          .map((a) => a.name)
          .join("; "),
        s.activities
          .filter((a) => !a.done)
          .map((a) => a.name)
          .join("; "),
        s.visits.map(actualLabel).join("; "),
        s.visits
          .flatMap((v) => v.activities)
          .map(activityLabel)
          .join("; "),
        s.visits.map((v) => time(v.checkedInAt)).join("; "),
        s.visits.map((v) => time(v.checkedOutAt)).join("; "),
        s.visits
          .map((v) => reasonLabel(v.reason))
          .filter(Boolean)
          .join("; "),
        d.totals.planned,
        d.totals.visited,
        d.totals.plannedActivities,
        d.totals.doneActivities,
        d.totals.followedPct,
        data.summary.followedPct,
      ]);
  return (
    "\uFEFF" +
    rows
      .map((row) =>
        row
          .map((v) => {
            const text = String(v ?? "");
            return `"${(/^[\s]*[=+\-@\t\r\n]/.test(text) ? "'" + text : text).replaceAll('"', '""')}"`;
          })
          .join(","),
      )
      .join("\r\n")
  );
}
export function downloadPlanActual(data: PlanActual) {
  const url = URL.createObjectURL(
    new Blob([planActualCsv(data)], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = `plan-vs-actual-${data.from}-${data.to}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
