import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  StoreWorkAdmin,
  StoreWorkChannelPicker,
  type StoreWorkCatalog,
} from "./store-work";

type Props = Record<string, unknown>;
const state = vi.hoisted(() => ({
  values: [] as unknown[],
  index: 0,
  controls: [] as { type: string; props: Props }[],
  catalog: undefined as StoreWorkCatalog | undefined,
  writes: [] as { path: string; body: unknown }[],
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = state.index++;
    if (!(i in state.values)) state.values[i] = initial;
    return [
      state.values[i],
      (value: unknown) => {
        state.values[i] = value;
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
vi.mock("../lib/api", () => ({
  useApi: () => ({ data: state.catalog }),
  useLive: vi.fn(),
  apiFetch: vi.fn(),
  useMutate: () => ({
    mutate: async (path: string, body: unknown) => {
      state.writes.push({ path, body });
    },
  }),
}));
const render = (node: React.ReactNode = <StoreWorkAdmin />) => {
  state.index = 0;
  state.controls = [];
  return renderToStaticMarkup(node);
};
const change = (
  label: string,
  target: { checked?: boolean; value?: string },
) => {
  const control = state.controls.find((c) => c.props["aria-label"] === label);
  expect(control, label).toBeDefined();
  (control!.props.onChange as (event: unknown) => void)({ target });
};
const submit = async () => {
  const form = state.controls.find((c) => c.type === "form");
  expect(form).toBeDefined();
  await (form!.props.onSubmit as (event: unknown) => Promise<void>)({
    preventDefault() {},
    currentTarget: {},
  });
};
beforeEach(() => {
  state.values = [];
  state.writes = [];
  state.catalog = {
    canManage: true,
    activities: [],
    routines: [],
    distributionChannels: [
      { id: "first", name: "SAMPLE first", code: "01", salesOrgCode: "1000" },
      { id: "second", name: "SAMPLE second", code: "02", salesOrgCode: "1000" },
    ],
  };
  vi.stubGlobal(
    "FormData",
    class {
      get() {
        return "SAMPLE reason";
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

it("requires a channel and saves every checked channel through the real activity form handler", async () => {
  render();
  const add = state.controls.find(
    (c) =>
      c.type === "button" &&
      Array.isArray(c.props.children) &&
      c.props.children.join("") === "Add activity",
  );
  expect(add).toBeDefined();
  (add!.props.onClick as () => void)();
  expect(render()).toContain("select at least one");
  change("Activity or routine name", { value: "SAMPLE activity" });
  render();
  await submit();
  expect(state.writes).toEqual([]);
  expect(render()).toContain("Select at least one Distribution Channel");
  change("SAMPLE first · 01 · 1000", { checked: true });
  render();
  change("SAMPLE second · 02 · 1000", { checked: true });
  render();
  await submit();
  expect(state.writes).toEqual([
    {
      path: "/api/v1/store-work/activity",
      body: expect.objectContaining({
        name: "SAMPLE activity",
        distributionChannelIds: ["first", "second"],
        active: true,
      }),
    },
  ]);
});

it("reflects added and renamed master entries in the checkboxes and plan selector", () => {
  render();
  const add = state.controls.find(
    (c) =>
      c.type === "button" &&
      Array.isArray(c.props.children) &&
      c.props.children.join("") === "Add activity",
  )!;
  (add.props.onClick as () => void)();
  render();
  state.catalog!.distributionChannels[0]!.name = "SAMPLE renamed";
  state.catalog!.distributionChannels.push({
    id: "new",
    name: "SAMPLE new",
    code: "03",
    salesOrgCode: "2000",
  });
  const html = render();
  expect(html).toContain('aria-label="SAMPLE renamed · 01 · 1000"');
  expect(html).toContain('aria-label="SAMPLE new · 03 · 2000"');
  expect(html).not.toContain('aria-label="SAMPLE first ·');
  const onChange = vi.fn();
  const picker = render(
    <StoreWorkChannelPicker value="" onChange={onChange} />,
  );
  expect(picker).toContain("SAMPLE new · 03 · 2000");
  change("Plan Distribution Channel", { value: "new" });
  expect(onChange).toHaveBeenCalledWith("new");
});
