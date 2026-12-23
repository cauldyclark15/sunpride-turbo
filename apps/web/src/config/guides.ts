/**
 * SP-0201: every how-to and PDF guide, published as static files under `public/docs/` and listed on
 * the Guides page by audience. The file names are stable links people share over Viber and email:
 * refresh a guide by rebuilding the same file (docs/guides/site/README.md), never by renaming it.
 * The files are public (no sign-in) on purpose: they hold no private data.
 */

export type Guide = {
  /** Stable id; also the anchor on the Guides page. */
  id: string;
  title: string;
  /** One line: what it helps with. */
  line: string;
  /** Path on this website, under /docs/. */
  href: string;
};

export type GuideGroup = { id: string; title: string; guides: Guide[] };

const doc = (name: string) => `/docs/sunpride-${name}.pdf`;

const INSTALL: Guide = {
  id: "install-field-app",
  title: "Install Field app",
  line: "Get it from Google Play.",
  href: doc("install-field-app"),
};
const UPDATE: Guide = {
  id: "update-field-app",
  title: "Update Field app",
  line: "Keep your app up to date.",
  href: doc("update-field-app"),
};
const PASSWORD: Guide = {
  id: "forgot-password",
  title: "Reset password",
  line: "Choose a new password.",
  href: doc("forgot-password"),
};
const MESSAGES: Guide = {
  id: "messages-guide",
  title: "Messages",
  line: "Chat with your team.",
  href: doc("messages-guide"),
};
const ISSUES: Guide = {
  id: "issues-guide",
  title: "Report problems",
  line: "Ask for help or a change.",
  href: doc("issues-guide"),
};

export const GUIDE_GROUPS: GuideGroup[] = [
  {
    id: "salesmen",
    title: "For salesmen",
    guides: [
      INSTALL,
      UPDATE,
      {
        id: "add-customers",
        title: "Add customers",
        line: "Step-by-step pictures for your phone.",
        href: doc("add-customers"),
      },
      {
        id: "store-visits-and-orders",
        title: "Visits & orders",
        line: "Visit stores and take orders.",
        href: doc("store-visits-and-orders"),
      },
      {
        id: "route-sales",
        title: "Route sales",
        line: "Load, sell, return and close.",
        href: doc("route-sales"),
      },
      {
        id: "field-app-guide",
        title: "Field app",
        line: "Customers, visits and truck selling.",
        href: doc("field-app-guide"),
      },
      {
        id: "monthly-coverage-plan",
        title: "Monthly plans",
        line: "Plan visits and send for approval.",
        href: doc("monthly-coverage-plan"),
      },
      PASSWORD,
      MESSAGES,
      ISSUES,
    ],
  },
  {
    id: "managers",
    title: "For managers",
    guides: [
      {
        id: "manager-guide",
        title: "Manager guide",
        line: "Review customers, plans and decisions.",
        href: doc("manager-guide"),
      },
      {
        id: "approve-coverage-plan",
        title: "Approve plans",
        line: "Check visits, then approve or return.",
        href: doc("approve-coverage-plan"),
      },
      {
        id: "manager-dashboards",
        title: "Dashboards & reports",
        line: "Follow sales, visits, stock and cash.",
        href: doc("manager-dashboards"),
      },
      PASSWORD,
      MESSAGES,
      ISSUES,
    ],
  },
  {
    id: "office",
    title: "For the office",
    guides: [
      {
        id: "office-guide",
        title: "Office guide",
        line: "People, phones and customer approvals.",
        href: doc("office-guide"),
      },
      {
        id: "products-and-prices",
        title: "Products & prices",
        line: "Add products and check customer prices.",
        href: doc("products-and-prices"),
      },
      {
        id: "territories-and-routes",
        title: "Territories & routes",
        line: "Set up coverage, routes and salesperson changes.",
        href: doc("territories-and-routes"),
      },
      {
        id: "activities-and-routines",
        title: "Activities & routines",
        line: "Set store work and other activities.",
        href: doc("activities-and-routines"),
      },
      {
        id: "approve-orders",
        title: "Approve orders",
        line: "Check prices and credit before approval.",
        href: doc("approve-orders"),
      },
      {
        id: "van-day-and-settlement",
        title: "Vans & cash",
        line: "Plan loads and check returned cash.",
        href: doc("van-day-and-settlement"),
      },
      {
        id: "set-app-mode",
        title: "Phone modes",
        line: "Choose the work each person sees.",
        href: doc("set-app-mode"),
      },
      INSTALL,
      UPDATE,
      MESSAGES,
      ISSUES,
    ],
  },
];

/** Every published file once (a guide can sit in more than one group). */
export const GUIDE_FILES: string[] = [
  ...new Set(GUIDE_GROUPS.flatMap((g) => g.guides.map((guide) => guide.href))),
];

/** The address to share: this website's origin plus the file path. */
export function absoluteGuideUrl(origin: string, href: string): string {
  return new URL(href, origin).toString();
}

/** The name the browser saves a download under. */
export const downloadName = (href: string) => href.split("/").pop() ?? href;
