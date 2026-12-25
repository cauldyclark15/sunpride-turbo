/**
 * SP-0425: the Download button's real files. Each case renders the real report,
 * takes what it hands the shared table, presses Download then CSV, and reads the
 * bytes back.
 */
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { splitCsv } from "../lib/csv";

const state = vi.hoisted(() => ({
  values: [] as unknown[],
  refs: [] as { current: unknown }[],
  cursor: 0,
  refCursor: 0,
  nodes: [] as { type: unknown; props: Record<string, unknown> }[],
  search: "",
  api: vi.fn(),
  coverage: vi.fn(),
  blobs: [] as Blob[],
  names: [] as string[],
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const i = state.cursor++;
    if (!(i in state.values))
      state.values[i] =
        typeof initial === "function" ? (initial as () => unknown)() : initial;
    return [
      state.values[i],
      (next: unknown) => {
        state.values[i] =
          typeof next === "function"
            ? (next as (old: unknown) => unknown)(state.values[i])
            : next;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const i = state.refCursor++;
    return (state.refs[i] ??= { current: initial });
  },
}));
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
vi.mock("./list-page/table-location", () => ({
  useTableLocation: () => new URLSearchParams(state.search),
  setTableLocation: vi.fn(),
}));
vi.mock("./list-page/list-page", () => ({
  PAGE_SIZE: 50,
  ListPage: () => null,
}));
vi.mock("../lib/api/provider", () => ({
  useApiStore: () => ({ revalidate: async () => {} }),
}));
vi.mock("../lib/api", () => ({
  apiFetch: (...args: unknown[]) => state.api(...args),
  useApi: vi.fn(),
  useLive: vi.fn(),
}));
vi.mock("./coverage-data", () => ({
  useCoverageClient: () => ({ query: state.coverage }),
  useCoverageQuery: () => ({ territories: [], routes: [] }),
}));

import { ListPage } from "./list-page/list-page";
import { TableDownloadButton } from "./list-page/table-download";
import { CallSheetMonthView } from "./call-sheets/call-sheets-workspace";
import { DailySalesView } from "./daily-sales/daily-sales-workspace";
import { PlanActualView } from "./plan-actual/workspace";
import { CoverageExport } from "./coverage-export";

type Props = Record<string, unknown>;

function render(element: ReactElement) {
  state.cursor = 0;
  state.refCursor = 0;
  state.nodes = [];
  return renderToStaticMarkup(element);
}
function fresh() {
  state.values = [];
  state.refs = [];
}
/** What the report's table with this id gave the shared list. */
function table(report: ReactElement, id: string) {
  fresh();
  render(report);
  const node = state.nodes.find(
    (n) =>
      n.type === ListPage &&
      String((n.props.download as { scope: string }).scope).startsWith(
        `${id}|`,
      ),
  );
  expect(node, id).toBeDefined();
  return node!.props;
}
function button(label: string) {
  const node = state.nodes.find(
    (n) => n.type === "button" && n.props.children === label,
  );
  expect(node, label).toBeDefined();
  return node!.props.onClick as () => void;
}
const settle = () => new Promise((done) => setTimeout(done, 20));
/** Press Download, optionally pick a choice, press CSV; returns name and rows. */
async function download(element: ReactElement, pick?: string) {
  fresh();
  render(element);
  button("Download")();
  await settle();
  render(element);
  if (pick) {
    const radio = state.nodes.find(
      (n) => n.type === "input" && n.props.value === pick,
    );
    expect(radio, pick).toBeDefined();
    (radio!.props.onChange as () => void)();
    render(element);
  }
  const before = state.blobs.length;
  button("CSV")();
  await vi.waitFor(() => expect(state.blobs).toHaveLength(before + 1));
  const text = await state.blobs.at(-1)!.text();
  const bytes = new Uint8Array(await state.blobs.at(-1)!.arrayBuffer());
  expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const [, header, ...rows] = splitCsv(text.trimEnd());
  return {
    name: state.names.at(-1),
    header: header!,
    rows: rows.map((row) =>
      Object.fromEntries(header!.map((h, i) => [h, row[i]!])),
    ),
  };
}
/** The shared button exactly as the list draws it. */
function listButton(props: Props, chosen: unknown[] = []) {
  const columns = props.exportColumns as
    { label: string; text: (row: unknown) => string }[] | undefined;
  return createElement(TableDownloadButton<unknown>, {
    config: props.download as never,
    columns: columns!,
    chosen,
    rowKey: props.rowKey as (row: unknown) => string,
    name: props.exportName as string,
  });
}

beforeEach(() => {
  state.search = "";
  state.blobs = [];
  state.names = [];
  state.api.mockReset();
  state.coverage.mockReset();
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    state.blobs.push(blob as Blob);
    return "blob:report";
  });
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  vi.stubGlobal("document", {
    createElement: () => {
      const link = {
        href: "",
        download: "",
        click: () => void state.names.push(link.download),
      };
      return link;
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const blank = null as number | null;
const measures = {
  order: blank,
  beginningInventory: blank,
  take: blank,
  delivered: blank,
  offtake: blank,
  endInventory: blank,
};
const product = (id: string, code: string, name: string) => ({
  productId: id,
  code,
  name,
  uom: "PC",
  barcode: "4800000000017",
  pricing: "₱189.00",
  onSheet: true,
  weeks: [1, 2, 3, 4].map((week) => ({ week, ...measures })),
});
const hotdog = product("p1", "SUNP-001", "Sunpride Hotdog 1kg");
hotdog.weeks[3] = {
  week: 4,
  order: 24,
  beginningInventory: 10,
  take: null,
  delivered: 24,
  offtake: 26,
  endInventory: 0,
};
const callSheet = {
  outlet: { code: "PG-001", name: "Puregold Example" },
  localMonth: "2026-09",
  configured: true,
  revision: 2,
  header: {
    accountName: "Puregold Example",
    address: "12 Sample St, Quezon City",
    buyerName: "A. Buyer",
    contactNumber: "0917 000 0000",
    accountInCharge: null,
    receivingInCharge: null,
    distributorName: '=HYPERLINK("x")',
    distributorSchedule: "Tue/Fri",
    foc: null,
    pricing: "SRP list",
  },
  rows: [hotdog, product("p2", "SLAP-200", "Slap Ham")],
  capturedVisits: 1,
  lastCapturedAt: null,
};

describe("Call sheet download", () => {
  const view = () =>
    createElement(CallSheetMonthView, { report: callSheet as never });
  const weekLabels = [1, 2, 3, 4].flatMap((week) =>
    [
      "Order",
      "Beginning inventory",
      "Take",
      "Delivered",
      "Off-take",
      "End inventory",
    ].map((measure) => `Week ${week} ${measure}`),
  );

  it("keeps the 24 week cells, exact values, blanks, heading and formula guard", async () => {
    const props = table(view(), "call-sheet");
    const file = await download(listButton(props));
    expect(file.name).toBe("call-sheet-PG-001-2026-09-all.csv");
    expect(file.header.filter((h) => h.startsWith("Week "))).toEqual(
      weekLabels,
    );
    expect(file.rows).toHaveLength(2);
    const row = file.rows.find((r) => r.Code === "SUNP-001")!;
    expect(row).toMatchObject({
      Product: "Sunpride Hotdog 1kg",
      Barcode: "4800000000017",
      Unit: "PC",
      Pricing: "₱189.00",
      "Account code": "PG-001",
      Month: "September 2026",
      "Store name": "Puregold Example",
      Address: "12 Sample St, Quezon City",
      "Buyer name": "A. Buyer",
      "Contact #": "0917 000 0000",
      "Receiving in-charge": "",
      "Distributor name": `'=HYPERLINK("x")`,
      "Schedule & contact #": "Tue/Fri",
      "Account pricing": "SRP list",
    });
    expect(weekLabels.slice(0, 18).map((label) => row[label])).toEqual(
      Array(18).fill(""),
    );
    expect(weekLabels.slice(18).map((label) => row[label])).toEqual([
      "24",
      "10",
      "",
      "24",
      "26",
      "0",
    ]);
  });

  it("downloads only the searched or only the ticked product", async () => {
    state.search = "call-sheet_q=Slap";
    const searched = table(view(), "call-sheet");
    expect(
      (await download(listButton(searched))).rows.map((r) => r.Code),
    ).toEqual(["SLAP-200"]);
    expect((await download(listButton(searched), "all")).rows).toHaveLength(2);
    state.search = "";
    const props = table(view(), "call-sheet");
    const ticked = (props.rows as { id: string }[]).filter(
      (r) => r.id === "p1",
    );
    const file = await download(listButton(props, ticked));
    expect(file.name).toBe("call-sheet-PG-001-2026-09-selected.csv");
    expect(file.rows.map((r) => r.Code)).toEqual(["SUNP-001"]);
  });
});

const dsr = {
  serviceDate: "2026-09-28",
  localMonth: "2026-09",
  salesman: { name: "Ana Cruz", employeeCode: null, position: "Route Sales" },
  areaCovered: ["Route 1 Poblacion"],
  invoiceNumbers: ["SI-001", "SI-003"],
  sellingDay: true,
  sellingDaysInMonth: 26,
  targets: {
    daily: 384_615,
    dailySource: "derived_from_monthly",
    monthly: 10_000_000,
    sourceRef: "Sample allocation",
  },
  totals: {
    todaySales: 160_050,
    todayPct: 41,
    mtdSales: 340_050,
    mtdPct: 3,
    balanceToSell: 9_659_950,
  },
  calls: {
    planned: 3,
    calls: 2,
    productiveCalls: 1,
    productivePct: 50,
    dailyCallsTarget: 30,
    productiveCallTargetPct: 85,
  },
  customers: [
    {
      key: "outlet:o1",
      outletCode: "O1",
      customerCode: "C1",
      name: "Outlet 1",
      inRoutePlan: true,
      callStatus: "productive",
      matchedCodes: ["purchase_order", "collection"],
      todaySales: 140_050,
      mtdSales: 290_050,
      invoiceNumbers: ["SI-001"],
      reasonCode: null,
      remarks: ["Competitor display, at entrance"],
    },
    {
      key: "outlet:o2",
      outletCode: "O2",
      customerCode: null,
      name: "=Outlet 2",
      inRoutePlan: false,
      callStatus: "not_visited",
      matchedCodes: [],
      todaySales: 20_000,
      mtdSales: 50_000,
      invoiceNumbers: [],
      reasonCode: null,
      remarks: [],
    },
  ],
  categories: [
    {
      category: "Canned",
      todaySales: 90_050,
      todayQuantity: 1,
      mtdSales: 120_050,
      mtdQuantity: 4,
    },
  ],
  programs: [
    { programRef: "PROMO-SEPT", executed: 1, notExecuted: 2, notApplicable: 3 },
  ],
};

describe("Daily sales downloads", () => {
  const view = () => createElement(DailySalesView, { report: dsr as never });

  it("keeps report totals, targets, calls and customer rows, with the formula guard", async () => {
    const file = await download(listButton(table(view(), "dsr-customers")));
    expect(file.name).toBe("daily-sales-customers-Ana-Cruz-2026-09-28-all.csv");
    expect(file.rows).toHaveLength(2);
    expect(file.rows.find((r) => r.Customer === "Outlet 1")).toMatchObject({
      "Outlet code": "O1",
      "Customer code": "C1",
      Salesman: "Ana Cruz",
      "Route plan": "In route plan",
      Call: "Productive",
      "Today's sale": "₱1,400.50",
      "MTD sale": "₱2,900.50",
      "SI number": "SI-001",
      Remarks: "PO, Collection · Competitor display, at entrance",
      Position: "Route Sales",
      "Area covered": "Route 1 Poblacion",
      "All SI numbers": "SI-001, SI-003",
      "Day sale (all customers)": "₱1,600.50",
      "Day target": "₱3,846.15",
      "Day % of target": "41%",
      "Month sale (all customers)": "₱3,400.50",
      "Month target": "₱100,000.00",
      "Month % of target": "3%",
      "Month balance to sell": "₱96,599.50",
      "Planned calls": "3",
      Calls: "2",
      "Productive calls": "1",
      "Productive %": "50%",
    });
    expect(file.rows.map((r) => r.Customer)).toContain("'=Outlet 2");
  });

  it("downloads the filtered customers only, keeping whole-day totals", async () => {
    state.search = "dsr-customers_call=Not+visited";
    const file = await download(listButton(table(view(), "dsr-customers")));
    expect(file.rows).toHaveLength(1);
    expect(file.rows[0]).toMatchObject({
      Customer: "'=Outlet 2",
      "Day sale (all customers)": "₱1,600.50",
    });
  });

  it("keeps category and program values", async () => {
    const categories = await download(
      listButton(table(view(), "dsr-categories")),
    );
    expect(categories.rows).toEqual([
      expect.objectContaining({
        Category: "Canned",
        Today: "₱900.50",
        "Today qty": "1",
        MTD: "₱1,200.50",
        "MTD qty": "4",
        Salesman: "Ana Cruz",
      }),
    ]);
    const programs = await download(listButton(table(view(), "dsr-programs")));
    expect(programs.rows).toEqual([
      expect.objectContaining({
        Program: "PROMO-SEPT",
        Done: "1",
        "Not done": "2",
        "Not applicable": "3",
        Salesman: "Ana Cruz",
      }),
    ]);
  });
});

describe("Plan vs visits download", () => {
  const totals = {
    planned: 1,
    visited: 0,
    missed: 1,
    outstanding: 0,
    unplanned: 0,
    actualVisits: 0,
    plannedActivities: 0,
    doneActivities: 0,
    followed: 0,
    followedPct: 0,
    visitPct: 0,
    plannedDays: 1,
    visitedDays: 0,
    plannedStores: 1,
    visitedStores: 0,
  };
  const day = (date: string, person: string) => ({
    key: `seller:${date}`,
    profileId: "seller",
    person,
    date,
    totals,
    stops: [
      {
        key: `stop-${date}`,
        person,
        date,
        branch: "Sample branch",
        territory: "Sample territory",
        territoryType: "location",
        group: "",
        route: "001",
        outlet: 'Sample, "store"',
        outletCode: "001",
        planned: true,
        planVersion: 1,
        completedVisits: 0,
        activities: [],
        visits: [],
        status: "Missed",
      },
    ],
  });
  const data = {
    from: "2026-11-20",
    to: "2026-11-21",
    priorFrom: "2026-11-18",
    priorTo: "2026-11-19",
    options: { people: [], branches: [], territories: [], groups: [] },
    summary: totals,
    prior: totals,
    salesmen: [],
    days: [day("2026-11-20", "=HYPERLINK(1)"), day("2026-11-21", "Ana")],
  };
  const button = (query?: Record<string, string>) => {
    fresh();
    render(createElement(PlanActualView, { data: data as never, query }));
    const node = state.nodes.find((n) => n.type === TableDownloadButton)!;
    return createElement(TableDownloadButton<never>, node.props as never);
  };

  it("writes every stop under the report's dates", async () => {
    const file = await download(button());
    expect(file.name).toBe("plan-vs-actual-2026-11-20-2026-11-21-all.csv");
    expect(file.rows).toHaveLength(2);
    expect(file.rows[0]).toMatchObject({
      Salesman: "'=HYPERLINK(1)",
      Date: "2026-11-20",
      Store: 'Sample, "store"',
      "Store code": "001",
      Status: "Missed",
    });
  });

  it("reads the filtered or whole report for the choice made", async () => {
    const query = {
      from: "2026-11-20",
      to: "2026-11-21",
      profileId: "seller",
    };
    state.api.mockImplementation(async (_path, options) =>
      (options as { query: { profileId?: string } }).query.profileId
        ? { ...data, days: [data.days[1]] }
        : data,
    );
    const only = await download(button(query));
    expect(only.name).toContain("-filtered.csv");
    expect(only.rows.map((r) => r.Salesman)).toEqual(["Ana"]);
    expect((await download(button(query), "all")).rows).toHaveLength(2);
  });
});

describe("Coverage schedule download", () => {
  it("writes the plan heading and stops in words", async () => {
    state.coverage.mockResolvedValue({
      planHeader: {
        planId: "raw-plan-id",
        localMonth: "2026-09",
        version: 2,
        status: "active",
        assigneeName: "Seller",
        preparedByName: "Manager",
        preparedAt: Date.UTC(2026, 8, 25, 15, 5),
        submittedByName: "Seller",
        submittedAt: Date.UTC(2026, 8, 26, 1, 9),
        approvedByName: "Approver",
        approvedAt: Date.UTC(2026, 8, 27, 0, 0),
        signedHashPrefix: "abcdef012345",
      },
      page: [
        {
          slotKey: "s",
          serviceDate: "2026-09-28",
          kind: "outlet_visit",
          outletCode: "+X",
          name: '=SUM(1,2)\n"quoted"',
          sequence: 1,
          visitStatus: "planned",
          durationMinutes: 20,
        },
      ],
      isDone: true,
      continueCursor: "",
    });
    fresh();
    render(createElement(CoverageExport, { planId: "plan" as never }));
    const node = state.nodes.find((n) => n.type === TableDownloadButton)!;
    const file = await download(
      createElement(TableDownloadButton<never>, node.props as never),
    );
    expect(file.rows).toEqual([
      expect.objectContaining({
        "Manila month": "2026-09",
        Salesman: "Seller",
        "Prepared at": "2026-09-25 23:05",
        "Submitted at": "2026-09-26 09:09",
        "Approved at": "2026-09-27 08:00",
        "Check code": "abcdef012345",
        Kind: "Store visit",
        "Outlet code": "'+X",
        "Outlet / activity": `'=SUM(1,2)\n"quoted"`,
        "Visit status": "Planned",
      }),
    ]);
    expect(JSON.stringify(file.rows)).not.toMatch(/raw-plan-id|outlet_visit/);
  });
});
