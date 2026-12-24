import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fixtureName as getFunctionName } from "./master-data/fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Id } from "./master-data/model";
import { TerritoryAdmin, performTerritoryAction } from "./territory-admin";
import { RouteAdmin, performRouteAction } from "./route-admin";

afterEach(() => vi.restoreAllMocks());

const state = vi.hoisted(() => ({
  values: {} as Record<string, unknown>,
  calls: [] as { name: string; args: unknown }[],
  selection: "" as string,
  action: "" as string,
  error: "" as string,
  nullIndex: 0,
  effectiveDate: "",
  mode: "territory" as "territory" | "route",
  noSalesperson: false,
  assigned: {} as Record<string, unknown[]>,
  personOptions: undefined as unknown,
  removal: { assignmentId: "", name: "" },
  buttons: [] as {
    children: React.ReactNode;
    onPress?: () => void;
  }[],
}));
vi.mock("./customers/customer-record-drawer", () => ({
  CustomerRecordDrawer: () => null,
}));
vi.mock("./list-page/table-location", () => ({
  useTableLocation: () =>
    new URLSearchParams(
      state.noSalesperson ? "territories.salesperson=No salesperson" : "",
    ),
  setTableLocation: vi.fn(),
}));
vi.mock("./master-data/api", async (original) => ({
  ...(await original<typeof import("./master-data/api")>()),
  useQuery: (ref: unknown, args: unknown) => {
    const name = getFunctionName(ref as never);
    state.calls.push({ name, args });
    if (
      name === "people/queries:list" &&
      args !== "skip" &&
      (args as { territoryId?: string }).territoryId
    )
      return state.personOptions;
    if (
      name === "territories/queries:salespeopleAt" &&
      args !== "skip" &&
      Object.keys(state.assigned).length
    )
      return (
        state.assigned[(args as { territoryId: string }).territoryId] ?? []
      );
    if (
      name === "territories/queries:list" &&
      Object.keys(state.assigned).length
    ) {
      const result = state.values[name] as { page: { _id: string }[] };
      return {
        ...result,
        page: result.page.map((row) => ({
          ...row,
          salespersonNames: state.assigned[row._id]?.length
            ? "Assigned salesperson"
            : undefined,
        })),
      };
    }
    return state.values[name];
  },
  useMutation: () => vi.fn(),
}));
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      if (initial === false && state.noSalesperson) return [true, vi.fn()];
      if (initial && typeof initial === "object" && "assignmentId" in initial)
        return [
          state.removal,
          (value: typeof state.removal) => {
            state.removal = value;
          },
        ];
      if (initial === null) {
        state.nullIndex++;
        if (state.nullIndex === (state.mode === "route" ? 3 : 2))
          return [
            state.action || null,
            (value: string | null) => {
              state.action = value ?? "";
            },
          ];
        if (state.selection) return [state.selection, vi.fn()];
      }
      if (initial === "") {
        // The date in the salesperson form is that component's only "" state;
        // name the component instead of counting the tables' search boxes.
        if (
          state.effectiveDate &&
          new Error().stack!.includes("at TerritorySalespersonField ")
        )
          return [state.effectiveDate, vi.fn()];
        if (state.error) return [state.error, vi.fn()];
      }
      return [
        typeof initial === "function" ? (initial as () => unknown)() : initial,
        vi.fn(),
      ];
    },
  };
});
vi.mock("@heroui/react", async (original) => ({
  ...(await original<typeof import("@heroui/react")>()),
  Button: ({
    children,
    isDisabled,
    isPending,
    onPress,
    ...props
  }: {
    children: React.ReactNode;
    isDisabled?: boolean;
    isPending?: boolean;
    onPress?: () => void;
    [key: string]: unknown;
  }) => {
    state.buttons.push({ children, onPress });
    return createElement(
      "button",
      { ...props, disabled: isDisabled || isPending },
      children,
    );
  },
}));
const form = (values: Record<string, string | string[]>) =>
  ({
    get: (name: string) =>
      Array.isArray(values[name])
        ? ((values[name] as string[])[0] ?? null)
        : (values[name] ?? null),
    getAll: (name: string) =>
      Array.isArray(values[name])
        ? (values[name] as string[])
        : values[name]
          ? [values[name] as string]
          : [],
  }) as Pick<FormData, "get" | "getAll">;
const id = <T extends "routes" | "territories">(value: string) =>
  value as Id<T>;
const territory = {
  _id: id<"territories">("territory"),
  code: "NCR",
  name: "Metro territory",
  status: "active",
  effectiveFrom: 0,
};
const route = {
  _id: id<"routes">("route"),
  code: "R1",
  name: "Monday beat",
  status: "active",
  effectiveFrom: 0,
  weekdayTemplate: [1],
  cycleDays: 7,
};
const render = (node: React.ReactNode) => {
  state.nullIndex = 0;
  state.buttons = [];
  return renderToStaticMarkup(node);
};
beforeEach(() => {
  state.selection = "";
  state.action = "";
  state.error = "";
  state.calls = [];
  state.noSalesperson = false;
  state.assigned = {};
  state.personOptions = undefined;
  state.effectiveDate = "";
  state.removal = { assignmentId: "", name: "" };
  state.mode = "territory";
  state.values = {
    "lib/capabilities:currentPermissions": {
      capabilities: [
        "territory.read",
        "territory.manage",
        "route.read",
        "route.manage",
      ],
      scopeUnitIds: ["unit"],
    },
    "territories/queries:list": {
      page: [territory],
      continueCursor: "",
      isDone: true,
    },
    "territories/queries:detail": { territory, owner: { orgUnitId: "unit" } },
    "territories/queries:salespeopleAt": [],
    "territories/queries:ownershipHistory": [],
    "territories/routes:list": {
      page: [route],
      continueCursor: "",
      isDone: true,
    },
    "territories/routes:detail": {
      route,
      territory: { territoryId: territory._id },
      salespeople: [],
    },
    "territories/routes:history": { territories: [], salespeople: [] },
    "org/queries:tree": [
      { _id: "unit", code: "NCR", name: "Metro", status: "active" },
    ],
    "people/queries:list": { page: [], continueCursor: "", isDone: true },
  };
});
describe("unmounted territory and route administration", () => {
  it("SP-0422 row Edit waits for that row's saved details before showing a form that can be saved", () => {
    state.action = "edit";
    const cases = [
      {
        mode: "territory" as const,
        node: TerritoryAdmin,
        key: "territories/queries:detail",
        selection: territory._id as string,
        other: { territory: { ...territory, _id: "other" }, owner: null },
        saved: {
          territory,
          owner: null,
          coverage: [{ _id: "c", name: "Cebu City", municipalityCode: "0722" }],
        },
        proof: "0722",
      },
      {
        mode: "route" as const,
        node: RouteAdmin,
        key: "territories/routes:detail",
        selection: route._id as string,
        other: {
          route: { ...route, _id: "other" },
          territory: null,
          salespeople: [],
        },
        saved: { route, territory: null, salespeople: [] },
        proof: 'checked=""',
      },
    ];
    for (const c of cases) {
      state.mode = c.mode;
      state.selection = c.selection;
      for (const waiting of [undefined, c.other]) {
        state.values[c.key] = waiting;
        const html = render(createElement(c.node));
        expect(html).toContain("Loading saved details");
        expect(html).not.toContain('name="reason"');
      }
      state.values[c.key] = c.saved;
      const html = render(createElement(c.node));
      expect(html).not.toContain("Loading saved details");
      expect(html).toContain('name="reason"');
      expect(html).toContain(c.proof);
    }
  });
  it("SP-0271 refuses missing reasons for every territory action before calling a mutation", async () => {
    const actions = {
      create: vi.fn(),
      edit: vi.fn(),
      transferOwner: vi.fn(),
      assignSalesperson: vi.fn(),
      endSalespersonAssignment: vi.fn(),
      deactivate: vi.fn(),
    };
    for (const action of [
      "create",
      "edit",
      "transfer",
      "assign",
      "end",
      "deactivate",
    ] as const) {
      await expect(
        performTerritoryAction(
          action,
          form({ reason: "  " }),
          actions,
          territory._id,
        ),
      ).rejects.toThrow("Select a reason for this territory change.");
    }
    for (const mutation of Object.values(actions))
      expect(mutation).not.toHaveBeenCalled();
  });
  it("SP-0217 calls the owner a branch in create and transfer forms", () => {
    state.action = "create";
    const add = render(createElement(TerritoryAdmin));
    expect(add).toContain("Owning branch");
    expect(add).toContain("Select branch");
    expect(add).toContain('name="orgUnitId"');
    expect(add).not.toContain("Owning unit");
    state.selection = territory._id;
    state.action = "transfer";
    const transfer = render(createElement(TerritoryAdmin));
    expect(transfer).toContain("Move to another branch");
    expect(transfer).toContain("Owning branch");
  });
  it("SP-0319 offers an optional salesperson while creating, with no second effective date", () => {
    state.action = "create";
    state.values["people/queries:list"] = {
      page: [{ _id: "new-seller", name: "Sample salesperson" }],
      continueCursor: "",
      isDone: true,
    };
    const html = render(createElement(TerritoryAdmin));
    expect(html).toContain("Assign Salesperson");
    expect(html).toContain("Sample salesperson");
    const picker = html.match(
      /<select[^>]*name="profileId"[^>]*>[\s\S]*?<\/select>/,
    )?.[0];
    expect(picker).toContain("No salesperson assigned");
    expect(picker).not.toContain('required=""');
    expect(html.match(/name="effectiveDate"/g)).toHaveLength(1);
    expect(state.calls).toContainEqual({
      name: "people/queries:list",
      args: {
        territorySalesperson: true,
        orgUnitId: "unit",
        asOf: expect.any(Number),
        paginationOpts: { numItems: 50, cursor: null },
      },
    });
  });
  it("SP-0319 submits salesperson and territory in one create and propagates refusal without a separate assignment", async () => {
    const actions = {
      create: vi.fn().mockResolvedValue("new-territory"),
      edit: vi.fn(),
      transferOwner: vi.fn(),
      assignSalesperson: vi.fn(),
      endSalespersonAssignment: vi.fn(),
      deactivate: vi.fn(),
    };
    const data = form({
      name: "Sample territory",
      orgUnitId: "unit",
      profileId: " salesperson ",
      effectiveDate: "2099-01-01",
      endDate: "2099-02-01",
      reason: "Realignment of Agents",
    });
    await performTerritoryAction("create", data, actions);
    expect(actions.create).toHaveBeenCalledExactlyOnceWith({
      name: "Sample territory",
      orgUnitId: "unit",
      profileId: "salesperson",
      channel: undefined,
      boundaryGeoJson: undefined,
      effectiveFrom: Date.parse("2098-12-31T16:00:00Z"),
      effectiveTo: Date.parse("2099-01-31T16:00:00Z"),
      reason: "Realignment of Agents",
    });
    expect(actions.assignSalesperson).not.toHaveBeenCalled();
    actions.create.mockRejectedValueOnce(new Error("Person is not active"));
    await expect(
      performTerritoryAction("create", data, actions),
    ).rejects.toThrow("Person is not active");
    expect(actions.assignSalesperson).not.toHaveBeenCalled();
  });
  it("uses territory-filtered people rather than the company-wide first page for assignment", () => {
    state.selection = territory._id;
    state.action = "assign";
    state.values["lib/capabilities:currentPermissions"] = {
      capabilities: ["territory.read", "territory.manage"],
      scopeUnitIds: ["unit", "sibling", "child"],
    };
    state.values["people/queries:list"] = {
      page: [
        {
          _id: "outsider",
          name: "Sibling salesperson",
          status: "active",
          orgUnitId: "sibling",
        },
      ],
      continueCursor: "outsider",
      isDone: false,
    };
    state.personOptions = {
      page: [
        { _id: "seller", name: "Owner salesperson" },
        { _id: "child-seller", name: "Child unit salesperson" },
      ],
      continueCursor: "child-seller",
      isDone: false,
    };
    const html = render(createElement(TerritoryAdmin));
    const options = html.match(
      /<select[^>]*name="profileId"[^>]*>[\s\S]*?<\/select>/,
    )?.[0];
    expect(options).toContain("Owner salesperson");
    expect(options).toContain("Child unit salesperson");
    expect(options).not.toContain("Sibling salesperson");
    expect(html).toContain("Search salespeople");
    expect(html).toContain("Salespeople pages");
    expect(state.calls).toContainEqual({
      name: "people/queries:list",
      args: {
        territoryId: territory._id,
        paginationOpts: { numItems: 50, cursor: null },
      },
    });
  });
  it("filters at the selected Manila effective date with only one required date control", () => {
    state.selection = territory._id;
    state.action = "assign";
    state.effectiveDate = "2099-01-02";
    const html = render(createElement(TerritoryAdmin));
    expect(state.calls).toContainEqual({
      name: "people/queries:list",
      args: {
        territoryId: territory._id,
        asOf: Date.parse("2099-01-01T16:00:00Z"),
        paginationOpts: { numItems: 50, cursor: null },
      },
    });
    expect(html.match(/name="effectiveDate"/g)).toHaveLength(1);
    const date = html.match(/<input[^>]*name="effectiveDate"[^>]*>/)?.[0];
    expect(date).toContain('type="date"');
    expect(date).toContain('required=""');
    expect(date).toContain('value="2099-01-02"');
  });
  it("keeps the assignment picker empty while loading or when the owning unit has no active people", () => {
    state.selection = territory._id;
    state.action = "assign";
    const loading = render(createElement(TerritoryAdmin));
    expect(loading).toContain("Loading salespeople…");
    expect(loading).toMatch(
      /<select[^>]*name="profileId"[^>]*required=""[^>]*aria-busy="true"/,
    );
    state.personOptions = { page: [], continueCursor: "", isDone: true };
    const empty = render(createElement(TerritoryAdmin));
    expect(empty).toContain(
      "No active people found in this territory’s owning branch.",
    );
    expect(empty).not.toContain("Loading salespeople…");
    expect(empty).toMatch(
      /<select[^>]*name="profileId"[^>]*required=""[^>]*><option value="" selected="">Select person<\/option><\/select>/,
    );
  });
  it("SP-0305 offers an optional new salesperson in removal with one shared effective date", () => {
    state.selection = territory._id;
    state.action = "end";
    state.removal = {
      assignmentId: "old-assignment",
      name: "Original salesperson",
    };
    state.effectiveDate = "2099-01-02";
    state.values["territories/queries:salespeopleAt"] = [
      {
        _id: "old-assignment",
        profileId: "old-person",
        personName: "Original salesperson",
        kind: "primary",
      },
    ];
    state.personOptions = {
      page: [
        { _id: "old-person", name: "Original salesperson" },
        { _id: "new-person", name: "Replacement salesperson" },
      ],
      continueCursor: "new-person",
      isDone: false,
    };
    const html = render(createElement(TerritoryAdmin));
    expect(html).toContain("Remove salesperson: Original salesperson");
    expect(html).toContain("New salesperson (optional)");
    expect(html).toContain(
      "Leave blank to remove without assigning a replacement.",
    );
    const picker = html.match(
      /<select[^>]*name="replacementProfileId"[^>]*>[\s\S]*?<\/select>/,
    )?.[0];
    expect(picker).toContain("Replacement salesperson");
    expect(picker).toContain(
      '<option value="" selected="">No new salesperson</option>',
    );
    expect(picker).not.toContain("Original salesperson");
    expect(picker).not.toContain('required=""');
    expect(html.match(/name="effectiveDate"/g)).toHaveLength(1);
    expect(html).toContain("Search salespeople");
    expect(html).toContain("Salespeople pages");
    expect(state.calls).toContainEqual({
      name: "people/queries:list",
      args: {
        territoryId: territory._id,
        asOf: Date.parse("2099-01-01T16:00:00Z"),
        paginationOpts: { numItems: 50, cursor: null },
      },
    });
  });
  it.each([undefined, { page: [], continueCursor: "", isDone: true }])(
    "SP-0305 still allows removal when replacement choices are loading or empty (%j)",
    (options) => {
      state.selection = territory._id;
      state.action = "end";
      state.removal = {
        assignmentId: "old-assignment",
        name: "Original salesperson",
      };
      state.personOptions = options;
      const html = render(createElement(TerritoryAdmin));
      expect(html).toContain("No new salesperson");
      expect(html).not.toMatch(/name="replacementProfileId"[^>]*required=""/);
      expect(html).not.toMatch(/disabled=""[^>]*>Save<\/button>/);
    },
  );
  it("SP-0305 submits replacement and removal together and propagates a failed save", async () => {
    const actions = {
      create: vi.fn(),
      edit: vi.fn(),
      transferOwner: vi.fn(),
      assignSalesperson: vi.fn(),
      endSalespersonAssignment: vi.fn(),
      deactivate: vi.fn(),
    };
    const data = form({
      assignmentId: "old-assignment",
      replacementProfileId: "new-person",
      effectiveDate: "2099-01-02",
      reason: "Realignment of Agents",
    });
    await performTerritoryAction("end", data, actions, territory._id);
    expect(actions.endSalespersonAssignment).toHaveBeenCalledExactlyOnceWith({
      assignmentId: "old-assignment",
      replacementProfileId: "new-person",
      effectiveTo: Date.parse("2099-01-01T16:00:00Z"),
      reason: "Realignment of Agents",
    });
    expect(actions.assignSalesperson).not.toHaveBeenCalled();
    actions.endSalespersonAssignment.mockRejectedValueOnce(
      new Error("Person is not active"),
    );
    await expect(
      performTerritoryAction("end", data, actions, territory._id),
    ).rejects.toThrow("Person is not active");
    expect(actions.assignSalesperson).not.toHaveBeenCalled();
  });
  it("does not fetch assignment options outside salesperson forms", () => {
    render(createElement(TerritoryAdmin));
    expect(state.calls).not.toContainEqual({
      name: "people/queries:list",
      args: expect.objectContaining({ territoryId: expect.any(String) }),
    });
  });
  it.each(["create", "edit"])(
    "renders outlined text fields in the territory %s form without changing required fields",
    (action) => {
      state.action = action;
      if (action === "edit") state.selection = territory._id;
      const html = render(createElement(TerritoryAdmin));
      const fields = [...html.matchAll(/<input\b[^>]*>/g)].map(([tag]) => tag);
      expect(html).not.toContain('name="code"');
      if (action === "create") {
        expect(html).toContain("generated automatically");
        expect(html).not.toContain("TR000001");
        expect(html).toMatch(
          /name="orgUnitId"[\s\S]*?<option value="unit" selected="">/,
        );
      }
      for (const name of ["name"]) {
        const field = fields.find((tag) => tag.includes(`name="${name}"`));
        expect(field).toBeDefined();
        // Use the real HeroUI input: its default style removes the native border.
        expect(field).toContain('data-slot="input"');
        expect(field).toMatch(/class="[^"]*\bborder border-border\b/);
        expect(field).toContain('required=""');
      }
      expect(html).toContain("Distribution Channel");
      const channel = html.match(/<select\b[^>]*name="channel"[^>]*>/)?.[0];
      expect(channel).toBeDefined();
      expect(channel).not.toContain('required=""');
      expect(fields.some((tag) => tag.includes('name="channel"'))).toBe(false);
      expect(html).toContain('name="boundaryGeoJson"');
      expect(html).toContain('name="reason"');
      expect(html).toContain('name="reason" required=""');
      expect(html).toContain("Reason (required)");
      if (action === "create") {
        expect(html).toContain('name="orgUnitId" required=""');
        expect(html).toContain('type="date" required="" name="effectiveDate"');
        expect(html).toContain('type="date" name="endDate"');
      } else {
        expect(html).toContain('value="Metro territory"');
      }
    },
  );
  it("filters each listed territory by its own current salesperson assignment", () => {
    const empty = {
      ...territory,
      _id: id<"territories">("empty"),
      name: "Unstaffed territory",
    };
    state.values["territories/queries:list"] = {
      page: [territory, empty],
      continueCursor: "",
      isDone: true,
    };
    state.noSalesperson = true;
    state.assigned = {
      [territory._id]: [{ profileId: "seller" }],
      [empty._id]: [],
    };
    const html = render(createElement(TerritoryAdmin));
    expect(html).toContain("Unstaffed territory");
    expect(html).not.toContain("Metro territory</button>");
    expect(
      state.calls.filter(
        (call) =>
          call.name === "territories/queries:salespeopleAt" &&
          call.args !== "skip",
      ),
    ).toHaveLength(0);
  });
  it("renders scoped territory list and owner detail, with capability-gated controls", () => {
    const html = render(createElement(TerritoryAdmin));
    expect(html).toContain("Metro territory");
    expect(html).toContain("No salesperson");
    expect(html).toContain("Salesperson");
    expect(html).toContain("Type");
    expect(html).toContain("Location");
    expect(state.calls).toContainEqual({
      name: "territories/queries:list",
      args: { allPages: true },
    });
    state.values["lib/capabilities:currentPermissions"] = {
      capabilities: ["territory.read"],
      scopeUnitIds: [],
    };
    expect(html).toContain('data-testid="list-add"');
    expect(html).toMatch(/>Edit<\/button>/);
    // without territory.manage there is nothing to add (permission unchanged)
    expect(render(createElement(TerritoryAdmin))).not.toContain(
      'data-testid="list-add"',
    );
  });
  it("lists all routes before a territory is picked, with Add route enabled and Edit per row", () => {
    state.mode = "route";
    const html = render(createElement(RouteAdmin));
    expect(html).toContain("Territory");
    expect(html).toContain("Monday beat");
    expect(html).toContain('data-testid="list-add"');
    expect(html).not.toMatch(/disabled=""[^>]*data-testid="list-add"/);
    expect(html).toMatch(/>Edit<\/button>/);
    expect(state.calls).toContainEqual({
      name: "territories/routes:list",
      args: { allPages: true },
    });
  });
  it("picks the territory inside the Add route form", async () => {
    state.mode = "route";
    state.action = "create";
    const html = render(createElement(RouteAdmin));
    expect(html).toMatch(/<h3[^>]*>Add route<\/h3>/);
    expect(html).toMatch(/<select name="territoryId" required="">/);
    expect(html).toContain("Pick a territory");
    const create = vi.fn();
    await performRouteAction(
      "create",
      form({
        territoryId: territory._id,
        code: "R9",
        name: "Friday beat",
        effectiveDate: "2099-01-01",
        reason: "New beat",
      }),
      {
        create,
        edit: vi.fn(),
        move: vi.fn(),
        duplicateTemplate: vi.fn(),
        assignSalesperson: vi.fn(),
        endSalespersonAssignment: vi.fn(),
        deactivate: vi.fn(),
      },
    );
    expect(create.mock.calls[0]?.[0]).toMatchObject({
      territoryId: territory._id,
      code: "R9",
    });
  });
  it("renders route territory selector, scoped list, template and disabled controls without route.manage", () => {
    state.selection = territory._id;
    const html = render(createElement(RouteAdmin));
    expect(html).toContain("Metro territory");
    expect(html).toContain("Monday beat");
    expect(state.calls).toContainEqual({
      name: "territories/routes:list",
      args: { allPages: true },
    });
    state.values["lib/capabilities:currentPermissions"] = {
      capabilities: ["route.read"],
      scopeUnitIds: [],
    };
    expect(render(createElement(RouteAdmin))).not.toContain(
      'data-testid="list-add"',
    );
  });
  it("sends create, move and duplicate to correct mutations with reason and Manila UTC instant", async () => {
    const actions = {
      create: vi.fn(),
      edit: vi.fn(),
      move: vi.fn(),
      duplicateTemplate: vi.fn(),
      assignSalesperson: vi.fn(),
      endSalespersonAssignment: vi.fn(),
      deactivate: vi.fn(),
    };
    const date = "2099-01-01",
      effectiveFrom = Date.parse("2098-12-31T16:00:00Z");
    await performRouteAction(
      "create",
      form({
        territoryId: territory._id,
        code: "NEW",
        name: "New",
        weekday: ["1", "3"],
        cycleDays: "14",
        effectiveDate: date,
        endDate: "2099-01-08",
        reason: "  New coverage ",
      }),
      actions,
    );
    expect(actions.create).toHaveBeenCalledWith({
      territoryId: territory._id,
      code: "NEW",
      name: "New",
      weekdayTemplate: [1, 3],
      cycleDays: 14,
      effectiveFrom,
      effectiveTo: Date.parse("2099-01-07T16:00:00Z"),
      reason: "New coverage",
    });
    await performRouteAction(
      "move",
      form({
        territoryId: territory._id,
        effectiveDate: date,
        reason: "Rebalance",
      }),
      actions,
      route._id,
    );
    expect(actions.move).toHaveBeenCalledWith({
      routeId: route._id,
      territoryId: territory._id,
      effectiveFrom,
      reason: "Rebalance",
    });
    await performRouteAction(
      "duplicate",
      form({
        territoryId: territory._id,
        code: "COPY",
        name: "Copy",
        effectiveDate: date,
        reason: "Reuse",
      }),
      actions,
      route._id,
    );
    expect(actions.duplicateTemplate).toHaveBeenCalledWith({
      routeId: route._id,
      territoryId: territory._id,
      code: "COPY",
      name: "Copy",
      effectiveFrom,
      reason: "Reuse",
    });
  });
  it("accepts today's territory start without changing other actions or end-date rules", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-19T04:00:00Z"));
    const actions = {
      create: vi.fn(),
      edit: vi.fn(),
      transferOwner: vi.fn(),
      assignSalesperson: vi.fn(),
      endSalespersonAssignment: vi.fn(),
      deactivate: vi.fn(),
    };
    const values = {
      code: "TODAY",
      name: "Today's territory",
      channel: "General trade",
      orgUnitId: "unit",
      effectiveDate: "2026-11-19",
      endDate: "2026-11-20",
      reason: "Starts today",
      assignmentId: "assignment",
    };
    await performTerritoryAction("create", form(values), actions);
    expect(actions.create).toHaveBeenCalledWith({
      name: "Today's territory",
      channel: "General trade",
      boundaryGeoJson: undefined,
      orgUnitId: "unit",
      effectiveFrom: Date.parse("2026-11-18T16:00:00Z"),
      effectiveTo: Date.parse("2026-11-19T16:00:00Z"),
      reason: "Starts today",
    });
    actions.create.mockClear();
    await expect(
      performTerritoryAction(
        "create",
        form({ ...values, effectiveDate: "2026-11-18" }),
        actions,
      ),
    ).rejects.toThrow("Choose today or a future effective date.");
    await expect(
      performTerritoryAction(
        "create",
        form({ ...values, effectiveDate: "2026-02-30" }),
        actions,
      ),
    ).rejects.toThrow("Invalid date");
    await expect(
      performTerritoryAction(
        "create",
        form({ ...values, endDate: "2026-11-18" }),
        actions,
      ),
    ).rejects.toThrow("Choose today or a future effective date.");
    expect(actions.create).not.toHaveBeenCalled();
    // Loosened (jc): every territory action may take effect today.
    for (const action of ["transfer", "assign", "end", "deactivate"] as const)
      await performTerritoryAction(
        action,
        form(values),
        actions,
        territory._id,
      );
    expect(actions.transferOwner).toHaveBeenCalled();
    expect(actions.assignSalesperson).toHaveBeenCalled();
    expect(actions.endSalespersonAssignment).toHaveBeenCalled();
    expect(actions.deactivate).toHaveBeenCalled();
  });
  it("sends territory create and transfer with owner unit, reason and future date; propagates errors", async () => {
    const actions = {
      create: vi.fn(),
      edit: vi.fn(),
      transferOwner: vi.fn(),
      assignSalesperson: vi.fn(),
      endSalespersonAssignment: vi.fn(),
      deactivate: vi.fn(),
    };
    const effectiveFrom = Date.parse("2098-12-31T16:00:00Z");
    await performTerritoryAction(
      "create",
      form({
        code: "N",
        name: "North",
        orgUnitId: "unit",
        effectiveDate: "2099-01-01",
        reason: "  launch  ",
      }),
      actions,
    );
    expect(actions.create).toHaveBeenCalledWith({
      name: "North",
      orgUnitId: "unit",
      channel: undefined,
      boundaryGeoJson: undefined,
      effectiveFrom,
      reason: "launch",
    });
    await performTerritoryAction(
      "transfer",
      form({
        orgUnitId: "unit",
        effectiveDate: "2099-01-01",
        reason: "transfer",
      }),
      actions,
      territory._id,
    );
    expect(actions.transferOwner).toHaveBeenCalledWith({
      territoryId: territory._id,
      orgUnitId: "unit",
      effectiveFrom,
      reason: "transfer",
    });
    actions.transferOwner.mockRejectedValueOnce(new Error("Outside scope"));
    await expect(
      performTerritoryAction(
        "transfer",
        form({
          orgUnitId: "unit",
          effectiveDate: "2099-01-01",
          reason: "transfer",
        }),
        actions,
        territory._id,
      ),
    ).rejects.toThrow("Outside scope");
    await expect(
      performRouteAction(
        "move",
        form({
          territoryId: territory._id,
          effectiveDate: "2099-01-01",
          reason: " ",
        }),
        { ...actions, move: vi.fn(), duplicateTemplate: vi.fn() },
        route._id,
      ),
    ).resolves.not.toThrow();
  });
  describe.each(["territory", "route"] as const)(
    "SP-0268 %s salesperson removal",
    (mode) => {
      const component = mode === "territory" ? TerritoryAdmin : RouteAdmin;
      const assignments = [
        {
          _id: "first-assignment",
          profileId: "first-person",
          personName: "First salesperson",
          kind: "primary",
          primary: true,
        },
        {
          _id: "second-assignment",
          profileId: "second-person",
          personName: "Second salesperson",
          kind: "secondary",
          primary: false,
        },
      ];
      beforeEach(() => {
        state.mode = mode;
        state.selection = mode === "territory" ? territory._id : route._id;
        state.values["territories/queries:salespeopleAt"] = assignments;
        state.values["territories/routes:detail"] = {
          route,
          territory: { territoryId: territory._id },
          salespeople: assignments,
        };
      });
      const remove = (index: number) => {
        const button = state.buttons.filter((b) => b.children === "Remove")[
          index
        ];
        expect(button?.onPress).toBeTypeOf("function");
        button!.onPress!();
      };
      it("binds the clicked row without requiring another assignment selection", () => {
        render(createElement(component));
        remove(1);
        const html = render(createElement(component));
        expect(html).toContain("Remove salesperson: Second salesperson");
        expect(html).toMatch(
          /<input type="hidden" name="assignmentId" value="second-assignment"/,
        );
        expect(html).not.toContain('<select name="assignmentId"');
        expect(html).not.toContain("Select assignment");
        if (mode === "territory") {
          expect(html).toMatch(/<select[^>]*name="reason"[^>]*required=""/);
          expect(html).toContain("Reason (required)");
        } else {
          expect(html).toContain("Reason (optional)");
          expect(html).not.toMatch(/name="reason"[^>]*required=""/);
        }
        const date = html.match(/<input[^>]*name="effectiveDate"[^>]*>/)?.[0];
        expect(date).toContain('required=""');
        expect(html).not.toMatch(/disabled=""[^>]*>Save<\/button>/);
      });
      it("changes the removal target after cancelling and choosing a different row", () => {
        render(createElement(component));
        remove(1);
        render(createElement(component));
        state.buttons.find((b) => b.children === "Cancel")!.onPress!();
        expect(state.action).toBe("");
        render(createElement(component));
        remove(0);
        const html = render(createElement(component));
        expect(html).toContain("Remove salesperson: First salesperson");
        expect(html).toContain('name="assignmentId" value="first-assignment"');
        expect(html).not.toContain('value="second-assignment"');
      });
      it("sends only the selected assignment with its effective date and the applicable reason", async () => {
        render(createElement(component));
        remove(1);
        const actions = {
          create: vi.fn(),
          edit: vi.fn(),
          transferOwner: vi.fn(),
          move: vi.fn(),
          duplicateTemplate: vi.fn(),
          assignSalesperson: vi.fn(),
          endSalespersonAssignment: vi.fn(),
          deactivate: vi.fn(),
        };
        const reason = mode === "territory" ? "Realignment of Agents" : "";
        const data = form({
          assignmentId: state.removal.assignmentId,
          effectiveDate: "2099-01-02",
          reason,
        });
        if (mode === "territory")
          await performTerritoryAction("end", data, actions, territory._id);
        else await performRouteAction("end", data, actions, route._id);
        expect(
          actions.endSalespersonAssignment,
        ).toHaveBeenCalledExactlyOnceWith({
          assignmentId: "second-assignment",
          effectiveTo: Date.parse("2099-01-01T16:00:00Z"),
          reason,
        });
        expect(actions.assignSalesperson).not.toHaveBeenCalled();
        expect(actions.deactivate).not.toHaveBeenCalled();
      });
      it("does not submit a removal without a selected assignment", async () => {
        state.action = "end";
        const html = render(createElement(component));
        expect(html).toMatch(/disabled=""[^>]*>Save<\/button>/);
        const endSalespersonAssignment = vi.fn();
        const actions = {
          create: vi.fn(),
          edit: vi.fn(),
          transferOwner: vi.fn(),
          move: vi.fn(),
          duplicateTemplate: vi.fn(),
          assignSalesperson: vi.fn(),
          endSalespersonAssignment,
          deactivate: vi.fn(),
        };
        const data = form({
          effectiveDate: "2099-01-02",
          reason: mode === "territory" ? "Realignment of Agents" : "",
        });
        await expect(
          mode === "territory"
            ? performTerritoryAction("end", data, actions, territory._id)
            : performRouteAction("end", data, actions, route._id),
        ).rejects.toThrow("Select a salesperson to remove.");
        expect(endSalespersonAssignment).not.toHaveBeenCalled();
      });
    },
  );
  it("shows mutation errors inline in forms", () => {
    state.selection = territory._id;
    state.action = "edit";
    state.error = "Outside scope";
    expect(render(createElement(TerritoryAdmin))).toContain('role="alert"');
    state.mode = "route";
    state.selection = route._id;
    expect(render(createElement(RouteAdmin))).toContain('role="alert"');
  });
});
