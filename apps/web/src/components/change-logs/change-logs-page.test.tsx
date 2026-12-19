import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { APP_ROLES, canAccessWebModule } from "../../lib/module-access";
import {
  getWebNavigation,
  isWebModuleSlug,
  primaryIdFor,
} from "../../config/navigation";
import {
  ChangeLogsPage,
  ChangeLogsView,
  latestIds,
  newestFirst,
  type ChangeLogEntry,
} from "./change-logs-page";

const state = vi.hoisted(() => ({
  result: {} as Record<string, unknown>,
  key: null as unknown,
  path: "",
}));
vi.mock("../../lib/api", () => ({
  useApi: (key: unknown, path: string) => {
    state.key = key;
    state.path = path;
    return state.result;
  },
}));

const entry = (over: Partial<ChangeLogEntry>): ChangeLogEntry => ({
  id: "x",
  product: "website",
  version: null,
  title: "Website update, 4 Dec 2026",
  summary: null,
  items: [],
  published_at: "2026-12-04T14:30:00Z",
  ...over,
});
const ENTRIES: ChangeLogEntry[] = [
  entry({
    id: "w1",
    published_at: "2026-12-03T10:00:00Z",
    title: "Website update, 3 Dec 2026",
    items: [{ kind: "fixed", text: "SAMPLE website fix" }],
  }),
  entry({
    id: "f2",
    product: "field_app",
    version: "1.0.0-beta.88",
    title: "Field app 1.0.0-beta.88",
    published_at: "2026-12-03T05:28:21Z",
    items: [{ kind: "improved", text: "SAMPLE older field tweak" }],
  }),
  entry({
    id: "f1",
    product: "field_app",
    version: "1.0.0-beta.89",
    title: "Field app 1.0.0-beta.89",
    summary: "SAMPLE summary line.",
    published_at: "2026-12-04T14:39:19Z",
    items: [
      { kind: "new", text: "SAMPLE new thing" },
      { kind: "new", text: "SAMPLE second new thing" },
      { kind: "fixed", text: "SAMPLE fixed thing" },
    ],
  }),
  entry({
    id: "w2",
    published_at: "2026-12-04T14:30:00Z",
    items: [{ kind: "new", text: "SAMPLE website new" }],
  }),
];

beforeEach(() => {
  state.result = {};
});

describe("Change Logs page (SP-0273)", () => {
  it("uses plain words without changing saved update entries", () => {
    const update = entry({
      title: "Field app version",
      summary: "Check the app version.",
      items: [{ kind: "improved", text: "App version shown in Account." }],
    });
    const saved = structuredClone(update);
    const html = renderToStaticMarkup(
      createElement(ChangeLogsView, { entries: [update], filter: "all" }),
    );
    expect(html).not.toMatch(/\bapp version\b/i);
    expect(html).toContain("Field app update");
    expect(html).toContain("Check the app update.");
    expect(html).toContain("app update shown in Account.");
    expect(update).toEqual(saved);
  });

  it("has the header, one plain subtitle and the All / Website / Field app filter", () => {
    state.result = { data: { entries: ENTRIES } };
    const html = renderToStaticMarkup(createElement(ChangeLogsPage));
    expect(state.path).toBe("/api/v1/change-logs");
    expect(html).toContain(">Change Logs</h1>");
    expect(html).toContain("All website and Field app updates.");
    const tabs = html.slice(html.indexOf('aria-label="Filter updates"'));
    expect(tabs.indexOf(">All<")).toBeGreaterThan(-1);
    expect(tabs.indexOf(">Website<")).toBeGreaterThan(tabs.indexOf(">All<"));
    expect(tabs.indexOf(">Field app<")).toBeGreaterThan(
      tabs.indexOf(">Website<"),
    );
  });

  it("lists cards newest first with date, product chip, title and Latest on the newest of each product", () => {
    state.result = { data: { entries: ENTRIES } };
    const html = renderToStaticMarkup(createElement(ChangeLogsPage));
    const titles = [
      "Field app 1.0.0-beta.89",
      "Website update, 4 Dec 2026",
      "Website update, 3 Dec 2026",
      "Field app 1.0.0-beta.88",
    ];
    let at = -1;
    for (const title of titles) {
      const next = html.indexOf(`>${title}</h2>`);
      expect(next, title).toBeGreaterThan(at);
      at = next;
    }
    expect(html.match(/data-testid="change-log-entry"/g)).toHaveLength(4);
    expect(html.match(/>Latest</g)).toHaveLength(2);
    // The shared date formatter (Manila): the 4 Dec cards read Dec 4, 2026.
    expect(html).toContain("Dec 4, 2026");
    expect(html).toContain("Dec 3, 2026");
    expect(html).not.toContain("2026-12-04T14:39:19Z</time>");
    expect(html).toMatch(/<time[^>]*>Dec 4, 2026<\/time>/);
    expect(html).toContain("SAMPLE summary line.");
  });

  it("shows only the New / Improved / Fixed sections an entry has, with their bullets", () => {
    const html = renderToStaticMarkup(
      createElement(ChangeLogsView, {
        entries: [ENTRIES[2]!, ENTRIES[1]!],
        filter: "all",
      }),
    );
    const [first, second] = html
      .split('data-testid="change-log-entry"')
      .slice(1);
    expect(first).toContain(">New</h3>");
    expect(first).toContain(">Fixed</h3>");
    expect(first).not.toContain(">Improved</h3>");
    expect(first).toContain("SAMPLE new thing");
    expect(first).toContain("SAMPLE second new thing");
    expect(first!.indexOf(">New</h3>")).toBeLessThan(
      first!.indexOf(">Fixed</h3>"),
    );
    expect(second).toContain(">Improved</h3>");
    expect(second).not.toContain(">New</h3>");
    expect(second).not.toContain(">Fixed</h3>");
  });

  it("filters by product but keeps Latest per product", () => {
    const only = (filter: "website" | "field_app") =>
      renderToStaticMarkup(
        createElement(ChangeLogsView, { entries: ENTRIES, filter }),
      );
    const website = only("website");
    expect(website).toContain("Website update, 4 Dec 2026");
    expect(website).not.toContain("Field app 1.0.0");
    expect(website.match(/>Latest</g)).toHaveLength(1);
    const field = only("field_app");
    expect(field).toContain("Field app 1.0.0-beta.89");
    expect(field).not.toContain("Website update");
    expect(field.match(/data-testid="change-log-entry"/g)).toHaveLength(2);
    expect(field.match(/>Latest</g)).toHaveLength(1);
  });

  it("orders and finds the latest entries independent of server order", () => {
    expect(newestFirst(ENTRIES).map((e) => e.id)).toEqual([
      "f1",
      "w2",
      "w1",
      "f2",
    ]);
    expect([...latestIds(ENTRIES)].sort()).toEqual(["f1", "w2"]);
  });

  it("has loading, error and empty states", () => {
    expect(renderToStaticMarkup(createElement(ChangeLogsPage))).toContain(
      "Loading",
    );
    state.result = { error: new Error("x"), refetch: () => Promise.resolve() };
    const failed = renderToStaticMarkup(createElement(ChangeLogsPage));
    expect(failed).toContain('role="alert"');
    expect(failed).toContain(
      "Updates unavailable. Check your connection, then Try again.",
    );
    expect(failed).toContain("Try again");
    state.result = { data: { entries: [] } };
    expect(renderToStaticMarkup(createElement(ChangeLogsPage))).toContain(
      "No updates yet",
    );
  });
});

describe("Change Logs navigation (SP-0273)", () => {
  it("is a real page and every web role can open it", () => {
    expect(isWebModuleSlug("change-logs")).toBe(true);
    for (const role of APP_ROLES)
      expect(canAccessWebModule("change-logs", role), role).toBe(true);
    expect(canAccessWebModule("change-logs", "distributor")).toBe(false);
    expect(canAccessWebModule("change-logs", null)).toBe(false);
  });

  it("the sidebar shows Change Logs for every role, after Guides and before Setup", () => {
    for (const role of APP_ROLES) {
      const labels = getWebNavigation("/change-logs", (slug) =>
        canAccessWebModule(slug, role),
      ).navGroups.flatMap((group) => group.items.map((item) => item.label));
      expect(labels, role).toContain("Change Logs");
      expect(labels.indexOf("Change Logs"), role).toBeGreaterThan(
        labels.indexOf("Guides"),
      );
      if (labels.includes("Setup"))
        expect(labels.indexOf("Change Logs"), role).toBeLessThan(
          labels.indexOf("Setup"),
        );
    }
    expect(primaryIdFor("/change-logs")).toBe("change-logs");
  });
});
