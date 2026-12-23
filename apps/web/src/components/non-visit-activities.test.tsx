import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import {
  NonVisitActivitiesAdmin,
  NonVisitActivityPicker,
  type NonVisitCatalog,
} from "./non-visit-activities";

const state = vi.hoisted(() => ({
  data: undefined as NonVisitCatalog | undefined,
  error: undefined as Error | undefined,
  values: [] as unknown[],
  cursor: 0,
  controls: [] as { type: React.ElementType; props: Record<string, unknown> }[],
  mutate: vi.fn(async () => ({ id: "sample" })),
}));
vi.mock("../lib/api", () => ({
  apiFetch: vi.fn(),
  useLive: vi.fn(),
  useApi: () => ({ data: state.data, error: state.error }),
  useMutate: () => ({ mutate: state.mutate }),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values))
      state.values[index] = typeof initial === "function" ? initial() : initial;
    return [
      state.values[index],
      (value: unknown) => {
        state.values[index] = value;
      },
    ];
  },
}));
vi.mock("react/jsx-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-runtime")>();
  const wrap =
    (fn: typeof actual.jsx) =>
    (type: React.ElementType, props: Record<string, unknown>, key: string) => {
      state.controls.push({ type, props });
      return fn(type, props, key);
    };
  return { ...actual, jsx: wrap(actual.jsx), jsxs: wrap(actual.jsxs) };
});
vi.mock("react/jsx-dev-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-dev-runtime")>();
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      state.controls.push({
        type: args[0] as React.ElementType,
        props: args[1] as Record<string, unknown>,
      });
      return actual.jsxDEV(...args);
    },
  };
});
const catalog: NonVisitCatalog = {
  canManage: true,
  activities: [
    { id: "one", name: "SAMPLE office meeting", active: true, version: 2 },
    { id: "two", name: "SAMPLE retired activity", active: false, version: 1 },
  ],
};
beforeEach(() => {
  state.data = structuredClone(catalog);
  state.error = undefined;
  state.values = [];
  state.controls = [];
  state.cursor = 0;
  state.mutate.mockClear();
});
function render(node: React.ReactNode = <NonVisitActivitiesAdmin />) {
  state.cursor = 0;
  state.controls = [];
  return renderToStaticMarkup(node);
}
function control(type: string, label?: string) {
  const c = state.controls.find(
    (c) =>
      c.type === type &&
      (!label ||
        c.props["aria-label"] === label ||
        (label === "Add" && c.props["data-testid"] === "list-add") ||
        (Array.isArray(c.props.children)
          ? c.props.children.join("")
          : c.props.children) === label),
  );
  expect(c).toBeDefined();
  return c!.props;
}
const change = (props: Record<string, unknown>, value: string | boolean) =>
  (props.onChange as (e: unknown) => void)({
    target: typeof value === "boolean" ? { checked: value } : { value },
  });
const click = (label: string) =>
  (control("button", label).onClick as () => void)();
async function submit() {
  await (control("form").onSubmit as (e: unknown) => Promise<void>)({
    preventDefault: vi.fn(),
  });
}

it("only active maintained names plus Work-With are new choices, never a free-text field", () => {
  const onChange = vi.fn();
  const html = render(
    <NonVisitActivityPicker catalog={catalog} value="" onChange={onChange} />,
  );
  expect(html).toMatch(/<select[^>]*aria-label="Activity name"/);
  expect(html).toContain("SAMPLE office meeting");
  expect(html).toContain("Work-With");
  expect(html).not.toContain("SAMPLE retired activity");
  expect(html).not.toContain("<input");
  change(control("select", "Activity name"), "SAMPLE office meeting");
  expect(onChange).toHaveBeenCalledWith("SAMPLE office meeting");
});
it("an existing plan retains the saved name after rename/retirement, also read-only", () => {
  const html = render(
    <NonVisitActivityPicker
      catalog={catalog}
      value="Old saved activity"
      disabled
      onChange={vi.fn()}
    />,
  );
  expect(html).toContain('value="Old saved activity" selected=""');
  expect(html).toContain("Old saved activity (saved name)");
  expect(html).toContain('disabled=""');
});
it("maintenance handles an empty list, loading, failures and read-only national-office access", () => {
  state.data = undefined;
  expect(render()).toContain("Loading non-visit activities");
  state.error = new Error("Sample read failed");
  expect(render()).toContain('role="alert"');
  state.data = { canManage: false, activities: [] };
  state.error = undefined;
  const html = render();
  expect(html).toContain("Only national office administrators");
  expect(html).toContain("No activities yet");
  expect(html).not.toContain('data-testid="list-add"');
});
it("the actual add and edit form handlers send trimmed names, the prior version and the off choice", async () => {
  render();
  click("Add");
  render();
  change(control("input", "Non-visit activity name"), " SAMPLE new activity ");
  render();
  await submit();
  expect(state.mutate).toHaveBeenLastCalledWith(
    "/api/v1/coverage/non-visit-activities",
    {
      id: undefined,
      name: "SAMPLE new activity",
      active: true,
      baseVersion: undefined,
    },
    { invalidate: [["non-visit-activities"]] },
  );
  expect(render()).toContain("Existing plans keep their saved names");
  click("Edit SAMPLE office meeting");
  render();
  change(
    control("input", "Non-visit activity name"),
    "SAMPLE renamed activity",
  );
  render();
  const checkbox = state.controls.find(
    (c) => c.type === "input" && c.props.type === "checkbox",
  )!;
  change(checkbox.props, false);
  render();
  await submit();
  expect(state.mutate).toHaveBeenLastCalledWith(
    "/api/v1/coverage/non-visit-activities",
    {
      id: "one",
      name: "SAMPLE renamed activity",
      active: false,
      baseVersion: 2,
    },
    { invalidate: [["non-visit-activities"]] },
  );
});
