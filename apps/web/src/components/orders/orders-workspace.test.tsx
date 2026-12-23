import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  drawerKeys,
  fieldReviewHeading,
  filtersFromSearch,
  OrderDrawer,
  OrdersWorkspace,
  savedView,
} from "./orders-workspace";
import { creditLabel, money } from "./model";
const state = vi.hoisted(() => ({
  can: true,
  values: {} as Record<string, unknown>,
  error: null as { message: string } | null,
}));
vi.mock("../../lib/api", () => ({
  useApi: (key: unknown[]) => ({
    data: key ? state.values[String(key[1])] : undefined,
    error: state.error,
    refetch: vi.fn(),
  }),
  apiFetch: vi.fn(),
  mutate: vi.fn(),
  useLive: vi.fn(),
}));
vi.mock("../../lib/auth", () => ({
  usePermissions: () => ({ can: () => state.can }),
}));
const order = {
  id: "raw-order-id",
  orderNumber: "SP-1234",
  status: "pending_approval",
  customerCode: "C100",
  customerName: "Market Store",
  salespersonName: "Ana Reyes",
  salespersonProfileId: "raw-person",
  channel: "gt",
  territoryName: "North Cebu",
  territoryId: "raw-territory",
  serviceDate: "2026-10-19",
  totalCentavos: null,
  creditStatus: "unknown",
  source: "Field order",
};
beforeEach(() => {
  state.can = true;
  state.error = null;
  state.values = {
    list: {
      rows: [order],
      next: null,
      period: { from: "2026-10-01", to: "2026-10-19" },
      compare: { from: "2026-09-12", to: "2026-09-30" },
      summary: {
        count: 1,
        totalCentavos: null,
        priorCentavos: 0,
        waiting: 1,
        overCredit: 0,
        unpriced: 1,
        targetCentavos: null,
      },
      trend: [{ date: "2026-10-19", orders: 1, totalCentavos: null }],
    },
    detail: {
      ...order,
      canDecide: true,
      lines: [
        {
          productCode: "P1",
          description: "Canned food",
          quantity: 2,
          quantityBase: 48,
          uom: "CS",
          unitPriceCentavos: null,
          lineTotalCentavos: null,
        },
      ],
      pricing: {
        lines: [{ productCode: "P1", source: "office" }],
        promotionsApplied: [],
      },
      credit: {
        status: "unknown",
        limit: 100000,
        exposure: null,
        definition:
          "Open captured orders only; SAP receivables are not connected.",
      },
      history: [
        {
          id: "raw-history",
          name: "Office Admin",
          to: "pending_approval",
          reason: "Buyer emailed",
          at: 1792368000000,
        },
      ],
    },
  };
});
describe("commercial control workspace", () => {
  it("shows exceptions, prior comparison, target action, trend and named drill rows", () => {
    const html = renderToStaticMarkup(createElement(OrdersWorkspace));
    for (const text of [
      "Order numbers",
      "Waiting for my approval",
      "Today",
      "Over credit",
      "Rejected this week",
      "Prior period:",
      "Set target",
      "Missing prices",
      "Daily booked value",
      "Market Store",
      "Ana Reyes",
      "Download",
    ])
      expect(html).toContain(text);
    expect(html).toContain("North Cebu");
    expect(
      renderToStaticMarkup(
        createElement(OrderDrawer, { id: "raw-order-id", onClose: vi.fn() }),
      ),
    ).toContain("North Cebu");
    expect(html).toContain('data-testid="list-table"');
    expect(html).not.toContain("data-compact-queue-row");
    expect(html.replace(/<[^>]*>/g, "")).not.toContain("raw-order-id");
    expect(html).not.toContain("raw-person");
    expect(html).not.toContain("pending_approval</td>");
  });
  it("compares booked value with the shared governed sales target", () => {
    state.values["target-context"] = {
      kpis: [{ key: "target", value: 100000 }],
    };
    state.values.list = {
      ...(state.values.list as object),
      summary: {
        count: 1,
        totalCentavos: 25000,
        priorCentavos: 20000,
        waiting: 1,
        overCredit: 0,
        unpriced: 0,
        targetCentavos: null,
      },
    };
    const html = renderToStaticMarkup(createElement(OrdersWorkspace));
    expect(html).toContain("25.0% of period target");
    expect(html).toContain("₱1,000.00");
    expect(html).toContain("Review target");
  });
  it("WEB-166: shows dates in plain words, never raw ISO dates", () => {
    const visible = (html: string) =>
      html.replace(/<input[^>]*>/g, "").replace(/<[^>]+>/g, " ");
    const list = visible(renderToStaticMarkup(createElement(OrdersWorkspace)));
    const drawer = visible(
      renderToStaticMarkup(
        createElement(OrderDrawer, { id: "raw-order-id", onClose: vi.fn() }),
      ),
    );
    for (const text of [list, drawer])
      expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}|\b\d{2}-\d{2}\b/);
    expect(list).toContain("Oct 19");
    expect(list).toContain("Oct 1 – Oct 19");
    expect(drawer).toContain("Oct 19");
  });
  it("keeps unknown money distinct from a real zero", () => {
    expect(money(null)).toBe("Unknown");
    expect(money(0)).toBe("₱0.00");
    expect(creditLabel("unknown")).toBe("Credit unknown");
  });
  it("opens named lines, frozen price source, credit and history with a close action", () => {
    const html = renderToStaticMarkup(
      createElement(OrderDrawer, { id: "raw-order-id", onClose: vi.fn() }),
    );
    for (const text of [
      "Order detail",
      "Close order detail",
      "Canned food",
      "Quantity",
      "Unit",
      "Office channel price",
      "Promotions applied",
      "Credit unknown",
      "Office Admin",
      "Buyer emailed",
      "Save decision",
    ])
      expect(html).toContain(text);
    expect(html).toContain(">2<");
    expect(html).toContain(">CS<");
    expect(html).not.toContain("raw-history");
  });
  it("Escape closes the drawer and prevents the underlying page handling it", () => {
    const close = vi.fn(),
      preventDefault = vi.fn();
    drawerKeys(
      { key: "Escape", shiftKey: false, preventDefault },
      {} as HTMLElement,
      close,
    );
    expect(close).toHaveBeenCalledOnce();
    expect(preventDefault).toHaveBeenCalledOnce();
  });
  it("does not offer self-approval when the server denies the action", () => {
    state.values.detail = {
      ...(state.values.detail as object),
      canDecide: false,
    };
    expect(
      renderToStaticMarkup(
        createElement(OrderDrawer, { id: "x", onClose: vi.fn() }),
      ),
    ).not.toContain("Save decision");
  });
  it("SP-0412 shows the missing coverage approval and retry action on a phone order", () => {
    const reason =
      "Salesman has no approved coverage plan for the order's month. Approve the plan for that month before retrying.";
    state.values["field-review"] = {
      rows: [
        {
          id: "private-queue-id",
          storeName: "Market Store",
          salespersonName: "Ana Reyes",
          serviceDate: "2026-12-23",
          status: "review",
          reviewCode: "mcp_required",
          reason,
        },
      ],
      total: 1,
      truncated: false,
    };
    const html = renderToStaticMarkup(createElement(OrdersWorkspace));
    const visible = html.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'");
    expect(visible).toContain(reason);
    expect(visible).toContain("Retry after setup");
    expect(visible).not.toContain("mcp_required");
    expect(visible).not.toContain("private-queue-id");
    expect(visible).not.toContain(
      "Captured order needs selling setup or authorization review",
    );
  });
  it("does not show stale rows after a refusal", () => {
    state.error = { message: "Outside your area" };
    const html = renderToStaticMarkup(createElement(OrdersWorkspace));
    expect(html).toContain("Outside your area");
    expect(html).not.toContain("Market Store");
    expect(html).toContain("Could not load orders. Try again.");
    expect(html.match(/>Try again<\/button>/g)).toHaveLength(1);
  });
  it("r6: a /orders?status=…&view=… link applies its filters on load", () => {
    const f = filtersFromSearch(
      "?status=pending_approval&view=waiting&bogus=1",
    );
    expect(f.status).toBe("pending_approval");
    expect(f.view).toBe("waiting");
    expect("bogus" in f).toBe(false);
    // Missing from/to keep the default month window.
    expect(f.from).toMatch(/^\d{4}-\d{2}-01$/);
    expect(filtersFromSearch("?from=2026-11-01&to=2026-11-13").to).toBe(
      "2026-11-13",
    );
  });
  it("r6: the page reads the URL on first render", () => {
    vi.stubGlobal("window", {
      location: { search: "?status=rejected", pathname: "/orders" },
      history: { replaceState: vi.fn() },
    });
    try {
      const html = renderToStaticMarkup(createElement(OrdersWorkspace));
      expect(html).toMatch(/<option value="rejected" selected=""/);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("builds the exact saved-view server filters", () => {
    expect(savedView("Waiting for my approval")).toEqual({
      view: "waiting",
      status: "pending_approval",
    });
    expect(savedView("Over credit")).toEqual({ view: "over", status: "" });
    expect(savedView("Rejected this week").status).toBe("rejected");
    expect(savedView("Today").from).toBe(savedView("Today").to);
  });
  it("mounts no denied content", () => {
    state.can = false;
    expect(renderToStaticMarkup(createElement(OrdersWorkspace))).toBe("");
  });
});

describe("field order review heading (WEB-106)", () => {
  it("is singular for one order", () => {
    expect(fieldReviewHeading(1)).toBe(
      "1 captured phone order waiting for commercial review",
    );
    expect(fieldReviewHeading(3)).toBe(
      "3 captured phone orders waiting for commercial review",
    );
  });
});
