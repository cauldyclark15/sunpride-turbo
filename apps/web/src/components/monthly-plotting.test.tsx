import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { PlottingContext, SlotInput } from "./coverage-model";
import { MonthlyPlotting } from "./monthly-plotting";

type Props = Record<string, unknown>;
const state = vi.hoisted(() => ({
  values: [] as unknown[],
  index: 0,
  controls: [] as { type: string; props: Props }[],
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = state.index++;
    if (!(i in state.values)) state.values[i] = initial;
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
      if (typeof args[0] === "string")
        state.controls.push({ type: args[0], props: args[1] as Props });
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
vi.mock("./coverage-data", () => ({ useCoverageQuery: () => undefined }));
vi.mock("../lib/api", () => ({
  useApi: () => ({
    data: {
      canManage: false,
      distributionChannels: [
        {
          id: "channel",
          name: "SAMPLE selected channel",
          code: "01",
          salesOrgCode: "1000",
        },
        {
          id: "other",
          name: "SAMPLE other channel",
          code: "02",
          salesOrgCode: "1000",
        },
      ],
      activities: [
        {
          activityId: "shared",
          name: "SAMPLE shared task",
          active: true,
          distributionChannelIds: ["channel"],
        },
        {
          activityId: "route",
          name: "SAMPLE route task",
          active: true,
          distributionChannelIds: ["channel"],
        },
        {
          activityId: "foreign",
          name: "SAMPLE foreign task",
          active: true,
          distributionChannelIds: ["other"],
        },
      ],
      routines: [
        {
          routineId: "routine",
          name: "SAMPLE routine",
          activityIds: ["route"],
          active: true,
        },
      ],
    },
  }),
  useLive: vi.fn(),
  apiFetch: vi.fn(),
  useMutate: () => ({ mutate: vi.fn() }),
}));

const context: PlottingContext = {
  assigneeProfileId: "sample",
  assigneeName: "SAMPLE seller",
  distributionChannel: "SAMPLE",
  territories: [],
  dateFrom: "2027-01-01",
  dateTo: "2027-01-31",
  outlets: ["Alpha", "Bravo", "Charlie"].map((name, i) => ({
    outletId: name,
    outletCode: `S${i + 1}`,
    outletName: `SAMPLE ${name}`,
    territoryId: "sample",
    required: 2,
    cadence: "monthly",
    intervalDays: null,
    expectedDurationMinutes: 30,
    requiredObjectives: [],
  })),
};
let slots: SlotInput[];
let readOnly: boolean;
let current: PlottingContext;
const render = (distributionChannelId = "channel") => {
  state.index = 0;
  state.controls = [];
  return renderToStaticMarkup(
    createElement(MonthlyPlotting, {
      context: current,
      distributionChannelId,
      distributionChannelName: "SAMPLE selected channel",
      slots,
      readOnly,
      onChange: (next) => {
        slots = next;
      },
    }),
  );
};
const control = (label: string) => {
  const c = state.controls.find((c) => c.props["aria-label"] === label);
  expect(c, label).toBeDefined();
  return c!.props;
};
const click = (label: string) =>
  (control(label).onClick as (e: { stopPropagation: () => void }) => void)({
    stopPropagation() {},
  });
const textClick = (text: string) => {
  const c = state.controls.find(
    (c) => c.type === "button" && c.props.children === text,
  );
  expect(c, text).toBeDefined();
  (c!.props.onClick as () => void)();
};
const choices = () =>
  state.controls.filter(
    (c) =>
      c.type === "button" &&
      String(c.props["aria-label"]).startsWith("Choose "),
  );
const search = (value: string) => {
  const input = state.controls.find(
    (c) => c.type === "input" && c.props.type === "search",
  )!;
  (input.props.onChange as (e: { target: { value: string } }) => void)({
    target: { value },
  });
};
beforeEach(() => {
  state.values = [];
  slots = [];
  readOnly = false;
  current = context;
});

it("grows date boards with multiple selectable cards and separate daily order controls", () => {
  render();
  click("Choose S1 · SAMPLE Alpha");
  render();
  expect(control("Choose S1 · SAMPLE Alpha")["aria-pressed"]).toBe(true);
  expect(control("Choose S1 · SAMPLE Alpha").className).toContain(
    "ring-primary",
  );
  click("Plot selected store on 2027-01-02");
  render();
  click("Choose S2 · SAMPLE Bravo");
  render();
  click("Plot selected store on 2027-01-02");
  render();
  expect(slots.map((s) => [s.outletId, s.sequence])).toEqual([
    ["Alpha", 1],
    ["Bravo", 2],
  ]);
  expect(control("Date board 2027-01-02").className).toContain("ring-primary");
  expect(control("Plotting calendar").className).not.toMatch(/max-h|overflow/);
  click("Select S1 on 2027-01-02");
  render();
  expect(control("Select S1 on 2027-01-02")["aria-pressed"]).toBe(true);
  expect(control("Select S2 on 2027-01-02")["aria-pressed"]).toBe(false);
  click("Move S2 earlier on 2027-01-02");
  render();
  expect(slots.find((s) => s.outletId === "Bravo")?.sequence).toBe(1);
  click("Select date 2027-01-03");
  render();
  expect(control("Select date 2027-01-03")["aria-pressed"]).toBe(true);
  expect(control("Select date 2027-01-02")["aria-pressed"]).toBe(false);
  expect(control("Select S1 on 2027-01-02")["aria-pressed"]).toBe(false);
  // The blank board and card body are selection targets too, not just their labels.
  const blank = {};
  (control("Date board 2027-01-04").onClick as (e: unknown) => void)({
    target: blank,
    currentTarget: blank,
  });
  render();
  expect(control("Select date 2027-01-04")["aria-pressed"]).toBe(true);
  (state.controls.find((c) => c.type === "li")!.props.onClick as () => void)();
  render();
  expect(control("Select S2 on 2027-01-02")["aria-pressed"]).toBe(true);
  expect(control("Select date 2027-01-02")["aria-pressed"]).toBe(true);
  expect(slots).toHaveLength(2); // selecting does not add an accidental stop
});

it("collapses the panel and adds multiple searched stores through (+) without reopening", () => {
  render();
  textClick("Collapse store panel");
  render();
  expect(
    state.controls.some(
      (c) => c.props["aria-label"] === "Assigned store cards",
    ),
  ).toBe(false);
  click("Add stores on 2027-01-05");
  render();
  expect(state.controls.some((c) => c.type === "dialog")).toBe(true);
  const picker = state.controls.find((c) => c.type === "dialog")!.props;
  (picker.onClose as (e: unknown) => void)({ currentTarget: { open: true } });
  render();
  expect(state.controls.some((c) => c.type === "dialog")).toBe(true);
  search("bRaV");
  render();
  expect(choices().map((c) => c.props["aria-label"])).toEqual([
    "Choose S2 · SAMPLE Bravo",
  ]);
  click("Choose S2 · SAMPLE Bravo");
  render();
  expect(slots[0]).toMatchObject({
    outletId: "Bravo",
    serviceDate: "2027-01-05",
    sequence: 1,
  });
  expect(render()).toContain("No available stores match your search");
  search("S3");
  render();
  click("Choose S3 · SAMPLE Charlie");
  render();
  expect(slots).toHaveLength(2);
  textClick("Done");
  render();
  expect(state.controls.some((c) => c.type === "dialog")).toBe(false);
  textClick("Expand store panel");
  render();
  expect(control("Assigned store cards")).toBeDefined();
  expect(slots.map((s) => s.outletId)).toEqual(["Bravo", "Charlie"]);
});

it("keeps spacing, required counts, same-day duplicate rules and removal recovery in the picker", () => {
  current = {
    ...context,
    outlets: [{ ...context.outlets[0]!, intervalDays: 15 }],
  };
  render();
  textClick("Collapse store panel");
  render();
  click("Add stores on 2027-01-01");
  render();
  click("Choose S1 · SAMPLE Alpha");
  expect(render()).toContain(
    "All assigned stores are already on this date or fully scheduled",
  );
  textClick("Done");
  render();
  click("Add stores on 2027-01-08");
  render();
  click("Choose S1 · SAMPLE Alpha");
  expect(render()).toContain("allow at least 15 days");
  expect(slots).toHaveLength(1);
  textClick("Done");
  render();
  click("Add stores on 2027-01-16");
  render();
  click("Choose S1 · SAMPLE Alpha");
  render();
  expect(slots).toHaveLength(2);
  textClick("Done");
  render();
  click("Add stores on 2027-01-31");
  render();
  expect(choices()).toHaveLength(0); // required monthly count includes earlier dates
  textClick("Done");
  render();
  click("Remove S1 on 2027-01-16");
  render();
  click("Add stores on 2027-01-31");
  render();
  expect(choices()).toHaveLength(1);
});

it("leaves retained earlier visits readable but immutable and counts them when choosing stores", () => {
  current = {
    ...context,
    editableFrom: "2027-01-15",
    retainedSlots: [
      {
        slotKey: "retained",
        serviceDate: "2027-01-01",
        kind: "outlet_visit",
        outletId: "Alpha",
        sequence: 1,
        requiredObjectives: [],
        intents: [],
        expectedDurationMinutes: 30,
      },
    ],
    outlets: [{ ...context.outlets[0]!, required: 1 }],
  };
  render();
  expect(control("Add stores on 2027-01-01").disabled).toBe(true);
  expect(control("Select S1 on 2027-01-01")).toBeDefined();
  expect(
    state.controls.some(
      (c) => c.props["aria-label"] === "Remove S1 on 2027-01-01",
    ),
  ).toBe(false);
  textClick("Collapse store panel");
  render();
  click("Add stores on 2027-01-16");
  render();
  expect(choices()).toHaveLength(0);
});

it("shows period/count in the shared sidebar and searchable picker while enforcing each week's visits", () => {
  current = {
    ...context,
    outlets: [
      {
        ...context.outlets[0]!,
        required: 10,
        cadence: "weekly",
        visitsPerPeriod: 2,
        periods: [
          { from: "2027-01-01", to: "2027-01-07", required: 2 },
          { from: "2027-01-08", to: "2027-01-14", required: 2 },
          { from: "2027-01-15", to: "2027-01-21", required: 2 },
          { from: "2027-01-22", to: "2027-01-28", required: 2 },
          { from: "2027-01-29", to: "2027-01-31", required: 2 },
        ],
      },
    ],
  };
  expect(render()).toContain("weekly · 2 visits per period");
  click("Choose S1 · SAMPLE Alpha");
  render();
  click("Plot selected store on 2027-01-01");
  render();
  click("Plot selected store on 2027-01-02");
  expect(slots).toHaveLength(2); // no inherited seven-day gap for two weekly visits
  render();
  textClick("Collapse store panel");
  render();
  click("Add stores on 2027-01-03");
  expect(render()).toContain("weekly · 2 visits per period");
  click("Choose S1 · SAMPLE Alpha");
  expect(render()).toContain(
    "plot 2 required visits from 2027-01-01 to 2027-01-07",
  );
  expect(slots).toHaveLength(2);
  textClick("Done");
  render();
  click("Add stores on 2027-01-08");
  render();
  click("Choose S1 · SAMPLE Alpha");
  expect(slots).toHaveLength(3);
  expect(slots[2]?.serviceDate).toBe("2027-01-08");
});

it("re-imports visit order without clearing activities already assigned to the same stop", async () => {
  current = { ...context, outlets: [context.outlets[0]!] };
  slots = ["2027-01-01", "2027-01-16"].map((date) => ({
    slotKey: `saved:${date}`,
    serviceDate: date,
    kind: "outlet_visit",
    outletId: "Alpha",
    sequence: 1,
    requiredObjectives: [],
    intents: [],
    expectedDurationMinutes: 30,
    storeWork: {
      routineName: "Agreed follow-up",
      activities: [{ activityId: date, name: `Collection ${date}` }],
    },
  }));
  const before = structuredClone(slots);
  render();
  const target = {
    files: [
      {
        size: 100,
        text: async () =>
          "Store Code,Visit Date,Sequence\nS1,2027-01-01,2\nS1,2027-01-16,3",
      },
    ],
    value: "plotting.csv",
  };
  await (
    control("Import plotting CSV").onChange as (e: unknown) => Promise<void>
  )({ target });
  expect(slots.map((s) => s.sequence)).toEqual([2, 3]);
  expect(slots.map((s) => s.slotKey)).toEqual(before.map((s) => s.slotKey));
  expect(slots.map((s) => s.storeWork)).toEqual(before.map((s) => s.storeWork));
  expect(target.value).toBe("");
  expect(render()).toContain("Imported visits are ready to review");
});

it("shows independent checklists immediately for every store/date and preserves selections through reorder and removal", () => {
  render();
  click("Choose S1 · SAMPLE Alpha");
  render();
  click("Plot selected store on 2027-01-02");
  render();
  click("Choose S2 · SAMPLE Bravo");
  render();
  click("Plot selected store on 2027-01-02");
  render();
  click("Choose S1 · SAMPLE Alpha");
  render();
  click("Plot selected store on 2027-01-09");
  const html = render();
  const first = "visit:Alpha:2027-01-02",
    second = "visit:Bravo:2027-01-02",
    later = "visit:Alpha:2027-01-09";
  expect(html).not.toContain("SAMPLE foreign task");
  expect(html).toContain("SAMPLE selected channel");
  for (const key of [first, second, later]) {
    expect(html).toContain(`Activity checklist ${key}`);
    expect(control(`SAMPLE shared task ${key}`).checked).toBe(false);
  }
  expect(html).not.toContain('aria-label="Activities at each stop"');
  (control(`SAMPLE shared task ${first}`).onChange as (e: unknown) => void)({
    target: { checked: true },
  });
  render();
  expect(control(`SAMPLE shared task ${first}`).checked).toBe(true);
  expect(control(`SAMPLE shared task ${second}`).checked).toBe(false);
  expect(control(`SAMPLE shared task ${later}`).checked).toBe(false);
  (control(`SAMPLE route task ${second}`).onChange as (e: unknown) => void)({
    target: { checked: true },
  });
  render();
  click("Move S2 earlier on 2027-01-02");
  render();
  expect(
    slots.find((s) => s.slotKey === first)?.storeWork?.activityIds,
  ).toEqual(["shared"]);
  expect(
    slots.find((s) => s.slotKey === second)?.storeWork?.activityIds,
  ).toEqual(["route"]);
  click("Remove S2 on 2027-01-02");
  render();
  expect(control(`SAMPLE shared task ${first}`).checked).toBe(true);
  readOnly = true;
  const frozen = render();
  expect(frozen).toContain("SAMPLE shared task");
  expect(
    state.controls.some(
      (c) => c.type === "input" && c.props.type === "checkbox",
    ),
  ).toBe(false);
});

it("filters a newly selected channel before its first save without inheriting the person's channel", () => {
  render();
  click("Choose S1 · SAMPLE Alpha");
  render();
  click("Plot selected store on 2027-01-02");
  const pending = render("other");
  expect(pending).toContain(
    "Activities for Distribution Channel: SAMPLE other channel",
  );
  expect(pending).toContain("SAMPLE foreign task");
  expect(pending).not.toContain("SAMPLE shared task");
  expect(pending).not.toContain("SAMPLE route task");
  expect(pending).not.toContain("SAMPLE routine");
  expect(slots[0]?.storeWork?.activities ?? []).toEqual([]);
  render("");
  expect(
    state.controls.some(
      (c) => c.type === "input" && c.props.type === "checkbox",
    ),
  ).toBe(false);
});

it("opens a full-size dated card and shares its live selection without changing other stops", () => {
  render();
  click("Choose S1 · SAMPLE Alpha");
  render();
  click("Plot selected store on 2027-01-02");
  render();
  click("Choose S2 · SAMPLE Bravo");
  render();
  click("Plot selected store on 2027-01-02");
  render();
  click("Choose S1 · SAMPLE Alpha");
  render();
  click("Plot selected store on 2027-01-09");
  render();
  click("Select S1 on 2027-01-02");
  const html = render();
  const dialog = control("Activity plan S1 on 2027-01-02");
  expect(dialog.className).toContain("max-w-5xl");
  (dialog.onClose as (e: unknown) => void)({ currentTarget: { open: true } });
  render();
  expect(control("Activity plan S1 on 2027-01-02")).toBeDefined();
  expect(html).toContain("Distribution Channel: SAMPLE");
  expect(html).toContain("Planned activities summary");
  for (const label of [
    "Store Code:",
    "Store Name:",
    "Date:",
    "Select Activities to be conducted",
  ])
    expect(html).toContain(label);
  expect(html).toContain("Save the plan to keep changes");
  const expanded = (label: string) =>
    state.controls.filter((c) => c.props["aria-label"] === label).at(-1)!.props;
  (
    expanded("SAMPLE shared task visit:Alpha:2027-01-02").onChange as (
      e: unknown,
    ) => void
  )({ target: { checked: true } });
  render();
  expect(
    slots.map((s) => s.storeWork?.activities.map((a) => a.activityId) ?? []),
  ).toEqual([["shared"], [], []]);
  expect(control("SAMPLE shared task visit:Alpha:2027-01-02").checked).toBe(
    true,
  );
  (expanded("Routine visit:Alpha:2027-01-02").onChange as (e: unknown) => void)(
    { target: { value: "routine" } },
  );
  render();
  expect(slots[0]?.storeWork?.activities.map((a) => a.activityId)).toEqual([
    "route",
    "shared",
  ]);
  click("Close activity plan");
  render();
  expect(state.controls.some((c) => c.type === "dialog")).toBe(false);
  click("Select S2 on 2027-01-02");
  render();
  expect(control("Activity plan S2 on 2027-01-02")).toBeDefined();
  expect(expanded("SAMPLE shared task visit:Bravo:2027-01-02").checked).toBe(
    false,
  );
  (control("Activity plan S2 on 2027-01-02").onCancel as () => void)();
  render();
  expect(state.controls.some((c) => c.type === "dialog")).toBe(false);
  click("Select S1 on 2027-01-02");
  render();
  expect(expanded("SAMPLE shared task visit:Alpha:2027-01-02").checked).toBe(
    true,
  );
  textClick("Done");
  render();
  expect(state.controls.some((c) => c.type === "dialog")).toBe(false);
  expect(slots).toHaveLength(3);
});

it("keeps full-size views of retained and approved visits read-only with their saved names", () => {
  const retained: SlotInput = {
    slotKey: "retained",
    serviceDate: "2027-01-01",
    kind: "outlet_visit",
    outletId: "Alpha",
    sequence: 1,
    requiredObjectives: [],
    intents: [],
    expectedDurationMinutes: 30,
    storeWork: {
      activities: [{ activityId: "retired", name: "SAMPLE agreed old task" }],
    },
  };
  current = {
    ...context,
    editableFrom: "2027-01-15",
    retainedSlots: [retained],
  };
  render();
  click("Select S1 on 2027-01-01");
  const retainedHtml = render();
  expect(retainedHtml).toContain("SAMPLE agreed old task");
  expect(control("Activity plan S1 on 2027-01-01")).toBeDefined();
  expect(retainedHtml.match(/<dialog[\s\S]*?<\/dialog>/)?.[0]).not.toContain(
    "<input",
  );
  expect(retainedHtml).toContain("This visit is read-only.");
  textClick("Back to Date Board");
  render();
  readOnly = true;
  current = context;
  slots = [retained];
  render();
  click("Select S1 on 2027-01-01");
  expect(render()).toContain("SAMPLE agreed old task");
  expect(state.controls.some((c) => c.type === "input")).toBe(false);
  expect(slots).toEqual([retained]);
});

it("cannot edit an approved plan through either card actions, drops or (+)", () => {
  readOnly = true;
  render();
  expect(control("Add stores on 2027-01-01").disabled).toBe(true);
  expect(choices().every((c) => c.props.disabled)).toBe(true);
  (control("Date board 2027-01-01").onDrop as (e: unknown) => void)({
    preventDefault() {},
    dataTransfer: { getData: () => "Alpha" },
  });
  expect(slots).toEqual([]);
});
