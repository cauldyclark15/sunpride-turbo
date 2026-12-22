import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePageSelection } from "./selection";

const state = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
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
type Row = { id: string; name: string };
let selection: ReturnType<typeof usePageSelection<Row>>;
function Probe({
  rows,
  scope,
  capture,
}: {
  rows: Row[];
  scope: string;
  capture: (value: ReturnType<typeof usePageSelection<Row>>) => void;
}) {
  capture(usePageSelection(rows, (row) => row.id, scope));
  return null;
}
function render(rows: Row[], scope = "all") {
  state.cursor = 0;
  renderToStaticMarkup(
    <Probe
      rows={rows}
      scope={scope}
      capture={(value) => {
        selection = value;
      }}
    />,
  );
  return selection!;
}
const a = { id: "a", name: "Ana" };
const b = { id: "b", name: "Ben" };
const c = { id: "c", name: "Carlo" };
beforeEach(() => {
  state.values = [];
});

describe("SP-0402 cross-page picks", () => {
  it("keeps only selected rows across loading, empty and later pages, refreshes visible values and never duplicates", () => {
    render([a, b]).toggle("a");
    expect(render([]).chosen).toEqual([a]);
    render([c]).toggle("c");
    expect(render([c]).chosen).toEqual([a, c]);
    const updated = { ...a, name: "Ana Reyes" };
    expect(render([updated, b]).chosen).toEqual([updated, c]);
    render([updated, b]).toggle("a");
    expect(render([c]).chosen).toEqual([c]);
    render([c]).setPicked(new Set());
    expect(render([a, b]).chosen).toEqual([]);
  });
  it("selects and deselects the current page without erasing picks on another page", () => {
    render([a]).togglePage();
    render([b, c]).togglePage();
    expect(render([b, c]).allPicked).toBe(true);
    expect(selection.chosen).toEqual([a, b, c]);
    selection.togglePage();
    expect(render([a]).chosen).toEqual([a]);
    expect(selection.allPicked).toBe(true);
  });
  it.each(["search", "filter", "permissions", "person"])(
    "retires picks on %s changes even after returning to the old view",
    (scope) => {
      render([a]).toggle("a");
      expect(render([a], scope).chosen).toEqual([]);
      expect(render([a]).chosen).toEqual([]);
    },
  );
});
