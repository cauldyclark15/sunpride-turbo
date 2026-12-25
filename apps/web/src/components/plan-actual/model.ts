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
export type PlanRow = { key: string; data: PlanActual; day: Day; stop: Stop };
/** One row per store stop: full filtered detail, never only the expanded day. */
export const planActualRows = (data: PlanActual): PlanRow[] =>
  data.days.flatMap((day) =>
    day.stops.map((stop) => ({
      key: `${day.key}:${stop.key}`,
      data,
      day,
      stop,
    })),
  );
const column = (
  label: string,
  text: (row: PlanRow) => string | number | null | undefined,
) => ({ label, text });
export const planActualColumns = [
  column("From", (r) => r.data.from),
  column("To", (r) => r.data.to),
  column("Salesman", (r) => r.stop.person),
  column("Date", (r) => r.stop.date),
  column("Branch", (r) => r.stop.branch),
  column("Territory", (r) => r.stop.territory),
  column("Territory type (current)", (r) => codeLabel(r.stop.territoryType)),
  column("Customer group (current)", (r) => r.stop.group),
  column("Route", (r) => r.stop.route),
  column("Store code", (r) => r.stop.outletCode),
  column("Store", (r) => r.stop.outlet),
  column("Planned", (r) => (r.stop.planned ? "Yes" : "No")),
  column("Plan copy", (r) => r.stop.planVersion),
  column("Status", (r) => codeLabel(r.stop.status)),
  column("Completed visits", (r) => r.stop.completedVisits),
  column("Planned activities", (r) =>
    r.stop.activities.map((a) => a.name).join("; "),
  ),
  column("Activities done", (r) =>
    r.stop.activities
      .filter((a) => a.done)
      .map((a) => a.name)
      .join("; "),
  ),
  column("Activities unfinished", (r) =>
    r.stop.activities
      .filter((a) => !a.done)
      .map((a) => a.name)
      .join("; "),
  ),
  column("Actual visit states", (r) =>
    r.stop.visits.map(actualLabel).join("; "),
  ),
  column("Other recorded activities", (r) =>
    r.stop.visits
      .flatMap((v) => v.activities)
      .map(activityLabel)
      .join("; "),
  ),
  column("Check in (UTC)", (r) =>
    r.stop.visits.map((v) => time(v.checkedInAt)).join("; "),
  ),
  column("Check out (UTC)", (r) =>
    r.stop.visits.map((v) => time(v.checkedOutAt)).join("; "),
  ),
  column("Reasons", (r) =>
    r.stop.visits
      .map((v) => reasonLabel(v.reason))
      .filter(Boolean)
      .join("; "),
  ),
  column("Day planned stops", (r) => r.day.totals.planned),
  column("Day completed stops", (r) => r.day.totals.visited),
  column("Day planned activities", (r) => r.day.totals.plannedActivities),
  column("Day activities done", (r) => r.day.totals.doneActivities),
  column("Day % followed", (r) => r.day.totals.followedPct),
  column("Range % followed", (r) => r.data.summary.followedPct),
];
