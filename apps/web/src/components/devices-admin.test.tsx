import React, { createElement, type ChangeEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { splitCsv } from "../lib/csv";
import type { Device } from "./master-data/model";
import { DevicesAdmin } from "./devices-admin";

const state = vi.hoisted(() => ({
  values: [] as unknown[],
  cursor: 0,
  canManage: true,
  query: vi.fn(),
  page: [] as Device[],
  inputs: {} as Record<string, (event: ChangeEvent<HTMLInputElement>) => void>,
  selectedExport: undefined as undefined | (() => void),
  rowOpen: undefined as undefined | (() => void),
  status: undefined as undefined | ((value: string) => void),
  next: undefined as undefined | (() => void),
  export: undefined as undefined | (() => void),
  fetch: vi.fn(),
}));
vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  apiFetch: (...args: unknown[]) => state.fetch(...args),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.values)) state.values[index] = initial;
    return [
      state.values[index],
      (next: unknown) => {
        state.values[index] =
          typeof next === "function" ? next(state.values[index]) : next;
      },
    ];
  },
}));
vi.mock("react/jsx-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-runtime")>();
  const wrap =
    (fn: typeof actual.jsx) =>
    (type: React.ElementType, props: Record<string, unknown>, key: string) => {
      if (
        type === "button" &&
        String(props["aria-label"]).startsWith("Open phone for")
      )
        state.rowOpen = props.onClick as () => void;
      if (type === "input" && props["aria-label"])
        state.inputs[String(props["aria-label"])] =
          props.onChange as (typeof state.inputs)[string];
      return fn(type, props, key);
    };
  return { ...actual, jsx: wrap(actual.jsx), jsxs: wrap(actual.jsxs) };
});
vi.mock("react/jsx-dev-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-dev-runtime")>();
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      const props = args[1] as Record<string, unknown>;
      if (
        args[0] === "button" &&
        String(props["aria-label"]).startsWith("Open phone for")
      )
        state.rowOpen = props.onClick as () => void;
      if (args[0] === "input") {
        if (props["aria-label"])
          state.inputs[String(props["aria-label"])] =
            props.onChange as (typeof state.inputs)[string];
      }
      return actual.jsxDEV(...args);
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
        capabilities: state.canManage ? ["admin.manage", "phones.manage"] : [],
      };
    if (path === "people/devices/list")
      return {
        page: state.page,
        isDone: false,
        continueCursor: "next-phone-page",
      };
    return undefined;
  },
  useMutation: () => vi.fn(),
}));
vi.mock("./integrity/fleet", () => ({ WaitingPhones: () => null }));
vi.mock("./page-visuals", () => ({
  rowActionClass: "row-action",
  ShortRow: ({
    name,
    children,
  }: {
    name: string;
    children: React.ReactNode;
  }) => (
    <details>
      <summary>{name}</summary>
      {children}
    </details>
  ),
}));
vi.mock("./org-admin", () => ({
  AdminSelectField: ({
    label,
    onChange,
  }: {
    label: string;
    onChange: (value: string) => void;
  }) => {
    state.status = onChange;
    return <select aria-label={label} />;
  },
}));
vi.mock("@heroui/react", () => ({
  Button: ({
    children,
    onPress,
    isDisabled,
  }: {
    children: React.ReactNode;
    onPress?: () => void;
    isDisabled?: boolean;
  }) => {
    if (children === "Export all") state.export = onPress;
    if (children === "Export selected") state.selectedExport = onPress;
    return (
      <button disabled={isDisabled} onClick={onPress}>
        {children}
      </button>
    );
  },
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
  CompactQueueRow: ({
    name,
    meta,
    age,
    action,
  }: {
    name: string;
    meta?: string;
    age?: string;
    action?: React.ReactNode;
  }) => (
    <div>
      {name}
      {meta}
      {age}
      {action}
    </div>
  ),
  DataTable: ({ empty }: { empty: React.ReactNode }) => <>{empty}</>,
  ListRow: () => null,
  Notice: ({ title }: { title: string }) => <p>{title}</p>,
  Pager: ({ onNext }: { onNext: () => void }) => {
    state.next = onNext;
    return null;
  },
  StatusPill: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  WorkspaceIcon: () => null,
}));

function render() {
  state.cursor = 0;
  state.query.mockClear();
  state.inputs = {};
  return renderToStaticMarkup(createElement(DevicesAdmin));
}
function listArgs() {
  return state.query.mock.calls.find(
    ([path]) => path === "people/devices/list",
  )?.[1];
}
function type(label: string, value: string) {
  expect(state.inputs[label]).toBeTypeOf("function");
  state.inputs[label]!({ target: { value } } as ChangeEvent<HTMLInputElement>);
}
beforeEach(() => {
  state.page = [];
  state.selectedExport = undefined;
  state.rowOpen = undefined;
  state.values = [];
  state.canManage = true;
  state.status = undefined;
  state.next = undefined;
  state.export = undefined;
  state.fetch.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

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

it("SP-0402 exports only selected phones across pages and selection never opens a phone", async () => {
  const blobs: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    blobs.push(blob as Blob);
    return "blob:phones";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  vi.stubGlobal("document", { createElement: () => ({ click: vi.fn() }) });
  state.page = [
    phone,
    { ...phone, deviceId: "skip-phone", inventoryTag: "SKIP" },
  ];
  render();
  type(`Select ${phone.employeeName} · ${phone.inventoryTag}`, "");
  render();
  expect(
    state.query.mock.calls.find(
      ([path]) => path === "people/devices/report",
    )?.[1],
  ).toBe("skip");
  state.next!();
  const second = { ...phone, deviceId: "second-phone", inventoryTag: "SECOND" };
  state.page = [second];
  render();
  type(`Select ${second.employeeName} · ${second.inventoryTag}`, "");
  expect(render()).toContain("2 selected");
  state.selectedExport!();
  const csv = await blobs[0]!.text();
  const grid = splitCsv(csv.slice(csv.indexOf("\r\n") + 2));
  expect(grid).toHaveLength(3);
  expect(grid.slice(1).map((row) => row[0])).toEqual([
    phone.inventoryTag,
    "SECOND",
  ]);
  expect(state.fetch).not.toHaveBeenCalled();
  type("Person", "Another person");
  expect(render()).not.toContain("2 selected");
  type("Person", "");
  expect(render()).not.toContain("2 selected");
});
it("SP-0402 clicking the row requests that phone and person directly", () => {
  state.page = [phone];
  render();
  expect(state.rowOpen).toBeTypeOf("function");
  state.rowOpen!();
  render();
  expect(state.query).toHaveBeenCalledWith("people/devices/report", {
    deviceId: phone.deviceId,
  });
});

it("SP-0398 downloads every filtered phone page as separate fields with no partial download", async () => {
  const blobs: Blob[] = [];
  const link = { href: "", download: "", click: vi.fn() };
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    blobs.push(blob as Blob);
    return "blob:phones";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  vi.stubGlobal("document", { createElement: () => link });
  let finish!: (page: unknown) => void;
  state.fetch
    .mockResolvedValueOnce({
      page: [phone],
      isDone: false,
      continueCursor: "phone-2",
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
  render();
  type("Search phones", "Phone");
  type("Person", "  Ana  ");
  state.status!("active");
  render();
  // Export starts at page one even when the displayed list is on a later page.
  state.next!();
  render();
  state.export!();
  await vi.waitFor(() => expect(state.fetch).toHaveBeenCalledTimes(2));
  expect(blobs).toHaveLength(0);
  expect(render()).toContain("Preparing CSV…");
  finish({
    page: [
      {
        ...phone,
        deviceId: "phone-2",
        inventoryTag: "Phone 02",
        employeeName: null,
        model: "Other\r\nhandset",
      },
    ],
    isDone: true,
    continueCursor: "",
  });
  await vi.waitFor(() => expect(blobs).toHaveLength(1));
  expect(state.fetch.mock.calls).toEqual([
    [
      "/api/v1/people/devices/list",
      {
        query: {
          q: "Phone",
          person: "Ana",
          status: "active",
          paginationOpts: JSON.stringify({ numItems: 100, cursor: null }),
        },
      },
    ],
    [
      "/api/v1/people/devices/list",
      {
        query: {
          q: "Phone",
          person: "Ana",
          status: "active",
          paginationOpts: JSON.stringify({ numItems: 100, cursor: "phone-2" }),
        },
      },
    ],
  ]);
  expect(link.download).toBe("phones.csv");
  expect(link.click).toHaveBeenCalledOnce();
  expect(blobs[0]?.type).toBe("text/csv;charset=utf-8");
  const text = await blobs[0]!.text();
  const grid = splitCsv(text.slice(text.indexOf("\r\n") + 2));
  expect(grid[0]).toEqual([
    "Phone",
    "Person",
    "Platform",
    "Model",
    "Operating system",
    "App",
    "App update",
    "Status",
    "Lost",
    "Last contact",
  ]);
  expect(grid.map((row) => row.length)).toEqual([10, 10, 10]);
  expect(grid[1]).toEqual([
    'Phone, "01"',
    "Peña, Ana",
    "Android",
    "Sample handset",
    "16",
    "Field app",
    "1.0.0-beta.123",
    "Active",
    "No",
    "Never",
  ]);
  expect(grid[2]?.slice(0, 4)).toEqual([
    "Phone 02",
    "",
    "Android",
    "Other\r\nhandset",
  ]);
});

it("SP-0398 shows a retry message and downloads nothing when a later page is refused", async () => {
  const create = vi.spyOn(URL, "createObjectURL");
  state.fetch
    .mockResolvedValueOnce({
      page: [phone],
      isDone: false,
      continueCursor: "phone-2",
    })
    .mockRejectedValueOnce(new Error("Access denied"));
  render();
  state.export!();
  await vi.waitFor(() =>
    expect(render()).toContain("Could not download phones. Try again."),
  );
  expect(create).not.toHaveBeenCalled();
  expect(render()).toContain("Export all");
});

it("SP-0232 shows a labelled Person search without changing the initial phone list", () => {
  const html = render();
  expect(html).toContain('type="search" aria-label="Person"');
  expect(html).toContain('placeholder="Search by name"');
  expect(html).toContain('aria-label="Search phones"');
  expect(listArgs()).toEqual({
    paginationOpts: { numItems: 25, cursor: null },
  });
});

it("SP-0232 sends Person with the other filters, preserves it across pages and resets paging on edit or clear", () => {
  render();
  type("Search phones", "PHONE");
  state.status!("suspended");
  render();
  state.next!();
  render();
  expect(listArgs().paginationOpts.cursor).toBe("next-phone-page");

  type("Person", "  Ana Reyes  ");
  render();
  expect(listArgs()).toEqual({
    q: "PHONE",
    person: "Ana Reyes",
    status: "suspended",
    paginationOpts: { numItems: 25, cursor: null },
  });
  state.next!();
  render();
  expect(listArgs()).toMatchObject({
    person: "Ana Reyes",
    paginationOpts: { cursor: "next-phone-page" },
  });
  type("Person", "Ben");
  render();
  expect(listArgs()).toMatchObject({
    person: "Ben",
    paginationOpts: { cursor: null },
  });
  state.next!();
  render();
  type("Person", "");
  render();
  expect(listArgs()).toEqual({
    q: "PHONE",
    status: "suspended",
    paginationOpts: { numItems: 25, cursor: null },
  });
  type("Person", "   ");
  render();
  expect(listArgs()).not.toHaveProperty("person");
});

it("SP-0232 keeps phone queries and the Person control unavailable without administrator access", () => {
  state.canManage = false;
  const html = render();
  expect(html).toContain("Administrator access required");
  expect(html).not.toContain('aria-label="Person"');
  expect(listArgs()).toBe("skip");
});
