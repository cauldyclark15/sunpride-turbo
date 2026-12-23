import { formatTime } from "../../lib/format";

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
