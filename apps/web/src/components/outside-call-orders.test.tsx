import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OutsideCallOrders, readOutsideCallTable } from "./outside-call-orders";
import { apiFetch } from "../lib/api";
import { ApiError } from "../lib/api/errors";

const state = vi.hoisted(() => ({
  values: {} as Record<string, unknown>,
  permissions: [] as string[],
  profile: { id: "", role: "" },
  queries: [] as unknown[],
  target: null as unknown,
  selectedRow: null as unknown,
  nullIndex: 0,
  error: null as ApiError | null,
}));
vi.mock("../lib/api", () => ({
  useApi: (key: unknown[]) => {
    state.queries.push(key);
    return {
      data: key ? state.values[String(key[1])] : undefined,
      error: key?.[1] === "outside-calls" ? state.error : null,
    };
  },
  useLive: vi.fn(),
  apiFetch: vi.fn(),
  mutate: vi.fn(),
}));
vi.mock("../lib/auth", () => ({
  useSession: () => ({ profile: state.profile }),
  usePermissions: () => ({ can: (c: string) => state.permissions.includes(c) }),
}));
vi.mock("./cockpit/kit/drawer", () => ({
  Drawer: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? createElement("aside", null, children) : null,
}));
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => [
      initial === null
        ? ++state.nullIndex === 1
          ? state.target
          : state.nullIndex === 2
            ? state.selectedRow
            : null
        : typeof initial === "function"
          ? (initial as () => unknown)()
          : initial,
      vi.fn(),
    ],
  };
});
const order = {
  _id: "po-1",
  poNumber: "PO-1001",
  serviceDate: "2026-09-28",
  receivedVia: "viber",
  status: "awaiting_activity",
  salespersonProfileId: "ana-profile",
  encodedAt: Date.parse("2026-09-28T03:00:00Z"),
  lines: [
    { productName: "Pineapple Juice 1L", quantity: 10, uom: "CS" },
    { productName: "Mango Syrup", quantity: 2, uom: "CS" },
  ],
  note: "Buyer emailed",
};
const row = {
  order,
  outletName: "Puregold Cubao",
  outletCode: "SP000123",
  salespersonName: "Ana Reyes",
  encodedByName: "Liza Admin",
};
const page = (rows: unknown[]) => ({
  page: rows,
  isDone: true,
  continueCursor: "",
  total: rows.length,
});
const render = () => {
  state.nullIndex = 0;
  return renderToStaticMarkup(createElement(OutsideCallOrders));
};
beforeEach(() => {
  state.queries = [];
  state.target = null;
  state.selectedRow = null;
  state.error = null;
  state.permissions = ["order.encode", "visit.read"];
  state.profile = { id: "admin-profile", role: "operations" };
  state.values = {
    "outside-calls": page([row]),
    "outside-options": {
      outlets: [
        {
          _id: "o1",
          name: "Puregold Cubao",
          code: "SP000123",
          status: "active",
        },
        {
          _id: "o2",
          name: "Closed store",
          code: "SP000999",
          status: "inactive",
        },
      ],
      products: [
        {
          _id: "p1",
          name: "Pineapple Juice 1L",
          code: "P-1",
          uom: "CS",
          active: true,
        },
        { _id: "p9", name: "Retired", code: "P-9", uom: "CS", active: false },
      ],
    },
  };
});
describe("Outside-call POs (CALL-09)", () => {
  it("gives the sales admin the encode form and the scoped list with cancel", () => {
    state.selectedRow = row;
    const view = render();
    expect(view).toContain("Encode a store PO");
    expect(view).toContain("Puregold Cubao (SP000123)");
    expect(view).not.toContain("Closed store");
    expect(view).toContain("Pineapple Juice 1L (P-1, CS)");
    expect(view).not.toContain("Retired");
    expect(view).toContain("Puregold Cubao · PO PO-1001");
    expect(view).toContain("for Ana Reyes · encoded by Liza Admin");
    expect(view).toContain("10 CS Pineapple Juice 1L, 2 CS Mango Syrup");
    expect(view).toContain("Waiting for salesperson");
    expect(view).toContain("not counted as calls");
    expect(view).toMatch(/>Cancel PO<\/button>/);
    expect(view).not.toContain("Add activity");
    // No selected store, hence no candidate request; there is only one server-scoped list.
    expect(state.queries).toContain(null);
    expect(
      state.queries.filter((x) => Array.isArray(x) && x[1] === "outside-calls"),
    ).toHaveLength(1);
  });
  it("shows the salesperson only their own POs with Add activity", () => {
    state.permissions = ["visit.read", "visit.record"];
    state.profile = { id: "ana-profile", role: "sales" };
    const view = render();
    expect(view).toContain("My outside-call POs");
    expect(view).not.toContain("Encode a store PO");
    expect(view).toMatch(/>Add activity<\/button>/);
    expect(view).not.toContain("Cancel PO");
    expect(state.queries).toHaveLength(1);
  });
  it("shows the activity form with every other productive activity", () => {
    state.permissions = ["visit.read", "visit.record"];
    state.profile = { id: "ana-profile", role: "sales" };
    state.target = { id: "po-1", action: "record" };
    state.selectedRow = row;
    const view = render();
    expect(view).toContain("How you reached the store");
    expect(view).toContain("Collection");
    expect(view).toContain("Bad order (BO) pickup");
    expect(view).toContain("purchase order is always included");
    expect(view).toContain("Save activity");
  });
  it("shows a recorded activity to supervisors without actions", () => {
    state.permissions = ["visit.read", "visit.record"];
    state.profile = { id: "manager-profile", role: "manager" };
    state.values["outside-calls"] = page([
      {
        ...row,
        order: {
          ...order,
          status: "activity_recorded",
          activity: {
            contact: "phone",
            codes: ["purchase_order", "collection"],
            note: "Delivery Wednesday",
            recordedAt: order.encodedAt,
          },
        },
      },
    ]);
    const view = render();
    expect(view).toContain("Activity recorded");
    expect(view).toContain("Activity contact");
    expect(view).toContain("Phone call");
    expect(view).toContain("Purchase order, Collection");
    expect(view).toContain("Delivery Wednesday");
    expect(view).not.toContain("Add activity");
    expect(view).not.toContain("Cancel PO");
  });
  it("renders nothing without access", () => {
    state.permissions = [];
    expect(render()).toBe("");
    expect(state.queries).toEqual([null]);
  });
  it("shows a server refusal instead of an empty successful list", () => {
    state.error = new ApiError({
      code: "forbidden",
      message: "Your access changed",
    });
    expect(render()).toContain("Not allowed. Ask the office for access.");
    expect(render()).not.toContain("PO PO-1001");
  });
  it("walks past an empty cursor page before publishing the complete scoped table", async () => {
    vi.mocked(apiFetch)
      .mockResolvedValueOnce({
        ...page([]),
        total: 1,
        isDone: false,
        continueCursor: "20",
      })
      .mockResolvedValueOnce(page([row]));
    const complete = await readOutsideCallTable();
    expect(complete.page).toEqual([row]);
    expect(complete.isDone).toBe(true);
    expect(complete.total).toBe(1);
    state.values["outside-calls"] = complete;
    expect(render()).toContain("PO-1001");
    expect(render()).not.toContain("No purchase orders yet");
  });
});
