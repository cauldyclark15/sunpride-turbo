import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { TerritoryCreateSalespersonField } from "./territory-create-salesperson-field";

const state = vi.hoisted(() => ({
  slots: [] as unknown[],
  index: 0,
  people: undefined as
    | {
        page: { _id: string; name: string }[];
        isDone: boolean;
        continueCursor: string;
      }
    | undefined,
  queries: [] as unknown[],
  select: undefined as React.ComponentProps<"select"> | undefined,
  search: undefined as { onChange: (value: string) => void } | undefined,
  pager: undefined as
    | { canNext: boolean; onNext: () => void; onPrevious: () => void }
    | undefined,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = state.index++;
    if (!(index in state.slots)) state.slots[index] = initial;
    return [
      state.slots[index],
      (next: unknown) => {
        state.slots[index] =
          typeof next === "function" ? next(state.slots[index]) : next;
      },
    ];
  },
}));
vi.mock("./master-data/api", () => ({
  api: { people: { queries: { list: "people/list" } } },
  useQuery: (_path: string, args: unknown) => {
    state.queries.push(args);
    return args === "skip" ? undefined : state.people;
  },
}));
vi.mock("./master-data/setup-health", () => ({
  SetupSearch: (props: { onChange: (value: string) => void }) => {
    state.search = props;
    return null;
  },
}));
vi.mock("@sunpride/ui", () => ({
  FormField: ({
    children,
    label,
  }: {
    children: React.ReactNode;
    label: string;
  }) => createElement("label", null, label, children),
  Pager: (props: NonNullable<typeof state.pager>) => {
    state.pager = props;
    return null;
  },
}));
function render(
  props: Partial<Parameters<typeof TerritoryCreateSalespersonField>[0]> = {},
) {
  state.index = 0;
  const element = TerritoryCreateSalespersonField({
    orgUnitId: "owner-unit",
    asOf: Date.parse("2099-01-01T16:00:00Z"),
    ...props,
  });
  function capture(node: React.ReactNode) {
    if (!React.isValidElement<{ children?: React.ReactNode }>(node)) return;
    if (node.type === "select") state.select = node.props;
    React.Children.forEach(node.props.children, capture);
  }
  capture(element);
  return renderToStaticMarkup(element);
}
function choose(id: string) {
  state.select?.onChange?.({
    target: { value: id },
  } as React.ChangeEvent<HTMLSelectElement>);
}
beforeEach(() => {
  state.slots = [];
  state.queries = [];
  state.people = {
    page: [{ _id: "seller-a", name: "Sample salesperson A" }],
    isDone: false,
    continueCursor: "seller-a",
  };
});
it("keeps a selected salesperson when searching and paging, and lets the user clear it", () => {
  render();
  choose("seller-a");
  state.search?.onChange("Sample B");
  state.people = {
    page: [{ _id: "seller-b", name: "Sample salesperson B" }],
    isDone: false,
    continueCursor: "seller-b",
  };
  let html = render();
  expect(html).toContain(
    '<option value="seller-a" selected="">Sample salesperson A</option>',
  );
  expect(state.queries.at(-1)).toEqual({
    territorySalesperson: true,
    orgUnitId: "owner-unit",
    asOf: Date.parse("2099-01-01T16:00:00Z"),
    q: "Sample B",
    paginationOpts: { numItems: 50, cursor: null },
  });
  state.pager?.onNext();
  state.people = { page: [], isDone: true, continueCursor: "" };
  html = render();
  expect(html).toContain(
    '<option value="seller-a" selected="">Sample salesperson A</option>',
  );
  expect(state.queries.at(-1)).toEqual({
    territorySalesperson: true,
    orgUnitId: "owner-unit",
    asOf: Date.parse("2099-01-01T16:00:00Z"),
    q: "Sample B",
    paginationOpts: { numItems: 50, cursor: "seller-b" },
  });
  expect(state.pager?.canNext).toBe(false);
  state.pager?.onPrevious();
  render();
  expect(state.queries.at(-1)).toEqual({
    territorySalesperson: true,
    orgUnitId: "owner-unit",
    asOf: Date.parse("2099-01-01T16:00:00Z"),
    q: "Sample B",
    paginationOpts: { numItems: 50, cursor: null },
  });
  choose("");
  html = render();
  expect(html).toContain(
    '<option value="" selected="">No salesperson assigned</option>',
  );
  expect(html).not.toContain("Sample salesperson A");
});
it("keeps creation optional while the salesperson list is loading or empty", () => {
  state.people = undefined;
  expect(render()).toContain("Loading salespeople…");
  expect(state.select?.required).not.toBe(true);
  expect(state.select?.disabled).not.toBe(true);
  state.people = { page: [], isDone: true, continueCursor: "" };
  expect(render()).toContain(
    "No active people found in this territory’s owning branch.",
  );
  expect(state.pager?.canNext).toBe(false);
});
it("waits for an owning branch instead of offering everyone", () => {
  const html = render({ orgUnitId: "" });
  expect(state.queries.at(-1)).toBe("skip");
  expect(html).toContain("Choose the owning branch to see its salespeople.");
  expect(html).not.toContain("Sample salesperson A");
  expect(state.select?.required).not.toBe(true);
});
