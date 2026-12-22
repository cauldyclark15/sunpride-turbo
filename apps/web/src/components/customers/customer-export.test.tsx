import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { readSheet } from "read-excel-file/node";
import { CustomerExport } from "./customer-export";
import { ListPage } from "../list-page/list-page";
import { reportCsv } from "../../lib/report-csv";
import { CustomerListView } from "./customer-list";
import {
  collectCustomers,
  customerExportGrid,
  customerExportXlsx,
  customerListQuery,
  CUSTOMER_EXPORT_LIMIT,
  type CustomerExportPage,
} from "./export";
import { indexReference, type CustomerRow } from "./model";

const state = vi.hoisted(() => ({
  values: [] as unknown[],
  refs: [] as { current: unknown }[],
  cursor: 0,
  refCursor: 0,
  nodes: [] as { type: unknown; props: Record<string, unknown> }[],
  api: vi.fn(),
  blobs: [] as Blob[],
  links: [] as {
    href: string;
    download: string;
    click: ReturnType<typeof vi.fn>;
  }[],
}));
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      const i = state.cursor++;
      if (!(i in state.values)) state.values[i] = initial;
      return [
        state.values[i],
        (value: unknown) => {
          state.values[i] = value;
        },
      ];
    },
    useRef: (initial: unknown) => {
      const i = state.refCursor++;
      return (state.refs[i] ??= { current: initial });
    },
  };
});
vi.mock("react/jsx-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-runtime")>();
  const wrap =
    (fn: typeof actual.jsx) =>
    (type: React.ElementType, props: Record<string, unknown>, key: string) => {
      state.nodes.push({ type, props });
      return fn(type, props, key);
    };
  return { ...actual, jsx: wrap(actual.jsx), jsxs: wrap(actual.jsxs) };
});
vi.mock("react/jsx-dev-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-dev-runtime")>();
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      state.nodes.push({
        type: args[0],
        props: args[1] as Record<string, unknown>,
      });
      return actual.jsxDEV(...args);
    },
  };
});
vi.mock("../../lib/api", () => ({
  apiFetch: (...args: unknown[]) => state.api(...args),
  useApi: vi.fn(),
}));
vi.mock("../list-page/list-page", () => ({
  PAGE_SIZE: 50,
  ListPage: () => null,
}));

const customer = (
  i: number,
  extra: Partial<CustomerRow> = {},
): CustomerRow => ({
  id: `customer-${i}`,
  code: `00${i}`,
  customerName: `Sample customer ${i}`,
  registeredName: `Sample store ${i}`,
  customerAddress: "12, Cebu\r\nPhilippines",
  status: "active",
  enrolmentStatus: "approved",
  completeness: "complete",
  salesOrgCode: "1000",
  salesOfficeCode: "0100",
  distributionChannelCode: "30",
  distributionChannelName: "General Trade",
  customerGroup1Code: null,
  customerGroup1Name: null,
  customerGroup2Code: null,
  customerGroup2Name: null,
  customerGroupCode: null,
  customerGroupName: null,
  municipalityName: "Cebu",
  barangayName: "Apas",
  territoryName: "Sample area",
  ...extra,
});
const query = customerListQuery("Sample", "active", {
  salesOrgCode: "1000",
  salesOfficeCode: "0100",
  distributionChannelCode: "30",
  customerGroup1Code: "G1",
  customerGroup2Code: "G2",
  customerGroupCode: "74",
  completeness: "complete",
  addedBy: "00000000-0000-4000-8000-000000000001",
  addedOn: "2026-12-07",
});
const columns = [
  { label: "Customer Code", text: (r: CustomerRow) => r.code },
  { label: "Customer Name", text: (r: CustomerRow) => r.customerName },
];
function render(
  element: React.ReactElement = createElement(CustomerExport, {
    query,
    columns,
  }),
) {
  state.cursor = 0;
  state.refCursor = 0;
  state.nodes = [];
  return renderToStaticMarkup(element);
}
function click(label: string) {
  const button = state.nodes.find(
    (n) =>
      n.type === "button" &&
      Array.isArray(n.props.children) &&
      n.props.children.join("") === label,
  );
  expect(button, label).toBeDefined();
  return (button!.props.onClick as () => Promise<void>)();
}
beforeEach(() => {
  state.values = [];
  state.refs = [];
  state.blobs = [];
  state.links = [];
  state.api.mockReset();
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    state.blobs.push(blob as Blob);
    return "blob:customer-export";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  vi.stubGlobal("document", {
    createElement: () => {
      const link = { href: "", download: "", click: vi.fn() };
      state.links.push(link);
      return link;
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("SP-0289 complete customer exports", () => {
  it("uses every search/filter and the approval queue, not the visible page offset", async () => {
    state.api
      .mockResolvedValueOnce({ rows: [customer(1)], nextCursor: "001" })
      .mockResolvedValueOnce({ rows: [customer(2)], nextCursor: null });
    const approval = { ...query, awaitingApproval: "true" };
    expect(await collectCustomers(approval)).toHaveLength(2);
    expect(
      state.api.mock.calls.map(([path, opts]) => [path, opts.query]),
    ).toEqual([
      ["/api/v1/customers", { ...approval, limit: 200, cursor: null }],
      ["/api/v1/customers", { ...approval, limit: 200, cursor: "001" }],
    ]);
    expect(customerListQuery("", null, {}, true)).toEqual({
      q: undefined,
      status: undefined,
      awaitingApproval: "true",
    });
  });

  it("downloads all 201 matches, waiting for the final page and blocking duplicate clicks", async () => {
    let finish!: (p: CustomerExportPage) => void;
    state.api
      .mockResolvedValueOnce({
        rows: Array.from({ length: 200 }, (_, i) => customer(i)),
        nextCursor: "00199",
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    render();
    const pending = click("Export CSV");
    await vi.waitFor(() => expect(state.api).toHaveBeenCalledTimes(2));
    expect(state.blobs).toHaveLength(0);
    expect(render()).toContain("Preparing customer list");
    expect(
      state.nodes
        .filter((n) => n.type === "button")
        .every((n) => n.props.disabled),
    ).toBe(true);
    await click("Export Excel");
    expect(state.api).toHaveBeenCalledTimes(2);
    finish({ rows: [customer(200)], nextCursor: null });
    await pending;
    expect(state.links[0]?.download).toBe("customers.csv");
    expect(state.links[0]?.click).toHaveBeenCalledOnce();
    expect(state.blobs[0]?.type).toBe("text/csv;charset=utf-8");
    const text = await state.blobs[0]!.text();
    expect(text.split("\r\n")).toHaveLength(203); // heading + 201 rows + trailing newline
    expect(text).toContain('"00200","Sample customer 200"');
    expect(render()).toContain("Downloaded 201 customers.");
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:customer-export");
  });

  it("does not download a partial list after a later page is denied; a fresh export can retry", async () => {
    state.api
      .mockResolvedValueOnce({ rows: [customer(1)], nextCursor: "001" })
      .mockRejectedValueOnce(new Error("You no longer have access."));
    render();
    await click("Export CSV");
    expect(state.blobs).toHaveLength(0);
    expect(render()).toContain(
      "You no longer have access. No file was downloaded.",
    );
    state.api.mockResolvedValueOnce({ rows: [], nextCursor: null });
    await click("Export CSV");
    expect(await state.blobs[0]!.text()).toBe(
      '"Customer Code","Customer Name"\r\n',
    );
    expect(
      new Uint8Array(await state.blobs[0]!.arrayBuffer()).slice(0, 3),
    ).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
    expect(render()).toContain("Downloaded 0 customers.");
  });

  it("refuses duplicate rows, looping cursors and unfinished empty pages", async () => {
    const cases: CustomerExportPage[][] = [
      [
        { rows: [customer(1)], nextCursor: "a" },
        { rows: [customer(1)], nextCursor: null },
      ],
      [
        { rows: [customer(1)], nextCursor: "a" },
        { rows: [customer(2)], nextCursor: "a" },
      ],
      [{ rows: [], nextCursor: "a" }],
    ];
    for (const pages of cases) {
      const read = vi.fn(async () => pages.shift()!);
      await expect(collectCustomers(query, undefined, read)).rejects.toThrow(
        /try/i,
      );
    }
  });

  it("refuses overflow rather than silently truncating at the supported bound", async () => {
    let page = 0;
    await expect(
      collectCustomers(query, undefined, async () => ({
        rows: Array.from({ length: 200 }, (_, i) => customer(page * 200 + i)),
        nextCursor: String(++page),
      })),
    ).rejects.toThrow("50,000");
    expect(page * 200).toBe(CUSTOMER_EXPORT_LIMIT);
  });

  it("honors cancellation even when the last read has already completed", async () => {
    const controller = new AbortController();
    await expect(
      collectCustomers(query, controller.signal, async () => {
        controller.abort();
        return { rows: [customer(1)], nextCursor: null };
      }),
    ).rejects.toThrow();
  });

  it("round-trips real Excel bytes with text codes, Unicode and literal formula-looking values", async () => {
    const formula = '=HYPERLINK("https://invalid.test")';
    state.api.mockResolvedValueOnce({
      rows: [customer(1, { customerName: formula })],
      nextCursor: null,
    });
    render();
    await click("Export Excel");
    const bytes = Buffer.from(await state.blobs[0]!.arrayBuffer());
    expect(state.links[0]?.download).toBe("customers.xlsx");
    expect(state.blobs[0]?.type).toContain("spreadsheetml.sheet");
    expect(await readSheet(bytes, "Customers")).toEqual([
      ["Customer Code", "Customer Name"],
      ["001", formula],
    ]);
    const unicode = Buffer.from(
      await customerExportXlsx([["Name"], ['Peña, "Cebu" ₱\nStore']]),
    );
    expect(await readSheet(unicode, "Customers")).toEqual([
      ["Name"],
      ['Peña, "Cebu" ₱\nStore'],
    ]);
  });

  it("offers CSV rather than truncating a value beyond Excel's cell limit", async () => {
    await expect(customerExportXlsx([["a".repeat(32768)]])).rejects.toThrow(
      "Export CSV",
    );
  });

  it("exports visible customer columns plus address/area/completeness and safe custom-field labels", async () => {
    const fields = [
      { key: "photo", label: "Shop photo", kind: "photo" as const },
      { key: "consent", label: "Consent", kind: "boolean" as const },
    ];
    const element = createElement(CustomerListView, {
      index: indexReference([]),
      rows: [customer(1)],
      total: 400,
      page: 3,
      q: "Sample",
      status: "active",
      filters: {},
      canAdd: true,
      canExport: true,
      awaitingApproval: true,
      enrollmentFields: fields as Parameters<
        typeof CustomerListView
      >[0]["enrollmentFields"],
      onSearch: vi.fn(),
      onPage: vi.fn(),
      onAdd: vi.fn(),
      onStatus: vi.fn(),
      onFilter: vi.fn(),
      customerHref: (r) => `/customers/${r.id}`,
    });
    render(element);
    const exportNode = state.nodes.find((n) => n.type === ListPage)!;
    const config = exportNode.props.download as {
      filtered: boolean;
      load: (scope: string, signal: AbortSignal) => Promise<CustomerRow[]>;
    };
    expect(config.filtered).toBe(true);
    expect(exportNode.props.paginate).toBe(true);
    const row = customer(1, {
      customerName: "\t=SUM(1,2)",
      customFields: {
        photo: "data:image/jpeg;base64,private",
        consent: "true",
      },
    });
    const grid = customerExportGrid(
      exportNode.props.columns as typeof columns,
      [row],
    );
    const asRecord = Object.fromEntries(
      grid[0]!.map((label, i) => [label, grid[1]![i]]),
    );
    expect(asRecord["Customer Address"]).toBe(row.customerAddress);
    expect(asRecord.Territory).toBe("Sample area");
    expect(asRecord.Completeness).toBe("Complete");
    expect(asRecord["Shop photo"]).toBe("Photo attached");
    expect(asRecord.Consent).toBe("Yes");
    state.api.mockResolvedValueOnce({ rows: [row], nextCursor: null });
    const loaded = await config.load("filtered", new AbortController().signal);
    expect(state.api.mock.calls[0]?.[1].query).toMatchObject(
      customerListQuery("Sample", "active", {}, true),
    );
    const text = reportCsv(
      (exportNode.props.columns as typeof columns).filter((c) => c.text) as {
        label: string;
        text: (r: CustomerRow) => string;
      }[],
      loaded,
    );
    expect(text).toContain("'\t=SUM(1,2)");
    expect(text).toContain('"12, Cebu\r\nPhilippines"');
    expect(text).not.toContain("data:image");
    state.values = [];
    state.refs = [];
    render(
      createElement(CustomerListView, { ...element.props, canExport: false }),
    );
    expect(
      state.nodes.find((n) => n.type === ListPage)?.props.download,
    ).toBeUndefined();
  });
});
