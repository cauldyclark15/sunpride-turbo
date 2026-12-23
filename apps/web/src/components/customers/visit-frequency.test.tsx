import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import {
  CustomerFrequencyEditor,
  VisitFrequencyPicker,
} from "./visit-frequency";
import { CustomerListView, customerColumns } from "./customer-list";
import { indexReference, type CustomerRow } from "./model";
it("SP-0422 keeps balance cents and raw date/money sort values in separate columns", () => {
  const columns = customerColumns(indexReference([]));
  const row = {
    balanceCentavos: 789,
    lastVisitAt: Date.parse("2026-12-22T03:00:00Z"),
    lastOrderAt: Date.parse("2026-12-21T03:00:00Z"),
  } as CustomerRow;
  const balance = columns.find((c) => c.key === "balance")!;
  expect(balance.text!(row)).toBe(
    new Intl.NumberFormat("en-PH", {
      style: "currency",
      currency: "PHP",
    }).format(789 / 100),
  );
  expect(balance.sortValue!(row)).toBe(789);
  expect(columns.find((c) => c.key === "lastVisit")!.sortValue!(row)).toBe(
    row.lastVisitAt,
  );
  expect(columns.find((c) => c.key === "lastOrder")!.sortValue!(row)).toBe(
    row.lastOrderAt,
  );
  expect(balance.text!({ ...row, balanceCentavos: null })).toBe("Not recorded");
});

const state = vi.hoisted(() => ({
  values: [] as unknown[],
  cursor: 0,
  nodes: [] as { type: unknown; props: Record<string, unknown> }[],
  mutate: vi.fn(),
  list: null as Record<string, unknown> | null,
}));
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      const i = state.cursor++;
      if (!(i in state.values))
        state.values[i] = typeof initial === "function" ? initial() : initial;
      return [
        state.values[i],
        (next: unknown) => {
          state.values[i] =
            typeof next === "function" ? next(state.values[i]) : next;
        },
      ];
    },
  };
});
vi.mock("../../lib/api", () => ({
  mutate: (...args: unknown[]) => state.mutate(...args),
  useApi: vi.fn(),
  apiFetch: vi.fn(),
}));
vi.mock("../list-page/list-page", () => ({
  PAGE_SIZE: 50,
  ListPage: (props: Record<string, unknown>) => {
    state.list = props;
    return null;
  },
}));
vi.mock("react/jsx-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-runtime")>();
  const wrap =
    (fn: typeof actual.jsx) =>
    (type: React.ElementType, props: Record<string, unknown>, key: string) => {
      state.nodes.push({ type, props });
      return fn(type, props, key);
    };
  return { ...actual, jsx: wrap(actual.jsx), jsxs: wrap(actual.jsxs) };
});
vi.mock("react/jsx-dev-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-dev-runtime")>();
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      state.nodes.push({
        type: args[0],
        props: args[1] as Record<string, unknown>,
      });
      return actual.jsxDEV(...args);
    },
  };
});
function render(element: React.ReactElement) {
  state.cursor = 0;
  state.nodes = [];
  return renderToStaticMarkup(element);
}
const editor = (
  extra: Partial<Parameters<typeof CustomerFrequencyEditor>[0]> = {},
) =>
  createElement(CustomerFrequencyEditor, {
    customerIds: ["one", "two"],
    canManage: true,
    initialValue: "4 times a month",
    ...extra,
  });
const node = (type: string, label?: string) =>
  state.nodes.find(
    (n) => n.type === type && (!label || n.props.children === label),
  )!.props;
beforeEach(() => {
  state.values = [];
  state.mutate.mockReset();
  state.mutate.mockResolvedValue({ updated: 2 });
  state.list = null;
});

it("offers the requested plain choices and an exact monthly count", () => {
  const html = render(
    createElement(VisitFrequencyPicker, {
      value: "4 times a month",
      onChange: vi.fn(),
    }),
  );
  for (const label of [
    "Weekly",
    "Bi-Weekly",
    "Monthly",
    "Required visits per month",
  ])
    expect(html).toContain(label);
  expect(html).toContain('value="4"');
  expect(html).toContain('min="1" max="31"');
});
it("saves the selected customers together and shows success only after the reply", async () => {
  render(editor());
  await (
    node("button", "Save visit frequency").onClick as () => Promise<void>
  )();
  expect(state.mutate.mock.calls[0]?.slice(0, 2)).toEqual([
    "/api/v1/customers/visit-frequency",
    { customerIds: ["one", "two"], visitFrequency: "4 times a month" },
  ]);
  expect(render(editor())).toContain("Visit frequency saved for 2 customers.");
});
it("refuses an invalid monthly count before sending", async () => {
  render(editor({ initialValue: "0 times a month" }));
  await (
    node("button", "Save visit frequency").onClick as () => Promise<void>
  )();
  expect(state.mutate).not.toHaveBeenCalled();
  expect(render(editor())).toContain("1–31");
});
it("keeps the error visible without claiming a successful save", async () => {
  state.mutate.mockRejectedValue(
    new Error("This customer is outside your area."),
  );
  render(editor());
  await (
    node("button", "Save visit frequency").onClick as () => Promise<void>
  )();
  const html = render(editor());
  expect(html).toContain("This customer is outside your area.");
  expect(html).not.toContain("Visit frequency saved");
});
it("read-only users see the requirement without any editing controls", () => {
  const html = render(editor({ canManage: false, summary: "4 visits/month" }));
  expect(html).toContain("4 visits/month");
  expect(html).not.toContain("<select");
  expect(html).not.toContain("Save visit frequency");
});
it("Customers bulk action passes exactly the ticked customers and is permission-gated", () => {
  const rows = [{ id: "one" }, { id: "two" }] as CustomerRow[];
  const props = {
    index: indexReference([]),
    rows,
    total: 2,
    page: 1,
    q: "",
    status: null,
    filters: {},
    canAdd: false,
    onSearch: vi.fn(),
    onPage: vi.fn(),
    onAdd: vi.fn(),
    onStatus: vi.fn(),
    onFilter: vi.fn(),
    customerHref: () => "/customers",
  };
  render(
    createElement(CustomerListView, { ...props, canManageFrequency: true }),
  );
  const actions = state.list!.bulkActions as {
    label: string;
    run: (rows: CustomerRow[]) => void;
  }[];
  expect(actions[0]?.label).toBe("Set visit frequency");
  actions[0]!.run([rows[1]!]);
  render(
    createElement(CustomerListView, { ...props, canManageFrequency: true }),
  );
  const panel = state.nodes.find((n) => n.type === CustomerFrequencyEditor);
  expect(panel?.props.customerIds).toEqual(["two"]);
  render(createElement(CustomerListView, props));
  expect(state.list!.bulkActions).toEqual([]);
  expect(state.nodes.some((n) => n.type === CustomerFrequencyEditor)).toBe(
    false,
  );
});
it("the list and export show exact monthly visits separately from weekly cadence", () => {
  const column = customerColumns(indexReference([])).find(
    (c) => c.key === "visitFrequency",
  )!;
  expect(
    column.text!({
      visitFrequencyDays: 7,
      visitFrequencyPerMonth: 4,
    } as CustomerRow),
  ).toBe("4 visits/month");
  expect(column.text!({ visitFrequencyDays: 7 } as CustomerRow)).toBe(
    "Weekly · 4–5 visits/month",
  );
  expect(column.text!({} as CustomerRow)).toBe("Not set");
  expect(
    column.text!({
      visitFrequencyDays: 3,
      visitFrequencyPeriod: "weekly",
      visitFrequencyCount: 2,
    } as CustomerRow),
  ).toBe("2 visits per week");
});

it.each([
  ["weekly", "1 visit per week", "2 visits per week"],
  ["biweekly", "1 visit every 2 weeks", "2 visits every 2 weeks"],
  ["monthly", "1 visit per month", "2 visits per month"],
])(
  "defaults %s to one and saves an editable count through the real editor callbacks",
  async (period, single, double) => {
    render(editor({ initialValue: "" }));
    expect(node("input").value).toBe(1);
    (node("select").onChange as (e: unknown) => void)({
      target: { value: period },
    });
    render(editor({ initialValue: "" }));
    expect(node("input").value).toBe(1);
    await (
      node("button", "Save visit frequency").onClick as () => Promise<void>
    )();
    expect(state.mutate.mock.calls[0]?.[1]).toEqual({
      customerIds: ["one", "two"],
      visitFrequency: single,
    });
    (node("input").onChange as (e: unknown) => void)({
      target: { value: "2" },
    });
    render(editor({ initialValue: "" }));
    expect(node("input").value).toBe(2);
    await (
      node("button", "Save visit frequency").onClick as () => Promise<void>
    )();
    expect(state.mutate.mock.calls[1]?.[1]).toEqual({
      customerIds: ["one", "two"],
      visitFrequency: double,
    });
    const html = render(editor({ initialValue: "", summary: "Not set" }));
    expect(html).toContain(double);
  },
);

it("does not replace a cleared count with one or claim a save", async () => {
  render(editor({ initialValue: "2 visits per week" }));
  (node("input").onChange as (e: unknown) => void)({ target: { value: "" } });
  render(editor({ initialValue: "2 visits per week" }));
  expect(node("input").value).toBe("");
  await (
    node("button", "Save visit frequency").onClick as () => Promise<void>
  )();
  expect(state.mutate).not.toHaveBeenCalled();
  expect(render(editor({ initialValue: "2 visits per week" }))).toContain(
    "1–31",
  );
});
