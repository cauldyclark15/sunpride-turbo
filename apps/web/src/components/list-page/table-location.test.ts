import { afterEach, expect, it, vi } from "vitest";
import { setTableLocation } from "./table-location";

afterEach(() => vi.unstubAllGlobals());
it("lets Next update useSearchParams while preserving unrelated table and period keys", () => {
  const replaceState = vi.fn();
  const dispatchEvent = vi.fn();
  vi.stubGlobal("window", {
    location: {
      href: "http://127.0.0.1:5051/sales-force?tab=plans&month=2026-12&q=ana&page=2&other.q=keep",
    },
    history: {
      state: { __NA: true, tree: "existing Next state" },
      replaceState,
    },
    dispatchEvent,
  });
  setTableLocation({ q: null, page: null, planBranch: "Cebu" });
  const [data, title, url] = replaceState.mock.calls[0]!;
  expect(data).toBeNull();
  expect(title).toBe("");
  expect(url.searchParams.get("q")).toBeNull();
  expect(url.searchParams.get("page")).toBeNull();
  expect(Object.fromEntries(url.searchParams)).toEqual({
    tab: "plans",
    month: "2026-12",
    "other.q": "keep",
    planBranch: "Cebu",
  });
  expect(dispatchEvent.mock.calls[0]![0].type).toBe("popstate");
});

it("changes URL state atomically without copying Next's private history marker", () => {
  const replaceState = vi.fn(),
    dispatchEvent = vi.fn();
  vi.stubGlobal("window", {
    location: {
      href: "http://local/admin?section=people&people.q=old&people.page=3&people.status=Active",
    },
    history: { state: { __NA: true }, replaceState },
    dispatchEvent,
  });
  setTableLocation({
    "people.q": null,
    "people.page": null,
    "people.status": null,
    "other.page": "2",
  });
  const [state, title, url] = replaceState.mock.calls[0]!;
  expect(state).toBeNull();
  expect(title).toBe("");
  expect(url.pathname).toBe("/admin");
  expect([...url.searchParams]).toEqual([
    ["section", "people"],
    ["other.page", "2"],
  ]);
  expect(dispatchEvent).toHaveBeenCalledOnce();
  expect(dispatchEvent.mock.calls[0]![0].type).toBe("popstate");
});
