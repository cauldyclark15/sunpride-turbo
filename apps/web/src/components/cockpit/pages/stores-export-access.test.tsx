import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { StoresPage } from "./stores";

const state = vi.hoisted(() => ({
  role: "admin",
  tab: "",
  sections: [] as string[],
}));
vi.mock("../../../lib/auth", () => ({
  usePermissions: () => ({
    role: state.role,
    can: (c: string) =>
      c === "outlet.read" ||
      (c === "masterdata.manage" &&
        ["super_admin", "admin", "operations"].includes(state.role)),
  }),
}));
vi.mock("../../../lib/api", () => ({
  useApi: () => ({ data: { total: 0 } }),
  useLive: vi.fn(),
}));
vi.mock("./shared", () => ({
  buttonClass: "",
  usePageQuery: () => ({
    params: new URLSearchParams(state.tab ? `tab=${state.tab}` : ""),
    link: (p: string) => p,
    set: vi.fn(),
    hrefWith: () => "/customers",
  }),
}));
vi.mock("../../store-gathering/tab", () => ({ useWaitingCount: () => 0 }));
vi.mock("../../customers/customer-editor", () => ({
  CustomerEditor: () => null,
  useCustomerReference: () => ({ index: {}, enrollmentFields: [] }),
}));
vi.mock("../../customers/customer-list", () => ({
  FILTER_DEPENDENTS: {},
  useCustomerList: (
    _q: string,
    _status: string | null,
    filters: { section: string },
  ) => {
    state.sections.push(filters.section);
    return { data: { rows: [], total: 0 } };
  },
  CustomerListView: ({
    canExport,
    awaitingApproval,
  }: {
    canExport?: boolean;
    awaitingApproval?: boolean;
  }) => (
    <div>
      {canExport
        ? `Customer downloads (${awaitingApproval ? "waiting" : "all"})`
        : "No full-list downloads"}
    </div>
  ),
}));
vi.mock("../kit/drawer", () => ({ Drawer: () => null }));

it.each(["super_admin", "admin", "operations"])(
  "SP-0289 %s gets export in Customers and New customers",
  (role) => {
    state.role = role;
    state.tab = "";
    expect(renderToStaticMarkup(<StoresPage />)).toContain(
      "Customer downloads (all)",
    );
    state.tab = "new";
    expect(renderToStaticMarkup(<StoresPage />)).toContain(
      "Customer downloads (waiting)",
    );
  },
);
it("SP-0300 main tabs send disjoint sections to both the visible list and exports", () => {
  state.role = "admin";
  state.sections = [];
  for (const tab of ["", "new", "not_approved"]) {
    state.tab = tab;
    const html = renderToStaticMarkup(<StoresPage />);
    expect(html).toContain("Customer List");
    expect(html).toContain("Not Approved");
    expect(html).not.toContain("Gathered stores and changes to review");
  }
  expect(state.sections).toEqual(["approved", "prospects", "not_approved"]);
});

it.each(["sales", "viewer", "analyst", "manager", "approver"])(
  "SP-0289 %s keeps the read-only list without the office export tools",
  (role) => {
    state.role = role;
    state.tab = "";
    expect(renderToStaticMarkup(<StoresPage />)).toContain(
      "No full-list downloads",
    );
  },
);
