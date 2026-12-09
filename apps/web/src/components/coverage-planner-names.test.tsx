import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { getFunctionName } from "./coverage-model";
import { PlanEditor } from "./coverage-planner";

type Props = Record<string, unknown>;
const state = vi.hoisted(() => ({
  values: [] as unknown[],
  index: 0,
  controls: [] as { type: string; props: Props }[],
  queries: [] as { name: string; args: unknown }[],
  rosters: {} as Record<string, unknown[]>,
  namesPage: [] as unknown[],
  mutate: vi.fn(async () => null),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = state.index++;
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
}));
vi.mock("react/jsx-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-runtime")>();
  const capture =
    (fn: typeof actual.jsx) =>
    (...args: Parameters<typeof actual.jsx>) => {
      const [type, props] = args;
      if (typeof type === "string")
        state.controls.push({ type, props: props as Props });
      return fn(...args);
    };
  return { ...actual, jsx: capture(actual.jsx), jsxs: capture(actual.jsxs) };
});
vi.mock("react/jsx-dev-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-dev-runtime")>();
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      if (typeof args[0] === "string")
        state.controls.push({ type: args[0], props: args[1] as Props });
      return actual.jsxDEV(...args);
    },
  };
});
vi.mock("./coverage-data", () => ({
  useCoverageMutation: () => state.mutate,
  useCoverageQuery: (
    ref: Parameters<typeof getFunctionName>[0],
    args: unknown,
  ) => {
    const name = getFunctionName(ref);
    state.queries.push({ name, args });
    if (args === "skip") return undefined;
    if (name === "lib/capabilities:currentPermissions")
      return { capabilities: ["outlet.read", "route.read"] };
    if (name === "outlets/assignments:territoryRoster")
      return state.rosters[(args as { territoryId: string }).territoryId];
    if (name === "outlets/queries:list")
      return { page: state.namesPage, isDone: false, continueCursor: "100" };
    if (name === "coverage/routines:listForPosition") return { templates: [] };
    return { page: [], isDone: true };
  },
}));
vi.mock("./non-visit-activities", async (original) => ({
  ...(await original<typeof import("./non-visit-activities")>()),
  useNonVisitActivities: () => ({ data: { activities: [] } }),
}));
const detail = {
  plan: {
    _id: "sample-plan",
    assigneeProfileId: "seller",
    status: "draft",
    localMonth: "2030-12",
    territoryIds: ["t1"],
    effectiveFrom: Date.parse("2030-12-01T00:00:00+08:00"),
    effectiveTo: Date.parse("2031-01-01T00:00:00+08:00"),
  },
  outlets: [],
  slots: [],
  assignments: [],
  warnings: [],
} as unknown as React.ComponentProps<typeof PlanEditor>["detail"];
const render = (d = detail) => {
  state.index = 0;
  state.controls = [];
  return renderToStaticMarkup(
    createElement(PlanEditor, { detail: d, canPlan: true }),
  );
};
const control = (label: string) =>
  state.controls.find((c) => c.props["aria-label"] === label)!.props;
const change = (label: string, value: string) =>
  (control(label).onChange as (e: { target: { value: string } }) => void)({
    target: { value },
  });
const click = (label: string) =>
  (
    state.controls.find(
      (c) => c.type === "button" && c.props.children === label,
    )!.props.onClick as () => void
  )();
const options = () =>
  renderToStaticMarkup(
    createElement(
      "select",
      null,
      control("Add plan outlet").children as React.ReactNode,
    ),
  );

beforeEach(() => {
  state.values = [];
  state.index = 0;
  state.controls = [];
  state.queries = [];
  state.mutate.mockClear();
  const rows = Array.from({ length: 102 }, (_, i) => ({
    _id: `a-${i}`,
    outletId: `o-${i}`,
    territoryId: "t1",
    outletName: `SAMPLE store ${i}`,
    outletCode: `SAMPLE-${i}`,
    ...(i === 101 ? { routeId: "r1" } : {}),
  }));
  state.rosters = {
    t1: rows,
    t2: [
      {
        _id: "a-other",
        outletId: "other",
        territoryId: "t2",
        outletName: "SAMPLE other territory",
        outletCode: "OTHER",
      },
    ],
  };
  state.namesPage = rows
    .slice(0, 100)
    .map((r) => ({ _id: r.outletId, name: r.outletName }));
});

it("names all 102 roster stores without any global names page, and keeps route/served filters", () => {
  const d = { ...detail, servedTerritoryIds: ["t1"], servedRouteIds: [] };
  render(d);
  expect(options().match(/<option /g)).toHaveLength(103); // plus the unselected prompt
  expect(options()).toContain("SAMPLE store 100");
  expect(options()).toContain("SAMPLE store 101");
  expect(options()).not.toContain("Store unavailable");
  expect(state.queries.some((q) => q.name === "outlets/queries:list")).toBe(
    false,
  );
  // Advancing a global page must not change the roster's labels.
  state.namesPage = [{ _id: "o-100", name: "Unrelated global page" }];
  render(d);
  expect(options()).toContain("SAMPLE store 0");
  expect(options()).not.toContain("Unrelated global page");
  change("Coverage route filter", "r1");
  render(d);
  expect(options()).toContain("SAMPLE store 101");
  expect(options()).not.toContain("SAMPLE store 100");
  change("Coverage territory filter", "t2");
  render(d);
  expect(options()).not.toContain("SAMPLE other territory");
});

it("keeps unsaved selected labels through territory A → B → A without adding labels to saved payloads", async () => {
  render();
  change("Add plan outlet", "o-101");
  render();
  click("Add outlet to plan");
  render();
  expect(options()).not.toContain("SAMPLE store 101"); // already in the draft
  change("Coverage territory filter", "t2");
  render();
  expect(options()).toContain("SAMPLE other territory");
  expect(options()).not.toContain("SAMPLE store 0");
  change("Coverage territory filter", "");
  const all = render();
  expect(all).toContain("SAMPLE store 101");
  expect(all).not.toContain("Store unavailable");
  change("Coverage territory filter", "t1");
  render();
  expect(options()).toContain("SAMPLE store 100");
  expect(options()).not.toContain("SAMPLE store 101");
  click("Save dated slots");
  await vi.waitFor(() => expect(state.mutate).toHaveBeenCalledTimes(1));
  const payload = state.mutate.mock.calls[0] as unknown as [
    { outlets: Props[]; slots: unknown[] },
  ];
  expect(payload[0].outlets[0]).toMatchObject({
    outletId: "o-101",
    territoryId: "t1",
    routeId: "r1",
  });
  expect(payload[0].outlets[0]).not.toHaveProperty("outletName");
  expect(payload[0].outlets[0]).not.toHaveProperty("outletCode");
});

it("names saved stores outside the selected territory and still prefers approved historical names", () => {
  const d = {
    ...detail,
    outlets: [
      {
        outletId: "saved",
        territoryId: "t2",
        outletName: "SAMPLE saved store",
        outletCode: "SAVED",
        frequency: "weekly",
        preferredWeekdays: [],
        customLocalDates: [],
        requiredObjectives: [],
        priority: 1,
        expectedDurationMinutes: 30,
      },
    ],
  } as unknown as typeof detail;
  render(d);
  change("Coverage territory filter", "");
  expect(render(d)).toContain("SAMPLE saved store");
  state.values = [];
  const approved = {
    ...d,
    plan: { ...d.plan, status: "approved" },
    slots: [
      {
        slotKey: "old",
        serviceDate: "2030-12-02",
        kind: "outlet_visit",
        outletId: "saved",
        sequence: 1,
        requiredObjectives: [],
        intents: [],
        expectedDurationMinutes: 30,
        approvedSnapshot: {
          outletId: "saved",
          outletName: "SAMPLE frozen name",
          outletCode: "OLD",
          territoryId: "t2",
          territoryCode: "T2",
        },
      },
    ],
  } as unknown as typeof detail;
  const html = render(approved);
  expect(html).toContain("SAMPLE frozen name");
  expect(html).not.toContain("SAMPLE saved store");
});
