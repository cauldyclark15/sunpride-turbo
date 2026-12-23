import React, { createElement, type FormEvent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { DevicesAdmin } from "./devices-admin";
import type { Device, DeviceReport } from "./master-data/model";

const state = vi.hoisted(() => ({
  values: [] as unknown[],
  cursor: 0,
  allowed: true,
  ready: true,
  device: {} as Device,
  buttons: {} as Record<
    string,
    Array<{ press?: () => void; disabled: boolean }>
  >,
  submit: undefined as
    undefined | ((event: FormEvent<HTMLFormElement>) => Promise<void>),
  reason: undefined as undefined | ((value: string) => void),
  mutation: vi.fn(),
  openRow: undefined as undefined | (() => void),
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
function record(type: unknown, props: Record<string, unknown>) {
  // Clicking a row in the shared table is how a phone is opened.
  if (
    typeof type === "function" &&
    type.name === "ListPage" &&
    props.stateKey === "phones"
  )
    state.openRow = () => (props.onRow as (row: Device) => void)(state.device);
  if (type === "form" && props["aria-label"] === "Reinstate phone")
    state.submit = props.onSubmit as typeof state.submit;
}
vi.mock("react/jsx-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-runtime")>();
  const wrap =
    (fn: typeof actual.jsx) =>
    (type: React.ElementType, props: Record<string, unknown>, key: string) => {
      record(type, props);
      return fn(type, props, key);
    };
  return { ...actual, jsx: wrap(actual.jsx), jsxs: wrap(actual.jsxs) };
});
vi.mock("react/jsx-dev-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-dev-runtime")>();
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      record(args[0], args[1] as Record<string, unknown>);
      return actual.jsxDEV(...args);
    },
  };
});
vi.mock("./master-data/api", async (original) => ({
  ...(await original<typeof import("./master-data/api")>()),
  useQuery: (path: string, args: unknown) => {
    if (args === "skip") return undefined;
    if (path === "org/permissions")
      return { capabilities: state.allowed ? ["phones.manage"] : [] };
    if (path === "people/devices/list")
      return { page: [state.device], isDone: true };
    if (path === "people/devices/report" && state.ready)
      return {
        device: state.device,
        lastAcknowledgedAt: null,
        acknowledged: [],
        acknowledgedMore: false,
        history: [],
      } satisfies DeviceReport;
    return undefined;
  },
  useMutation: (path: string) => (args: unknown) => state.mutation(path, args),
}));
vi.mock("./master-data/location", () => ({ useSetupParam: () => "" }));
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
vi.mock("./latest-field-app", () => ({ LatestFieldApp: () => null }));
vi.mock("./phone-controls", () => ({
  PhoneControls: () => <p>Phone controls</p>,
}));
vi.mock("./storepos/storepos-admin", () => ({ StorePosAdmin: () => null }));
vi.mock("./phone-custody-actions", () => ({ PhoneCustodyActions: () => null }));
vi.mock("./org-admin", () => ({
  AdminSelectField: ({
    label,
    onChange,
    options,
  }: {
    label: string;
    onChange: (value: string) => void;
    options: Array<{ id: string; label: string }>;
  }) => {
    if (label === "Reason") state.reason = onChange;
    return (
      <select aria-label={label}>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    );
  },
}));
vi.mock("@heroui/react", () => ({
  Button: ({
    children,
    onPress,
    isDisabled,
    isPending,
    type,
  }: {
    children: string;
    onPress?: () => void;
    isDisabled?: boolean;
    isPending?: boolean;
    type?: "submit";
  }) => {
    (state.buttons[children] ??= []).push({
      press: onPress,
      disabled: !!(isDisabled || isPending),
    });
    return (
      <button type={type} disabled={isDisabled || isPending}>
        {children}
      </button>
    );
  },
}));
vi.mock("@sunpride/ui", () => ({
  Card: ({ label, children }: { label: string; children: React.ReactNode }) => (
    <section aria-label={label}>{children}</section>
  ),
  DataTable: ({
    rows,
    columns,
  }: {
    rows: Device[];
    columns: Array<{ key: string; render: (row: Device) => React.ReactNode }>;
  }) => (
    <div>
      {rows.map((row) => (
        <div key={row.deviceId}>
          {columns.map((col) => (
            <div key={col.key}>{col.render(row)}</div>
          ))}
        </div>
      ))}
    </div>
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
  ListRow: () => null,
  Notice: ({ title }: { title: string }) => <p>{title}</p>,
  Pager: () => null,
  StatusPill: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  WorkspaceIcon: () => null,
}));
function render() {
  state.cursor = 0;
  state.buttons = {};
  state.submit = undefined;
  state.reason = undefined;
  return renderToStaticMarkup(createElement(DevicesAdmin));
}
function press(label: string) {
  const button = state.buttons[label]?.find((b) => b.press);
  expect(button).toBeDefined();
  expect(button!.disabled).toBe(false);
  button!.press!();
}
const event = () =>
  ({ preventDefault: vi.fn() }) as unknown as FormEvent<HTMLFormElement>;
beforeEach(() => {
  state.values = [];
  state.allowed = true;
  state.ready = true;
  state.mutation.mockReset().mockResolvedValue(null);
  state.device = {
    deviceId: "sample-phone",
    profileId: "sample-person",
    inventoryTag: "SAMPLE-PHONE",
    employeeName: "Sample Person",
    status: "suspended",
    model: "Sample Android",
    platform: "android",
    lastSeenAt: null,
    statusAt: null,
    offlineLeaseExpiresAt: null,
  };
});

it("SP-0266 offers Reinstate phone directly on a suspended row before opening details", () => {
  const html = render();
  expect(html).toContain('data-table-id="phones"');
  expect(html).toContain('data-row-key="sample-phone"');
  expect(html).toContain("Reinstate phone");
  expect(html).not.toContain('aria-label="Phone detail"');
  expect(state.submit).toBeUndefined();
  expect(state.mutation).not.toHaveBeenCalled();
});
it.each(["active", "revoked"] as const)(
  "SP-0266 never offers reinstatement for a %s phone",
  (status) => {
    state.device.status = status;
    expect(render()).not.toContain("Reinstate phone");
    state.openRow!();
    const html = render();
    expect(html).not.toContain("Reinstate phone");
    expect(html).toContain(
      status === "active" ? "Suspend phone" : "A revoked phone stays revoked",
    );
  },
);
it("SP-0266 opens the reason and explicit confirmation above phone controls and history, then uses the chosen phone", async () => {
  render();
  press("Reinstate phone");
  const html = render();
  expect(html).toContain('aria-label="Reinstate phone"');
  expect(html).toContain("Found or Other");
  expect(html.indexOf('aria-label="Phone access"')).toBeLessThan(
    html.indexOf("Phone controls"),
  );
  expect(html.indexOf('aria-label="Reinstate phone"')).toBeLessThan(
    html.indexOf("History"),
  );
  expect(state.mutation).not.toHaveBeenCalled();
  state.reason!("found");
  render();
  await state.submit!(event());
  expect(state.mutation).toHaveBeenCalledExactlyOnceWith(
    "people/devices/reinstate",
    { deviceId: "sample-phone", reason: "found" },
  );
  state.device.status = "active";
  const refreshed = render();
  expect(refreshed).toContain("Phone reinstated");
  expect(refreshed).toContain("Suspend phone");
  expect(refreshed).not.toContain("Reinstate phone");
});
it("SP-0266 opening the row also puts the suspended phone's action before its history", () => {
  render();
  state.openRow!();
  const html = render();
  expect(html.indexOf('aria-label="Phone access"')).toBeLessThan(
    html.indexOf("History"),
  );
  expect(html).toContain("Reinstate phone");
  expect(state.submit).toBeUndefined();
});
it("SP-0266 waits for the phone report before opening confirmation", () => {
  state.ready = false;
  render();
  press("Reinstate phone");
  expect(render()).toContain("Loading phone");
  expect(state.submit).toBeUndefined();
  state.ready = true;
  expect(render()).toContain('aria-label="Reinstate phone"');
});
it("SP-0266 cancel and missing reason never change phone access", async () => {
  render();
  press("Reinstate phone");
  render();
  await state.submit!(event());
  expect(render()).toContain("Choose a reason");
  expect(state.mutation).not.toHaveBeenCalled();
  press("Cancel");
  render();
  expect(state.submit).toBeUndefined();
  expect(state.mutation).not.toHaveBeenCalled();
});
it("SP-0266 keeps a refused reinstatement visible without pretending it succeeded", async () => {
  state.mutation.mockRejectedValueOnce(
    new Error("Finish the pending recovery first"),
  );
  render();
  press("Reinstate phone");
  render();
  state.reason!("other");
  render();
  await state.submit!(event());
  const html = render();
  expect(html).toContain('role="alert"');
  expect(html).toContain("Finish the pending recovery first");
  expect(html).not.toContain("Phone reinstated");
  expect(state.submit).toBeDefined();
});
it("SP-0266 disables phone switching and repeated confirmation while saving", async () => {
  let complete!: () => void;
  state.mutation.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
  );
  render();
  press("Reinstate phone");
  render();
  state.reason!("found");
  render();
  const saving = state.submit!(event());
  render();
  state.device = { ...state.device, deviceId: "another-phone" };
  state.openRow!();
  state.device = { ...state.device, deviceId: "sample-phone" };
  expect(render()).toContain('aria-label="Reinstate phone"');
  expect(state.buttons["Reinstate phone"]!.every((b) => b.disabled)).toBe(true);
  expect(state.buttons["Cancel"]!.every((b) => b.disabled)).toBe(true);
  await state.submit!(event());
  expect(state.mutation).toHaveBeenCalledTimes(1);
  complete();
  await saving;
});
it("SP-0266 keeps reinstatement unavailable without phone-management access", () => {
  state.allowed = false;
  const html = render();
  expect(html).toContain("Administrator access required");
  expect(html).not.toContain("Reinstate phone");
});
