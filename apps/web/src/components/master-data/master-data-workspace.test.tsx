import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiProvider, ApiStore, apiFetch } from "../../lib/api";
import { orgQueryParams, useOrgMutation } from "./api";
import { collectExport, csvText } from "./export";
import { BaseUnitSelect, MasterDataWorkspace } from "./master-data-workspace";
import { SetupHealth } from "./setup-health";
import type { CommandArgs } from "./model";

const args = { allPages: true };
function storeWith(path: string, data: unknown) {
  const store = new ApiStore();
  store.setData(["setup", "org/permissions", {}], {
    capabilities: ["masterdata.manage", "outlet.read"],
    role: "super_admin",
    scopeUnitIds: [],
  });
  store.setData(
    [
      "setup",
      path,
      path === "catalog/products/list" ? { allPages: true } : args,
    ],
    data,
  );
  return store;
}
const render = (store: ApiStore, node: React.ReactNode) =>
  renderToStaticMarkup(createElement(ApiProvider, { store }, node));
afterEach(() => vi.unstubAllGlobals());
const sapRow = {
  _id: "sap-product-id",
  code: "SKU-1",
  name: "Sample meat",
  category: "Sample",
  uom: "PCS",
  uomDisplay: "1 case = 24 pcs",
  priceStatus: "Governed price required",
  active: true,
  conversions: [],
};

describe("master data using the real API hooks", () => {
  it("uses the catalog createdAt timestamp for the displayed and filterable product date", () => {
    const store = storeWith("catalog/products/list", {
      page: [{ ...sapRow, createdAt: Date.parse("2026-12-23T00:00:00Z") }],
      isDone: true,
      continueCursor: "",
    });
    const html = render(store, createElement(MasterDataWorkspace));
    expect(html).toContain("Dec 23, 2026");
    expect(html).not.toContain("Not available");
  });
  it("shows product pack conversion and governed price status, never the legacy zero price or raw identity", () => {
    const store = storeWith("catalog/products/list", {
      page: [
        {
          _id: "private-product-id",
          code: "SKU-1",
          name: "Sample meat",
          category: "Sample",
          uom: "PCS",
          uomDisplay: "1 case = 24 pcs",
          priceStatus: "Governed price required",
          active: true,
          conversions: [],
        },
      ],
      isDone: true,
      continueCursor: "",
    });
    const html = render(store, createElement(MasterDataWorkspace));
    expect(html).toContain("1 case = 24 pcs");
    expect(html).toContain("Sample meat");
    expect(html).not.toContain(">private-product-id<");
    expect(html).not.toContain("₱0");
    expect(html).toContain("Search products");
    expect(html).toContain('data-testid="list-pages"');
    expect(html).toContain("Download");
    // Add product sits in the header row, before the table
    expect(html).toMatch(/data-testid="list-add"[^>]*>.*Add product/);
    expect(html).toContain('data-testid="list-table"');
    expect(html.indexOf("list-add")).toBeLessThan(html.indexOf("list-table"));
    // a visible Edit on the row; no repeated price jargon, no intro paragraph
    expect(html).toMatch(/aria-label="Edit Sample meat"[^>]*>Edit<\/button>/);
    expect(html).not.toContain("Governed price");
    expect(html).not.toContain("governed price lists");
    expect(html).toContain("Price list");
    expect(html).toContain("Not set");
    expect(html).toContain("Date added");
    expect(html).toContain("Review prices");
    // phone: ListPage rows become cards; no sideways-scrolling <table>
    expect(html).not.toContain("<table");
  });
  it("shows customer channel, territory and peso credit instead of a database identity", () => {
    const store = storeWith("catalog/customers/list", {
      page: [
        {
          _id: "private-customer-id",
          code: "C-001",
          name: "Sample customer",
          channel: "GT",
          territory: "Cebu",
          creditLimitCentavos: 2500000,
          active: true,
        },
      ],
      isDone: true,
      continueCursor: "",
    });
    const html = render(
      store,
      <MasterDataWorkspace initialSection="customers" />,
    );
    expect(html).toContain("Sample customer");
    expect(html).toContain("GT");
    expect(html).toContain("Cebu");
    expect(html).toContain("25,000.00");
    expect(html.replace(/<[^>]*>/g, "")).not.toContain("private-customer-id");
  });
  it("shows store scope names, explicit missing credit and an Edit button that stays on the list", () => {
    const store = storeWith("outlets/list", {
      page: [
        {
          _id: "store-selection",
          code: "S-01",
          name: "Sample store",
          channel: "PMOT",
          territoryName: "South Cebu",
          status: "active",
        },
      ],
      isDone: true,
      continueCursor: "",
    });
    const html = render(
      store,
      <MasterDataWorkspace initialSection="outlets" />,
    );
    expect(html).toContain("South Cebu");
    // Edit opens over the list, so Close comes back to the same search.
    expect(html).toContain('aria-label="Edit Sample store"');
    expect(html).not.toContain("/customers?edit=");
    expect(html).not.toContain("Add store");
    expect(html).not.toContain(">store-selection<");
  });
  it("opens Setup health with five actionable exceptions and honest unknown prior history", () => {
    const store = new ApiStore();
    store.setData(["setup", "org/setup-health", {}], {
      asOf: 0,
      comparisonNote: "Prior history is not available.",
      items: ["people", "outlets", "routes", "prices", "pins"].map(
        (key, i) => ({
          key,
          label: `Missing ${key}`,
          count: i === 0 ? null : i,
          target: 0,
          prior: null,
          trend: [],
          fix: key,
          href: `/admin?section=${key}`,
        }),
      ),
    });
    const html = render(store, createElement(SetupHealth));
    expect(html).toContain("Setup health");
    expect(html.match(/Review and fix/g)).toHaveLength(5);
    expect(html).toContain("Target: 0");
    expect(html).toContain("Unknown");
    expect(html).toContain("Prior history is not available.");
  });
  it("preserves no-data versus loading and hides edit controls when not permitted", () => {
    const store = storeWith("catalog/products/list", {
      page: [],
      isDone: true,
      continueCursor: "",
    });
    store.setData(["setup", "org/permissions", {}], {
      capabilities: [],
      role: "viewer",
      scopeUnitIds: [],
    });
    const html = render(store, createElement(MasterDataWorkspace));
    expect(html).toContain("No products yet");
    expect(html).not.toContain(">Edit<");
    expect(html).not.toContain('data-testid="list-add"');
    expect(html).not.toContain("Loading master data");
  });
  it("keeps Add product and row Edit when SAP does not own products", () => {
    const store = storeWith("catalog/products/list", {
      page: [sapRow],
      isDone: true,
      continueCursor: "",
    });
    const html = render(store, createElement(MasterDataWorkspace));
    expect(html).toContain('data-testid="list-add"');
    expect(html).toContain(">Edit</button>");
    expect(html).not.toContain("come from SAP");
  });
  it("is read-only with one plain line when SAP owns products", () => {
    const store = storeWith("catalog/products/list", {
      page: [sapRow],
      isDone: true,
      continueCursor: "",
    });
    store.setData(["setup", "org/permissions", {}], {
      capabilities: ["masterdata.manage", "outlet.read"],
      role: "super_admin",
      scopeUnitIds: [],
      sapOwnsMasters: true,
      sapOwnsPrices: true,
    });
    const html = render(store, createElement(MasterDataWorkspace));
    expect(html).toContain("Sample meat");
    expect(html).not.toContain('data-testid="list-add"');
    expect(html).not.toContain(">Edit<");
    expect(html.match(/Products come from SAP\./g)).toHaveLength(1);
  });
  it("serializes page options and search to the actual Bun GET route", async () => {
    const transport = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ page: [], isDone: true, continueCursor: "" }),
          { headers: { "content-type": "application/json" } },
        ),
    );
    await apiFetch("/api/v1/people/list", {
      query: orgQueryParams({
        q: "Ana & Bea",
        paginationOpts: { numItems: 25, cursor: null },
      }),
      fetchImpl: transport,
    });
    const [url, init] = transport.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toContain("/api/v1/people/list?");
    const query = new URL(url, "http://test.local").searchParams;
    expect(query.get("q")).toBe("Ana & Bea");
    expect(JSON.parse(query.get("paginationOpts")!)).toEqual({
      numItems: 25,
      cursor: null,
    });
    expect(init.credentials).toBe("same-origin");
  });
  it("reuses the same idempotency key after uncertain failure and rotates after confirmed success", async () => {
    const requests: RequestInit[] = [];
    const transport = vi.fn(async (_url: string, init?: RequestInit) => {
      requests.push(init ?? {});
      if (requests.length === 1) throw new Error("offline");
      return new Response("null", {
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", transport);
    let send: ((body: CommandArgs<"org/edit">) => Promise<unknown>) | undefined;
    function Binding() {
      send = useOrgMutation("org/edit");
      return null;
    }
    render(new ApiStore(), createElement(Binding));
    const body = {
      unitId: "selected-unit",
      name: "Corrected name",
      reason: "Spelling",
    };
    await expect(send!(body)).rejects.toThrow();
    await send!(body);
    await send!(body);
    const key = (i: number) =>
      (requests[i]?.headers as Record<string, string>)["idempotency-key"];
    expect(key(0)).toBe(key(1));
    expect(key(2)).not.toBe(key(1));
    expect(JSON.parse(String(requests[1]?.body))).toEqual(body);
  });
});

describe("complete safe CSV export", () => {
  it("keeps BOM, RFC-4180 quoting and formula-prefix protection", () => {
    const csv = csvText([
      ["Code", "Name"],
      ["0001", 'A, "quoted" store'],
      ["=1+1", "\t@malicious"],
      ["\u0000=SUM(A1)", "line\nwrap"],
    ]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"0001","A, ""quoted"" store"');
    expect(csv).toContain('"\'=1+1"');
    expect(csv).toContain('"\'\t@malicious"');
    expect(csv).toContain('"\'\u0000=SUM(A1)"');
    expect(csv).toContain("\r\n");
  });
  it("collects every page, including an empty filtered page with continuation", async () => {
    const read = vi
      .fn()
      .mockResolvedValueOnce({
        page: [1],
        continueCursor: "page-2",
        isDone: false,
      })
      .mockResolvedValueOnce({
        page: [],
        continueCursor: "page-3",
        isDone: false,
      })
      .mockResolvedValueOnce({ page: [3], continueCursor: "", isDone: true });
    expect(await collectExport("catalog/products/list", {}, read)).toEqual([
      1, 3,
    ]);
    expect(read.mock.calls.map((c) => c[0])).toEqual([
      null,
      "page-2",
      "page-3",
    ]);
  });
  it("refuses cursor cycles and partial network failures instead of generating a partial file", async () => {
    const cycle = vi.fn(async () => ({
      page: [1],
      continueCursor: "same",
      isDone: false,
    }));
    await expect(
      collectExport("catalog/products/list", {}, cycle),
    ).rejects.toThrow("did not finish");
    const failure = vi
      .fn()
      .mockResolvedValueOnce({
        page: [1],
        continueCursor: "next",
        isDone: false,
      })
      .mockRejectedValueOnce(new Error("second page failed"));
    await expect(
      collectExport("catalog/products/list", {}, failure),
    ).rejects.toThrow("second page failed");
  });
});

describe("WEB-135: Edit product keeps the product's base unit", () => {
  const units = [
    { _id: "u-pc", name: "Piece", code: "PC" },
    { _id: "u-cs", name: "Case", code: "CS" },
  ];
  it("SP-0403 hides a unit from new products but keeps it selected on its stored product", () => {
    const rows = units.map((u) => ({ ...u, active: u._id !== "u-cs" }));
    expect(
      renderToStaticMarkup(
        createElement(BaseUnitSelect, { units: rows, value: undefined }),
      ),
    ).not.toContain('value="u-cs"');
    const kept = renderToStaticMarkup(
      createElement(BaseUnitSelect, { units: rows, value: "u-cs" }),
    );
    expect(kept).toContain('value="u-cs" selected=""');
    expect(kept).toContain("Case · CS (saved choice)");
  });
  it("waits for the units, then preselects the product's base unit", () => {
    const loading = renderToStaticMarkup(
      createElement(BaseUnitSelect, { units: undefined, value: "u-cs" }),
    );
    expect(loading).not.toContain("<select");
    expect(loading).toContain("Loading units");
    const ready = renderToStaticMarkup(
      createElement(BaseUnitSelect, { units, value: "u-cs" }),
    );
    expect(ready).toMatch(/<option value="u-cs" selected="">Case · CS/);
  });
});

describe("WEB-135: SAP off still leaves SAP-loaded materials read-only", () => {
  it("shows From SAP instead of Edit on a SAP-keyed product, and Edit on an office product", () => {
    const store = storeWith("catalog/products/list", {
      page: [
        {
          ...sapRow,
          _id: "p-sap",
          name: "Sample Embutido 250g",
          sapKey: "SMP-EMB-250",
        },
        {
          ...sapRow,
          _id: "p-office",
          code: "R2-TEST-001",
          name: "R2 Test Product",
          sapKey: null,
        },
      ],
      isDone: true,
      continueCursor: "",
    });
    const html = render(store, createElement(MasterDataWorkspace));
    expect(html).not.toContain('aria-label="Edit Sample Embutido 250g"');
    expect(html).toContain("From SAP");
    expect(html).toContain('aria-label="Edit R2 Test Product"');
  });
});
