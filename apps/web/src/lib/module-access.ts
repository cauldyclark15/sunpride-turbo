import type { PageSlug } from "@/config/navigation";

/**
 * UX access map: which pages a role sees in the navigation and may open. It
 * mirrors the v2 capability table in `apps/api/src/core/capabilities.js` (the
 * test compares them). The API authorizes every request itself; hiding a page
 * here is never the security boundary.
 */
export const APP_ROLES = [
  "super_admin",
  "admin",
  "operations",
  "manager",
  "approver",
  "sales",
  "analyst",
  "viewer",
  "checker",
  "sales_encoder",
] as const;
export type AppRole = (typeof APP_ROLES)[number];

const allReaders = APP_ROLES.filter((role) => role !== "sales_encoder");
const administrators = [
  "super_admin",
  "admin",
] as const satisfies readonly AppRole[];
const masterDataManagers = [
  "super_admin",
  "admin",
  "operations",
] as const satisfies readonly AppRole[];
// Union of masterdata.manage, inventory.adjustment.request, and inventory.count.submit.
const importActors = [
  "super_admin",
  "admin",
  "operations",
  "manager",
] as const satisfies readonly AppRole[];
// Union of order.create, order.approve and order.encode.
const orderActors = [
  "super_admin",
  "admin",
  "operations",
  "manager",
  "sales",
  "approver",
] as const satisfies readonly AppRole[];
// CALL-09: order.encode (sales admin) plus visit.record (the credited salesperson).
const outsideCallActors = [
  "super_admin",
  "admin",
  "operations",
  "manager",
  "sales",
] as const satisfies readonly AppRole[];
// Union of order.approve and the van.*.approve capabilities.
const approvers = [
  "super_admin",
  "manager",
  "approver",
] as const satisfies readonly AppRole[];
// issues.triage — the staff who work issues (status, board moves, assignee, edits).
const issueTriagers = [
  "super_admin",
  "admin",
  "operations",
  "manager",
  "approver",
] as const satisfies readonly AppRole[];
// people.read (every holder also has visit.read): supervisors read their team's field day.
const supervisors = [
  "super_admin",
  "admin",
  "manager",
  "analyst",
  "viewer",
] as const satisfies readonly AppRole[];
// SOP-009: visit.record files a DAR/ROAR; people.read reads the team's submissions.
const activityReportReaders = [
  "super_admin",
  "admin",
  "manager",
  "sales",
  "analyst",
  "viewer",
] as const satisfies readonly AppRole[];
// SP-0135 location.read: supervisors see their scope, sales only themselves.
const locationReaders = [
  "super_admin",
  "admin",
  "operations",
  "manager",
  "sales",
  "analyst",
] as const satisfies readonly AppRole[];
const integrationReaders = [
  "super_admin",
  "admin",
  "operations",
] as const satisfies readonly AppRole[];
/**
 * report.read minus field sales: the owner pages. Sales open only Today, which
 * the server scopes to themselves. analyst and viewer read without acting.
 */
const ownerReaders = [
  "super_admin",
  "admin",
  "operations",
  "manager",
  "approver",
  "analyst",
  "viewer",
] as const satisfies readonly AppRole[];

// IP-NAV Operations verbs. Each follows the capabilities the verb needs (the mirror test compares them).
// Receive: inventory.write. Transfers: inventory.write + inventory.approve. Counts: count.submit + count.approve.
// Van day: van.manage + van.load.approve. Stores POS office: van.cash.approve + admin.manage.
// Decide: every approval capability in the inbox.
const stockWriters = [
  "super_admin",
  "admin",
  "operations",
] as const satisfies readonly AppRole[];
const transferActors = [
  "super_admin",
  "admin",
  "operations",
  "approver",
] as const satisfies readonly AppRole[];
const countActors = [
  "super_admin",
  "admin",
  "operations",
  "manager",
  "approver",
] as const satisfies readonly AppRole[];
const vanDayActors = [
  "super_admin",
  "admin",
  "operations",
  "manager",
  "approver",
] as const satisfies readonly AppRole[];
const storeOffice = [
  "super_admin",
  "admin",
  "manager",
  "approver",
] as const satisfies readonly AppRole[];
const deciders = [
  "super_admin",
  "admin",
  "manager",
  "approver",
] as const satisfies readonly AppRole[];

export const MCP_PANEL_ROLES = {
  "mcp.read": allReaders,
  "mcp.plan": ["super_admin", "admin", "manager", "sales"],
  "mcp.approve": ["super_admin", "manager"],
} as const satisfies Record<string, readonly AppRole[]>;

export const OUTLET_PANEL_ROLES = {
  "territory.read": allReaders,
  "route.read": allReaders,
  "outlet.read": allReaders,
  "territory.manage": administrators,
  "route.manage": masterDataManagers,
  "outlet.manage": masterDataManagers,
  "outlet.frequency.manage": ["super_admin", "admin", "operations", "manager"],
  "outlet.assign": masterDataManagers,
  "outlet.verify": ["super_admin", "admin", "manager"],
} as const satisfies Record<string, readonly AppRole[]>;

export function salesForcePanels(capabilities: readonly string[]) {
  const has = (key: string) => capabilities.includes(key);
  const editing =
    has("route.manage") || has("outlet.manage") || has("outlet.assign");
  return {
    editing,
    routes: has("route.read"),
    outlets: has("outlet.read"),
    assignments:
      editing &&
      has("outlet.assign") &&
      has("route.read") &&
      has("outlet.read"),
    verification: has("outlet.verify"),
  };
}

export const ISSUE_PANEL_ROLES = {
  "issues.read": APP_ROLES,
  "issues.write": APP_ROLES,
  "issues.triage": issueTriagers,
  "issues.manage": administrators,
} as const satisfies Record<string, readonly AppRole[]>;

/** Who sets sales targets (target.manage); everyone else reads them. */
export const TARGET_MANAGERS = [
  "super_admin",
  "admin",
  "manager",
] as const satisfies readonly AppRole[];

export const MODULE_ROLES = {
  "stock-requests": [
    "super_admin",
    "admin",
    "operations",
    "manager",
    "approver",
    "sales_encoder",
  ],
  // Owner cockpit (report.read).
  today: allReaders,
  sales: ownerReaders,
  "coverage-people": ownerReaders,
  stores: ownerReaders,
  stock: ownerReaders,
  vans: ownerReaders,
  money: ownerReaders,
  decide: ownerReaders,
  // Operations (IP-NAV): the verbs.
  "ops-stock": allReaders, // inventory.read
  "ops-receive": stockWriters, // inventory.write
  "ops-transfers": transferActors, // inventory.write, inventory.approve
  "ops-counts": countActors, // inventory.count.submit, inventory.count.approve
  "ops-van-day": vanDayActors, // van.manage, van.load.approve
  "ops-stores-pos": storeOffice, // van.cash.approve, admin.manage
  "ops-decide": deciders, // every approval capability
  // Work.
  orders: orderActors, // order.create, order.approve, order.encode
  "modern-trade": ownerReaders, // report.read; each command has its own capability gate
  workflows: approvers, // order.approve + van.*.approve
  "sales-force": MCP_PANEL_ROLES["mcp.read"], // all roles with MCP read
  supervision: supervisors, // people.read + visit.read
  "call-sheets": allReaders, // outlet.read + visit.read; editing needs outlet.manage
  "daily-sales": activityReportReaders, // people.read for the roster, or sales self-only
  "activity-reports": activityReportReaders, // visit.record (file) or people.read (team)
  reports: MCP_PANEL_ROLES["mcp.read"],
  training: allReaders, // visit.read; each person sees only their own trainer forms
  inventory: allReaders, // inventory.read
  imports: importActors, // masterdata.manage, inventory.adjustment.request, inventory.count.submit
  "outside-calls": outsideCallActors, // order.encode + visit.record
  "van-trips": allReaders, // van.read
  "retail-execution": allReaders, // visit.read; each mutation checks its own capability
  "live-map": locationReaders, // location.read; the server limits sales to themselves
  // Setup.
  admin: masterDataManagers, // phones.manage (Operations gets the Phones section only)
  "master-data": masterDataManagers, // masterdata.manage
  "trade-promotions": masterDataManagers,
  "finance-claims": [
    "super_admin",
    "admin",
    "operations",
    "approver",
    "analyst",
    "viewer",
  ],
  // SP-0228 remittance.read: Finance and the office see all, managers their branch.
  remittances: [
    "super_admin",
    "admin",
    "operations",
    "manager",
    "approver",
    "analyst",
  ],
  pricing: ownerReaders, // SP-0317: office readers inspect prices; editing stays capability-gated.
  "sap-integration": integrationReaders, // integration.read
  programme: administrators, // admin.manage (v2 spec F-025 traceability)
  distributors: integrationReaders, // F-402 integration.read + partner supervising scope
  agencies: integrationReaders, // partner evidence requires integration.read and agency scope
} as const satisfies Record<PageSlug, readonly AppRole[]>;

/**
 * MESSAGING_V2 `messaging.use`: every internal role. Partners never see
 * messaging (the distributor branch below returns before this is read).
 */
export const MESSAGING_ROLES = APP_ROLES;

/** Old slugs that redirect; access follows their destination. */
const ALIASES: Record<string, PageSlug> = {
  dashboard: "today",
  analytics: "sales",
};

export function canAccessWebModule(
  slug: string,
  role: string | null | undefined,
): boolean {
  if (!role) return false;
  if (role === "distributor")
    return slug === "distributor" || slug === "account";
  // Personal settings are outside the sidebar and require no business capability.
  if (slug === "account")
    return (APP_ROLES as readonly string[]).includes(role);
  // The tracker has its own `/issues` routes rather than a `[module]` slug.
  if (slug === "issues")
    return (ISSUE_PANEL_ROLES["issues.read"] as readonly string[]).includes(
      role,
    );
  // SP-0201: the Guides page is for every internal role (the files themselves are public).
  if (slug === "guides") return (APP_ROLES as readonly string[]).includes(role);
  // SP-0273: the Change Logs page is for every internal role (changelog.read).
  if (slug === "change-logs")
    return (APP_ROLES as readonly string[]).includes(role);
  // Messaging has its own `/messages` route rather than a `[module]` slug.
  if (slug === "messages")
    return (MESSAGING_ROLES as readonly string[]).includes(role);
  const page = Object.hasOwn(ALIASES, slug) ? ALIASES[slug]! : slug;
  if (!Object.hasOwn(MODULE_ROLES, page)) return false;
  return (MODULE_ROLES[page as PageSlug] as readonly string[]).includes(role);
}

/** analyst and viewer read every owner page but never act. */
export function isReadOnlyRole(role: string | null | undefined) {
  return role === "analyst" || role === "viewer";
}
