import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import {
  DataKindBadge,
  DataKindCheckbox,
  DataKindSelect,
  saveDataKind,
} from "./record-data-label";
import {
  RECORD_DATA_TYPES,
  RecordDataWorkspace,
} from "./record-data-workspace";
import type { ListPage } from "./list-page/list-page";

const state = vi.hoisted(() => ({
  mutate: vi.fn(),
  queries: [] as unknown[],
  list: null as Parameters<typeof ListPage>[0] | null,
  data: {
    rows: [
      {
        id: "sample",
        name: "Sample customer",
        code: "SAMPLE",
        data_kind: "unmarked",
        marked_by: null,
      },
    ],
    total: 1,
  },
  requested: "",
}));
vi.mock("../lib/api", () => ({
  mutate: (...args: unknown[]) => state.mutate(...args),
  apiFetch: vi.fn(),
  useLive: vi.fn(),
  useApi: (key: unknown) => {
    state.queries.push(key);
    return { data: state.data, isLoading: false };
  },
}));
vi.mock("./master-data/location", () => ({
  useSetupParam: () => state.requested,
}));
vi.mock("./list-page/list-page", async (original) => {
  const actual = await original<typeof import("./list-page/list-page")>();
  return {
    ...actual,
    ListPage: (props: Parameters<typeof ListPage>[0]) => {
      state.list = props;
      return createElement(actual.ListPage, props);
    },
  };
});
beforeEach(() => {
  state.requested = "";
  state.queries = [];
  state.list = null;
  state.mutate.mockReset().mockResolvedValue({ updated: 1 });
});

it("SP-0400 has distinct live, test and unmarked labels without guessing from names", () => {
  for (const [kind, label] of [
    ["live", "Live data"],
    ["test", "Test data"],
    ["unmarked", "Not marked"],
  ]) {
    expect(
      renderToStaticMarkup(createElement(DataKindBadge, { kind })),
    ).toContain(label);
  }
  expect(renderToStaticMarkup(createElement(DataKindBadge))).toContain(
    "Not marked",
  );
});
it("SP-0400 checkbox is checked only for test and switches back to live", () => {
  const change = vi.fn();
  for (const kind of ["test", "live", "unmarked"]) {
    const element = DataKindCheckbox({
      kind,
      name: "Sample",
      onChange: change,
    });
    const input = element.props.children[0];
    expect(input.props.checked).toBe(kind === "test");
    input.props.onChange({ target: { checked: true } });
    expect(change).toHaveBeenLastCalledWith("test");
    input.props.onChange({ target: { checked: false } });
    expect(change).toHaveBeenLastCalledWith("live");
  }
});
it("SP-0400 data filter offers all, live, test and not marked", () => {
  const html = renderToStaticMarkup(
    createElement(DataKindSelect, { value: "test", onChange: vi.fn() }),
  );
  expect(html).toContain('value="test" selected');
  for (const text of ["All data", "Live data", "Test data", "Not marked"])
    expect(html).toContain(text);
});
it("SP-0400 Setup starts with customers and exposes every supported record type", () => {
  const html = renderToStaticMarkup(createElement(RecordDataWorkspace));
  expect(state.queries[0]).toEqual([
    "record-data",
    { type: "outlets", q: "", dataKind: "", offset: 0 },
  ]);
  for (const [, label] of RECORD_DATA_TYPES)
    expect(html).toContain(label.replaceAll("&", "&amp;"));
  expect(html).toContain("Not marked");
  expect(html).toContain("do not delete, move");
});
it("SP-0400 direct links open People and invalid record types fall back to Customers", () => {
  state.requested = "profiles";
  renderToStaticMarkup(createElement(RecordDataWorkspace));
  expect(state.queries[0]).toEqual([
    "record-data",
    { type: "profiles", q: "", dataKind: "", offset: 0 },
  ]);
  state.requested = "not-a-table";
  state.queries = [];
  renderToStaticMarkup(createElement(RecordDataWorkspace));
  expect(state.queries[0]).toEqual([
    "record-data",
    { type: "outlets", q: "", dataKind: "", offset: 0 },
  ]);
});
it("SP-0400 selected rows mark only those exact identities and invalidate both lists", async () => {
  renderToStaticMarkup(createElement(RecordDataWorkspace));
  const action = state.list?.bulkActions?.find(
    (a) => a.label === "Mark as test",
  );
  expect(action).toBeDefined();
  await action!.run([{ id: "selected-a" }, { id: "selected-b" }]);
  expect(state.mutate).toHaveBeenCalledWith(
    "/api/v1/masters/record-data",
    { type: "outlets", ids: ["selected-a", "selected-b"], dataKind: "test" },
    { invalidate: [["record-data"], ["customers"], ["masters"]] },
  );
});
it("SP-0400 failures are not treated as successful metadata writes", async () => {
  state.mutate.mockRejectedValue(new Error("Not allowed"));
  await expect(saveDataKind("profiles", ["sample"], "test")).rejects.toThrow(
    "Not allowed",
  );
});
