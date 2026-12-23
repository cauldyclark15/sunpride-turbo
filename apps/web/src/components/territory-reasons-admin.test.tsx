import { ApiError } from "../lib/api/errors";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  TerritoryReasonField,
  TerritoryReasonsAdmin,
  territoryReasonSaveBody,
} from "./territory-reasons-admin";

const state = vi.hoisted(() => ({
  permissions: { capabilities: ["admin.manage"] } as
    { capabilities: string[] } | undefined,
  data: { rows: [] } as
    { rows: { id: string; name: string; version: number }[] } | undefined,
  error: undefined as { message: string } | undefined,
  reads: [] as unknown[],
}));
vi.mock("./master-data/api", async (original) => ({
  ...(await original<typeof import("./master-data/api")>()),
  useQuery: () => state.permissions,
}));
vi.mock("../lib/api", () => ({
  useLive: vi.fn(),
  useApi: (key: unknown) => {
    state.reads.push(key);
    return { data: state.data, error: state.error, refetch: vi.fn() };
  },
  mutate: vi.fn(),
}));
const names = [
  "Expansion of Coverage",
  "Realignment of Territories",
  "Realignment of Agents",
];
beforeEach(() => {
  state.permissions = { capabilities: ["admin.manage"] };
  state.data = {
    rows: names.map((name, n) => ({ id: `reason-${n}`, name, version: 1 })),
  };
  state.error = undefined;
  state.reads = [];
});
const render = (node: React.ReactNode) => renderToStaticMarkup(node);
const form = (name: string) => ({ get: () => name });

describe("SP-0271 required territory reason choices", () => {
  it("uses a required dropdown, no optional label and no free-text control", () => {
    const html = render(<TerritoryReasonField />);
    expect(html).toContain("Reason (required)");
    expect(html).toMatch(/<select[^>]*name="reason"[^>]*required/);
    expect(html).toContain('value="" selected=""');
    expect(html).toContain("Select reason");
    for (const name of names)
      expect(html).toContain(`<option value="${name}">${name}</option>`);
    expect(html).not.toContain("optional");
    expect(html).not.toContain("<textarea");
    expect(html).toContain("/admin?section=territory-reasons");
  });
  it("uses maintained additions rather than a hard-coded list", () => {
    state.data!.rows.push({
      id: "custom",
      name: "Client-approved choice",
      version: 2,
    });
    expect(render(<TerritoryReasonField />)).toContain(
      'value="Client-approved choice"',
    );
  });
  it("explains loading, failed and empty choices without a free-text fallback", () => {
    state.data = undefined;
    expect(render(<TerritoryReasonField />)).toContain("Loading reasons");
    state.error = { message: "Unavailable" };
    expect(render(<TerritoryReasonField />)).toContain("Reload reasons");
    state.error = undefined;
    state.data = { rows: [] };
    expect(render(<TerritoryReasonField />)).toContain("Add a reason in Setup");
  });
  it("provides a separate admin maintenance form with add and edit actions", () => {
    const html = render(<TerritoryReasonsAdmin />);
    expect(html).toContain('data-testid="list-add"');
    expect(html).toContain("Edit Expansion of Coverage");
    expect(html).toContain("Reason name");
    expect(html).toContain("Save territory reason");
    expect(html).toContain("Maintain reasons for territory changes");
    expect(html).toMatch(/<input(?=[^>]*name="name")(?=[^>]*required)[^>]*>/);
  });
  it("does not request choices or expose the editor to non-admins", () => {
    state.permissions = { capabilities: ["territory.read"] };
    const html = render(<TerritoryReasonsAdmin />);
    expect(html).toContain("Administrator access required");
    expect(html).not.toContain("Save territory reason");
    expect(state.reads).toEqual([null]);
  });
  it("shows maintenance read errors instead of an empty list", () => {
    state.data = undefined;
    state.error = new ApiError({
      code: "server_error",
      message: "Reload this page",
    });
    expect(render(<TerritoryReasonsAdmin />)).toContain(
      "Could not finish. Check details, then try again.",
    );
  });
  it("trims additions and includes the original version only for edits", () => {
    expect(territoryReasonSaveBody(form("  Expansion of Coverage  "))).toEqual({
      name: names[0],
    });
    expect(
      territoryReasonSaveBody(form(" Renamed "), {
        id: "r1",
        name: "Old",
        version: 3,
      }),
    ).toEqual({ id: "r1", name: "Renamed", baseVersion: 3 });
  });
  it("rejects whitespace-only reason names", () => {
    expect(() => territoryReasonSaveBody(form("  "))).toThrow(
      "Enter a reason name.",
    );
  });
});
