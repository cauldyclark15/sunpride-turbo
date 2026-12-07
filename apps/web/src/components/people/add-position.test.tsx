import {
  createElement,
  isValidElement,
  type FormEvent,
  type ReactNode,
} from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { AddPosition } from "./add-position";

const state = vi.hoisted(() => ({
  values: [] as unknown[],
  index: 0,
  create: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useCallback: (fn: unknown) => fn,
  useState: (initial: unknown) => {
    const index = state.index++;
    if (!(index in state.values)) state.values[index] = initial;
    return [
      state.values[index],
      (value: unknown) => {
        state.values[index] = value;
      },
    ];
  },
}));
vi.mock("../master-data/api", () => ({
  api: { sfa: { positions: { create: "catalog/createPosition" } } },
  useMutation: (path: string) => {
    expect(path).toBe("catalog/createPosition");
    return state.create;
  },
}));
vi.mock("../../lib/telemetry", () => ({
  useFormTelemetry: () => ({
    bind: {},
    abandon: vi.fn(),
    run: (save: () => Promise<unknown>) => save(),
  }),
}));
vi.mock("@heroui/react", () => ({
  Button: (props: Record<string, unknown>) => createElement("button", props),
  Input: (props: Record<string, unknown>) => createElement("input", props),
}));
vi.mock("@sunpride/ui", () => ({
  FormField: ({ children }: { children: ReactNode }) =>
    createElement("label", null, children),
}));
vi.mock("../org-admin", () => ({
  AdminSelectField: (props: Record<string, unknown>) =>
    createElement("select", props),
}));
vi.mock("../cockpit/kit/drawer", () => ({
  Drawer: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? children : null,
}));
type Props = Record<string, unknown>;
function nodes(node: ReactNode): Props[] {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!isValidElement<Props>(node)) return [];
  if (typeof node.type === "function")
    return nodes((node.type as (props: Props) => ReactNode)(node.props));
  return [node.props, ...nodes(node.props.children as ReactNode)];
}
function render() {
  state.index = 0;
  return nodes(AddPosition());
}
function open() {
  const button = render().find((p) => p.children === "Add position")!;
  (button.onPress as () => void)();
  return render();
}
function submit(view: Props[], values: Record<string, string>) {
  const form = view.find((p) => typeof p.onSubmit === "function")!;
  return (
    form.onSubmit as (event: FormEvent<HTMLFormElement>) => Promise<void>
  )({
    preventDefault: vi.fn(),
    currentTarget: values,
  } as unknown as FormEvent<HTMLFormElement>);
}
beforeEach(() => {
  state.values = [];
  state.index = 0;
  state.create.mockReset().mockResolvedValue("position-id");
  vi.stubGlobal(
    "FormData",
    class {
      constructor(private values: Record<string, string>) {}
      get(name: string) {
        return this.values[name] ?? null;
      }
    },
  );
});
it("opens the title/code/category form without a person or account mutation", async () => {
  const view = open();
  expect(view.find((p) => p.name === "label")).toMatchObject({
    required: true,
    maxLength: 200,
  });
  expect(view.find((p) => p.name === "code")).toMatchObject({
    required: true,
    maxLength: 40,
  });
  expect(view.find((p) => p.name === "category")).toMatchObject({
    defaultValue: "field",
  });
  expect(state.create).not.toHaveBeenCalled();
  await submit(view, {
    label: " Junior Salesman ",
    code: " JR_SALESMAN ",
    category: "field",
  });
  expect(state.create).toHaveBeenCalledExactlyOnceWith({
    label: "Junior Salesman",
    code: "JR_SALESMAN",
    category: "field",
  });
  expect(render().find((p) => p.role === "status")?.children).toContain(
    "Select it in Position",
  );
  expect(render().some((p) => p.onSubmit)).toBe(false);
});
it("refuses whitespace-only values before sending and retains an editable form on duplicate refusal", async () => {
  await submit(open(), { label: "  ", code: "JR", category: "field" });
  expect(state.create).not.toHaveBeenCalled();
  expect(render().find((p) => p.role === "alert")?.children).toBe(
    "Enter a position name and code.",
  );
  state.create.mockRejectedValueOnce(
    new Error("A position with this code or name already exists."),
  );
  await submit(render(), {
    label: "Junior Salesman",
    code: "JR",
    category: "field",
  });
  expect(render().find((p) => p.role === "alert")?.children).toContain(
    "already exists",
  );
  expect(render().some((p) => p.onSubmit)).toBe(true);
});
it("does not submit again while the first save is pending", async () => {
  let finish!: () => void;
  state.create.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const values = { label: "Junior Salesman", code: "JR", category: "field" };
  const first = submit(open(), values);
  await submit(render(), values);
  expect(state.create).toHaveBeenCalledTimes(1);
  finish();
  await first;
});
