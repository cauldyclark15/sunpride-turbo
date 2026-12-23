import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { StoresPage } from "./stores";

const state = vi.hoisted(() => ({
  role: "admin",
  tab: "list",
  total: 62 as number | undefined,
  error: undefined as { message: string } | undefined,
  reads: vi.fn(),
  live: vi.fn(),
}));
vi.mock("../../../lib/auth", () => ({
  usePermissions: () => ({
    role: state.role,
    can: (capability: string) => capability === "outlet.read",
  }),
}));
vi.mock("../../../lib/api", () => ({
  useApi: (key: unknown, path: unknown) => {
    state.reads(key, path);
    return typeof path === "string" && path.includes("/customers/drafts")
      ? {
          data: state.total === undefined ? undefined : { total: state.total },
          error: state.error,
        }
      : { data: { total: 3 } };
  },
  useLive: (topics: unknown, keys: unknown) => state.live(topics, keys),
}));
vi.mock("./shared", () => ({
  buttonClass: "",
  usePageQuery: () => ({
    params: new URLSearchParams(`tab=${state.tab}&q=Sample&page=3`),
    link: (href: string) => href,
    set: vi.fn(),
    hrefWith: ({ tab }: { tab: string | null }) =>
      tab ? `/customers?tab=${tab}` : "/customers",
  }),
}));
vi.mock("../../customers/customer-editor", () => ({
  CustomerEditor: () => null,
  useCustomerReference: () => ({ index: {}, enrollmentFields: [] }),
}));
vi.mock("../../customers/customer-list", () => ({
  FILTER_DEPENDENTS: {},
  useCustomerList: () => ({ data: { rows: [], total: 0 } }),
  CustomerListView: () => <div>Sample customer list</div>,
}));
vi.mock("../../customers/customer-drafts", () => ({
  CustomerDraftList: () => <div>Sample draft list</div>,
}));

beforeEach(() => {
  state.role = "admin";
  state.tab = "list";
  state.total = 62;
  state.error = undefined;
  state.reads.mockClear();
  state.live.mockClear();
});

it.each(["list", "new", "drafts"])(
  "SP-0302 the real %s page shows the full draft total beside Prospects",
  (tab) => {
    state.tab = tab;
    const html = renderToStaticMarkup(<StoresPage />);
    expect(html).toMatch(/>Drafts<span[^>]*>62<\/span>/);
    expect(html).toMatch(/>Prospects<span[^>]*>3<\/span>/);
    expect(html).toContain('href="/customers?tab=drafts"');
    expect(state.reads).toHaveBeenCalledWith(
      ["customers", "drafts", "count"],
      "/api/v1/customers/drafts?countOnly=true",
    );
    expect(state.reads).toHaveBeenCalledWith(
      ["customers", "prospects", "waiting-count"],
      "/api/v1/customers?awaitingApproval=true&limit=1&offset=0",
    );
    expect(state.live).toHaveBeenCalledWith("masters", [
      ["customers", "drafts"],
    ]);
  },
);

it("SP-0302 displays an empty count and a changed count on the next render", () => {
  state.total = 0;
  expect(renderToStaticMarkup(<StoresPage />)).toMatch(
    />Drafts<span[^>]*>0<\/span>/,
  );
  state.total = 1;
  expect(renderToStaticMarkup(<StoresPage />)).toMatch(
    />Drafts<span[^>]*>1<\/span>/,
  );
});

it.each(["loading", "failed"])(
  "SP-0302 a %s count is not presented as zero or as an old count",
  (status) => {
    if (status === "loading") state.total = undefined;
    else state.error = { message: "Could not read drafts" };
    const html = renderToStaticMarkup(<StoresPage />);
    expect(html).toMatch(/>Drafts<\/a>/);
    expect(html).not.toMatch(/>Drafts<span/);
  },
);

it.each([
  "super_admin",
  "admin",
  "manager",
  "approver",
  "sales",
  "viewer",
  "operations",
  "analyst",
])("SP-0302 only draft readers request a count (%s)", (role) => {
  state.role = role;
  const html = renderToStaticMarkup(<StoresPage />);
  const allowed = ["super_admin", "admin", "manager", "approver"].includes(
    role,
  );
  expect(state.reads).toHaveBeenCalledWith(
    allowed ? ["customers", "drafts", "count"] : null,
    "/api/v1/customers/drafts?countOnly=true",
  );
  expect(html.includes(">Drafts<span")).toBe(allowed);
  expect(state.live).toHaveBeenCalledWith(allowed ? "masters" : null, [
    ["customers", "drafts"],
  ]);
});
