import type { ReportColumn } from "../../lib/report-csv";
import { formatStatus, formatTime } from "../../lib/format";

export const SIGN_IN_APPS: Record<string, string> = {
  web: "Website",
  "field-android": "Field app (Android)",
  "field-ios": "Field app (iPhone)",
  "van-android": "Van / Store app",
  "office-ios": "Office app (iPhone)",
};
export const SIGN_IN_ROLES = ["super_admin", "admin", "manager"];
export const REPORT_ROLES = [
  "super_admin",
  "admin",
  "operations",
  "manager",
  "approver",
  "sales",
  "analyst",
  "viewer",
];
export type SignInPerson = {
  profileId: string;
  name: string;
  role: string;
  orgUnitId: string | null;
  branch: string;
  apps: string[];
  signIns: number;
  firstSignInAt: number | null;
  lastActivityAt: number | null;
  activityNotRetained: boolean;
};
export type SignInsReport = {
  date: string;
  app: string | null;
  role: string | null;
  orgUnitId: string | null;
  units: { id: string; name: string }[];
  signedIn: SignInPerson[];
  didNotSignIn: SignInPerson[];
};
export function activityLabel(person: SignInPerson) {
  return person.activityNotRetained
    ? "Not retained for this day"
    : formatTime(person.lastActivityAt);
}

/** A downloaded list keeps the day, the chosen filters and who did not sign in. */
export function signInsColumns(
  report: SignInsReport,
  status: "Signed in" | "Did not sign in",
): ReportColumn<SignInPerson>[] {
  const app = report.app
    ? (SIGN_IN_APPS[report.app] ?? report.app)
    : "All apps";
  const role = report.role ? formatStatus(report.role) : "All roles";
  const branch =
    report.units.find((u) => u.id === report.orgUnitId)?.name ?? "All branches";
  return [
    { label: "Name", text: (p) => p.name },
    { label: "Role", text: (p) => formatStatus(p.role) },
    { label: "Branch", text: (p) => p.branch },
    {
      label: "Apps used",
      text: (p) => p.apps.map((a) => SIGN_IN_APPS[a] ?? a).join("; "),
    },
    {
      label: "First sign-in (Manila)",
      text: (p) => formatTime(p.firstSignInAt),
    },
    { label: "Last activity (Manila)", text: activityLabel },
    { label: "Sign-ins", text: (p) => p.signIns },
    { label: "Status", text: () => status },
    { label: "Date (Manila)", text: () => report.date },
    { label: "App filter", text: () => app },
    { label: "Role filter", text: () => role },
    { label: "Branch filter", text: () => branch },
  ];
}
