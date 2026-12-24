import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { splitCsv } from "../lib/csv";
import type { Device } from "./master-data/model";
import { DevicesAdmin } from "./devices-admin";
import type { ListPage } from "./list-page/list-page";

type Table = Parameters<typeof ListPage<Device>>[0];
const state = vi.hoisted(() => ({
  values: [] as unknown[],
  cursor: 0,
  canManage: true,
  search: "",
  query: vi.fn(),
  page: [] as Device[],
  fetch: vi.fn(),
  list: undefined as Table | undefined,
  buttons: {} as Record<string, () => void>,
  inputs: {} as Record<string, (e: unknown) => void>,
}));
vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  apiFetch: (...args: unknown[]) => state.fetch(...args),
}));
vi.mock("./list-page/table-location", () => ({
  useTableLocation: () => new URLSearchParams(state.search),
  setTableLocation: (values: Record<string, string | null>) => {
    const p = new URLSearchParams(state.search);
    for (const [k, v] of Object.entries(values))
      if (v) p.set(k, v);
      else p.delete(k);
    state.search = p.toString();
  },
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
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
}));
function capture(type: unknown, props: Record<string, unknown>) {
  if (typeof type === "function" && type.name === "ListPage")
    state.list = props as unknown as Table;
  if (
    type === "button" &&
    typeof props.children === "string" &&
    typeof props.onClick === "function"
  )
    state.buttons[props.children] = props.onClick as () => void;
  if (type === "input" && props["aria-label"])
    state.inputs[String(props["aria-label"])] = props.onChange as (
      e: unknown,
    ) => void;
}
vi.mock("react/jsx-runtime", async (original) => {
  const a = await original<typeof import("react/jsx-runtime")>();
  const wrap =
    (fn: typeof a.jsx) =>
    (type: React.ElementType, props: Record<string, unknown>, key: string) => {
      capture(type, props);
      return fn(type, props, key);
    };
  return { ...a, jsx: wrap(a.jsx), jsxs: wrap(a.jsxs) };
});
vi.mock("react/jsx-dev-runtime", async (original) => {
  const a = await original<typeof import("react/jsx-dev-runtime")>();
  return {
    ...a,
    jsxDEV: (...args: Parameters<typeof a.jsxDEV>) => {
      capture(args[0], args[1] as Record<string, unknown>);
      return a.jsxDEV(...args);
    },
  };
});
vi.mock("./master-data/api", async (original) => ({
  ...(await original<typeof import("./master-data/api")>()),
  useQuery: (path: string, args: unknown) => {
    state.query(path, args);
    if (args === "skip") return undefined;
    if (path === "org/permissions")
      return {
        role: "admin",
        capabilities: state.canManage ? ["admin.manage", "phones.manage"] : [],
      };
    if (path === "people/devices/list")
      return { page: state.page, isDone: true, continueCursor: "" };
    return undefined;
  },
  useMutation: () => vi.fn(),
}));
vi.mock("./integrity/fleet", () => ({ WaitingPhones: () => null }));
vi.mock("@heroui/react", () => ({
  Button: ({
    children,
    onPress,
    isDisabled,
  }: {
    children: React.ReactNode;
    onPress?: () => void;
    isDisabled?: boolean;
  }) => (
    <button disabled={isDisabled} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("@sunpride/ui", () => ({
  Card: ({
    label,
    children,
    actions,
  }: {
    label: string;
    children: React.ReactNode;
    actions?: React.ReactNode;
  }) => (
    <section aria-label={label}>
      {actions}
      {children}
    </section>
  ),
  ListRow: () => null,
  Notice: ({ title }: { title: string }) => <p>{title}</p>,
  StatusPill: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  WorkspaceIcon: () => null,
}));
function render() {
  state.cursor = 0;
  state.query.mockClear();
  state.inputs = {};
  state.buttons = {};
  return renderToStaticMarkup(createElement(DevicesAdmin));
}
function filter(key: string, value: string) {
  const f = state.list?.tableFilters?.find((f) => f.key === key);
  expect(f).toBeDefined();
  f!.onChange(value);
}
function click(label: string) {
  expect(state.buttons[label]).toBeTypeOf("function");
  state.buttons[label]!();
}
function blobs() {
  const files: Blob[] = [];
  const link = { href: "", download: "", click: vi.fn() };
  vi.spyOn(URL, "createObjectURL").mockImplementation((b) => {
    files.push(b as Blob);
    return "blob:phones";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  vi.stubGlobal("document", { createElement: () => link });
  return { files, link };
}
async function prepare() {
  click("Download");
  await vi.waitFor(() => expect(render()).toContain("All records"));
}
const phone: Device = {
  deviceId: "sample-phone",
  inventoryTag: 'Phone, "01"',
  employeeName: "Peña, Ana",
  platform: "android",
  model: "Sample handset",
  osVersion: "16",
  allowedApp: "field-android",
  appVersion: "1.0.0-beta.123",
  status: "active",
  lastSeenAt: null,
  statusAt: null,
  offlineLeaseExpiresAt: null,
};
beforeEach(() => {
  state.values = [];
  state.search = "";
  state.page = [];
  state.canManage = true;
  state.list = undefined;
  state.fetch.mockReset().mockImplementation(async () => ({
    page: state.page,
    isDone: true,
    continueCursor: "",
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("SP-0402 exports only selected phones across pages and selection never opens a phone", async () => {
  state.page = Array.from({ length: 56 }, (_, i) => ({
    ...phone,
    deviceId: "phone-" + i,
    inventoryTag: "PHONE-" + i,
    employeeName: "Sample person " + i,
  }));
  const { files } = blobs();
  render();
  state.inputs["Select Sample person 0"]!({});
  render();
  expect(
    state.query.mock.calls.find(([p]) => p === "people/devices/report")?.[1],
  ).toBe("skip");
  state.list!.onPage(2);
  render();
  state.inputs["Select Sample person 55"]!({});
  expect(render()).toContain("2 selected");
  await prepare();
  expect(render()).toContain("Only selected");
  click("CSV");
  await vi.waitFor(() => expect(files).toHaveLength(1));
  const csv = await files[0]!.text();
  const grid = splitCsv(csv.slice(csv.indexOf("\r\n") + 2));
  expect(grid).toHaveLength(3);
  const code = grid[0]!.indexOf("Phone code");
  expect(grid.slice(1).map((r) => r[code])).toEqual(["PHONE-0", "PHONE-55"]);
  expect(state.fetch).toHaveBeenCalledTimes(2); // preparation plus fresh authorization at file creation
  filter("person", "Sample person 1");
  expect(render()).not.toContain("2 selected");
  filter("person", "");
  expect(render()).not.toContain("2 selected");
});
it("SP-0402 clicking the row requests that phone and person directly", () => {
  state.page = [phone];
  render();
  state.list!.onRow!(phone);
  render();
  expect(state.query).toHaveBeenCalledWith("people/devices/report", {
    deviceId: phone.deviceId,
    complete: true,
  });
});
it("SP-0398 downloads every filtered phone page as separate fields with no partial download", async () => {
  const second = {
    ...phone,
    deviceId: "second",
    employeeName: "Other person",
    inventoryTag: "Phone 02",
    model: "Other\r\nhandset",
  };
  state.page = [phone, second];
  const { files, link } = blobs();
  render();
  filter("status", "Active");
  render();
  let finish!: (value: unknown) => void;
  state.fetch
    .mockReset()
    .mockResolvedValueOnce({
      page: [phone],
      isDone: false,
      continueCursor: "two",
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  click("Download");
  await vi.waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(2));
  expect(files).toHaveLength(0);
  expect(render()).toContain("Preparing download");
  finish({ page: [second], isDone: true, continueCursor: "" });
  state.fetch.mockImplementation(async () => ({
    page: [phone, second],
    isDone: true,
    continueCursor: "",
  }));
  await vi.waitFor(() => expect(render()).toContain("Only filtered"));
  click("CSV");
  await vi.waitFor(() => expect(files).toHaveLength(1));
  expect(link.download).toBe("phones-filtered.csv");
  expect(link.click).toHaveBeenCalledOnce();
  const text = await files[0]!.text(),
    grid = splitCsv(text.slice(text.indexOf("\r\n") + 2));
  expect(grid[0]).toEqual([
    "Person",
    "Phone code",
    "Model",
    "Platform",
    "Operating system",
    "Branch",
    "App",
    "App release",
    "Last contact",
    "Waiting items",
    "Waiting count checked",
    "Status",
    "Lost",
    "Next step",
  ]);
  expect(grid.map((r) => r.length)).toEqual([14, 14, 14]);
  expect(grid[1]!.slice(0, 5)).toEqual([
    "Peña, Ana",
    'Phone, "01"',
    "Sample handset",
    "Android",
    "16",
  ]);
  expect(grid[2]!.slice(0, 3)).toEqual([
    "Other person",
    "Phone 02",
    "Other\r\nhandset",
  ]);
  expect(
    state.fetch.mock.calls
      .slice(0, 2)
      .map((c) => JSON.parse(c[1].query.paginationOpts).cursor),
  ).toEqual([null, "two"]);
});
it("SP-0398 shows a retry message and downloads nothing when a later page is refused", async () => {
  state.page = [phone];
  const { files } = blobs();
  state.fetch
    .mockReset()
    .mockResolvedValueOnce({
      page: [phone],
      isDone: false,
      continueCursor: "two",
    })
    .mockRejectedValueOnce(new Error("Access denied"));
  render();
  click("Download");
  await vi.waitFor(() =>
    expect(render()).toContain("Could not prepare the download"),
  );
  expect(files).toHaveLength(0);
  expect(render()).toContain("No file was downloaded");
  click("Download");
  render();
  state.fetch.mockImplementation(async () => ({
    page: [phone],
    isDone: true,
    continueCursor: "",
  }));
  await prepare();
  expect(render()).toContain("All records");
});
it("SP-0232 shows a labelled Person filter without changing the initial phone list", () => {
  state.page = [phone];
  const out = render();
  expect(out).toContain("Person");
  expect(out).toContain("Search phones");
  expect(out).toContain("Filters");
  expect(state.list?.tableFilters?.some((f) => f.label === "Person")).toBe(
    true,
  );
  expect(state.query).toHaveBeenCalledWith("people/devices/list", {
    allPages: true,
  });
});
it("SP-0232 combines Person with other filters, preserves it across pages and resets paging on edit or clear", () => {
  state.page = Array.from({ length: 56 }, (_, i) => ({
    ...phone,
    deviceId: String(i),
    employeeName: i % 2 ? "Ana Reyes" : "Ben",
  }));
  render();
  state.list!.onSearch("Sample");
  render();
  filter("status", "Active");
  render();
  state.list!.onPage(2);
  render();
  filter("person", "Ana Reyes");
  let p = new URLSearchParams(state.search);
  expect(p.get("phones.q")).toBe("Sample");
  expect(p.get("phones.status")).toBe("Active");
  expect(p.has("phones.page")).toBe(false);
  expect(render()).toContain("28 phones");
  state.list!.onPage(2);
  render();
  expect(state.list?.tableFilters?.find((f) => f.key === "person")?.value).toBe(
    "Ana Reyes",
  );
  filter("person", "Ben");
  p = new URLSearchParams(state.search);
  expect(p.has("phones.page")).toBe(false);
  render();
  filter("person", "");
  render();
  expect(new URLSearchParams(state.search).has("phones.person")).toBe(false);
  expect(state.list?.q).toBe("Sample");
});
it("SP-0232 keeps phone queries and the Person control unavailable without administrator access", () => {
  state.canManage = false;
  const out = render();
  expect(out).toContain("Administrator access required");
  expect(out).not.toContain("Search phones");
  expect(state.query).toHaveBeenCalledWith("people/devices/list", "skip");
});
