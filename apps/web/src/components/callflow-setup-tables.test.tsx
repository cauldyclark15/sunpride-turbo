import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { CallFlowAdmin } from "./callflow-admin";

const state = vi.hoisted(() => ({ allowed: true, search: "" }));
vi.mock("../lib/auth/session", () => ({
  useSession: () => ({
    profile: { active: true, role: state.allowed ? "super_admin" : "sales" },
  }),
}));
vi.mock("./list-page/table-location", () => ({
  useTableLocation: () => new URLSearchParams(state.search),
  setTableLocation: vi.fn(),
}));
const data = {
  definitions: Array.from({ length: 56 }, (_, i) => ({
    id: `flow-${i}`,
    channelProfile: `sample_${i}`,
    version: i + 1,
    label: `Sample flow ${i}`,
    steps: [
      {
        key: "in",
        adapter: "check_in",
        label: "Check in",
        required: true,
        condition: "always",
      },
    ],
    effectiveFrom: Date.parse("2026-12-01T00:00:00Z"),
    effectiveTo: null,
    source: i % 2 ? "office" : "sample",
  })),
  bindings: Array.from({ length: 56 }, (_, i) => ({
    id: `binding-${i}`,
    app: "field-android",
    channel_code: String(i),
    outlet_class: "*",
    channel_profile: `sample_${i}`,
    version: i + 1,
    effective_from: "2026-12-01T00:00:00Z",
  })),
  policies: Array.from({ length: 56 }, (_, i) => ({
    id: `policy-${i}`,
    channel_profile: `sample_${i}`,
    outlet_class: "*",
    version: i + 1,
    radius_meters: i + 1,
    max_accuracy_meters: 50,
    max_fix_age_ms: 60000,
    min_dwell_ms: 180000,
    effective_from: "2026-12-01T00:00:00Z",
    source: "sample",
  })),
  reasons: Array.from({ length: 56 }, (_, i) => ({
    id: `reason-${i}`,
    code: `sample_${i}`,
    label: `Sample reason ${i}`,
    version: i + 1,
    effective_from: "2026-12-01T00:00:00Z",
    source: "sample",
  })),
};
vi.mock("../lib/api", () => ({
  useApi: () => ({ data, refetch: vi.fn() }),
  apiFetch: vi.fn(),
  mutate: vi.fn(),
  useLive: vi.fn(),
}));
beforeEach(() => {
  state.allowed = true;
  state.search = "";
});
const html = () => renderToStaticMarkup(createElement(CallFlowAdmin));
it("uses the shared table for every call-flow setup list with one fact per column", () => {
  const out = html();
  for (const id of [
    "call-flows",
    "call-flow-bindings",
    "call-flow-policies",
    "call-flow-reasons",
  ])
    expect(out).toContain(`data-table-id="${id}"`);
  expect(out.match(/role="search"/g)).toHaveLength(4);
  expect(out.match(/>Download</g)).toHaveLength(4);
  expect(out).toContain("Location accuracy (metres)");
  expect(out).toContain("Minimum time (minutes)");
  expect(out).toContain("56 call flows");
  expect(out).toContain("56 channel choices");
  expect(out).toContain("56 policies");
  expect(out).toContain("56 reasons");
});
it("keeps each setup list's page and search independent", () => {
  state.search = "call-flows.page=2&call-flow-reasons.q=Sample+reason+2";
  const out = html();
  expect(out).toContain("Sample flow 55");
  expect(out).not.toContain("Sample flow 0</");
  expect(out).toContain("Sample reason 20");
  expect(out).not.toContain("Sample reason 1</");
});
it("retains the administrator-only boundary and the existing publication forms", () => {
  expect(html()).toContain('data-telemetry-id="callflow_2"');
  expect(html()).toContain('data-telemetry-id="callflow_3"');
  expect(html()).toContain('data-telemetry-id="callflow_4"');
  state.allowed = false;
  expect(html()).not.toContain('data-testid="list-page"');
  expect(html()).toContain("Administrator access is required");
});
