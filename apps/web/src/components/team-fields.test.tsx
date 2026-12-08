import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { performTeamAction } from "./teams-admin";
import { TeamFields } from "./team-fields";

const state = vi.hoisted(() => ({
  query: vi.fn(),
  branch: "",
  supervisor: "",
}));
vi.mock("./master-data/api", async (original) => ({
  ...(await original<typeof import("./master-data/api")>()),
  useQuery: (path: string, args: unknown) => state.query(path, args),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => [
    typeof initial === "function" ? (initial as () => unknown)() : initial,
    vi.fn(),
  ],
}));
vi.mock("./org-admin", () => ({
  AdminSelectField: (props: {
    name: string;
    label: string;
    value: string;
    options: { id: string; label: string }[];
  }) =>
    createElement(
      "label",
      null,
      props.label,
      createElement(
        "select",
        { name: props.name, defaultValue: props.value },
        props.options.map((o) =>
          createElement("option", { key: o.id, value: o.id }, o.label),
        ),
      ),
    ),
}));
vi.mock("./master-data/setup-health", () => ({
  SetupSearch: ({ label }: { label: string }) =>
    createElement("input", { "aria-label": label }),
}));
vi.mock("@heroui/react", () => ({
  Input: (props: object) => createElement("input", props),
}));
vi.mock("@sunpride/ui", () => ({
  FormField: ({
    label,
    children,
  }: {
    label: string;
    children: React.ReactNode;
  }) => createElement("label", null, label, children),
  Pager: ({ label, canNext }: { label: string; canNext: boolean }) =>
    createElement("button", { disabled: !canNext }, label),
}));
const actions = () => ({
  create: vi.fn(),
  edit: vi.fn(),
  addMember: vi.fn(),
  removeMember: vi.fn(),
  deactivate: vi.fn(),
});
const form = (values: Record<string, string>) => ({
  get: (key: string) => values[key] ?? null,
});

describe("SP-0306 team supervisor", () => {
  it("sends the chosen supervisor for create and edit, with Manila dates and trimmed reason", async () => {
    const mutations = actions();
    const data = form({
      code: " T1 ",
      name: " Team ",
      orgUnitId: "branch",
      supervisorProfileId: "supervisor",
      effectiveDate: "2099-01-01",
      reason: " Change supervisor ",
    });
    await performTeamAction("create", data, mutations);
    expect(mutations.create).toHaveBeenCalledWith({
      code: "T1",
      name: "Team",
      orgUnitId: "branch",
      supervisorProfileId: "supervisor",
      effectiveFrom: Date.parse("2098-12-31T16:00:00Z"),
      reason: "Change supervisor",
    });
    await performTeamAction("edit", data, mutations, "team");
    expect(mutations.edit).toHaveBeenCalledWith({
      teamId: "team",
      name: "Team",
      supervisorProfileId: "supervisor",
      effectiveFrom: Date.parse("2098-12-31T16:00:00Z"),
      reason: "Change supervisor",
    });
    await performTeamAction(
      "edit",
      form({
        name: "Team",
        effectiveDate: "2099-01-02",
        supervisorProfileId: "",
      }),
      mutations,
      "team",
    );
    expect(mutations.edit).toHaveBeenLastCalledWith(
      expect.objectContaining({ supervisorProfileId: null }),
    );
  });
  it("shows the Supervisor control for Add team without reading unscoped people", () => {
    state.query.mockClear();
    const html = renderToStaticMarkup(createElement(TeamFields, { units: [] }));
    expect(html).toContain("Supervisor");
    expect(html).toContain("Select a branch");
    expect(html).toContain("No supervisor");
    expect(state.query).toHaveBeenCalledWith(
      "org/teams/supervisor-options",
      "skip",
    );
  });
  it("preselects the existing supervisor even when on another search page and keeps paging available", () => {
    state.query.mockReturnValue({
      page: [{ _id: "other", name: "Next person", email: "next@example.com" }],
      isDone: false,
      continueCursor: "next",
    });
    const html = renderToStaticMarkup(
      createElement(TeamFields, {
        team: {
          _id: "team",
          code: "T1",
          name: "Team",
          orgUnitId: "branch",
          status: "active",
          effectiveFrom: 0,
          supervisorProfileId: "current",
          supervisorName: "Current Supervisor",
        },
        units: [],
      }),
    );
    expect(html).toContain('value="current" selected=""');
    expect(html).toContain("Current Supervisor");
    expect(html).toContain("Next person");
    expect(html).toContain("Supervisor pages");
    expect(state.query).toHaveBeenCalledWith("org/teams/supervisor-options", {
      orgUnitId: "branch",
      q: "",
      paginationOpts: { numItems: 25, cursor: null },
    });
  });
});
