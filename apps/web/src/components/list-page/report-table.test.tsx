import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ReportTable,
  reportMatches,
  type ReportTableProps,
} from "./report-table";
import { sortTableRows } from "./table-model";
import {
  literalCellText,
  readReportRows,
  SharedDrillTable,
} from "../cockpit/kit/drill-table";
import { StatusChip } from "../cockpit/kit/status";
import { PageData } from "../cockpit/kit/page";
import { ApiError } from "../../lib/api/errors";

const state = vi.hoisted(() => ({ search: "", set: vi.fn(), fetch: vi.fn() }));
vi.mock("./table-location", () => ({
  useTableLocation: () => new URLSearchParams(state.search),
  setTableLocation: (...args: unknown[]) => state.set(...args),
}));
vi.mock("../../lib/api", () => ({
  apiFetch: (...args: unknown[]) => state.fetch(...args),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(() => {
  state.search = "";
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

type Row = {
  id: string;
  name: string;
  status: string;
  amount: number;
  date: string;
};
const rows: Row[] = Array.from({ length: 56 }, (_, i) => ({
  id: String(i + 1),
  name: `SAMPLE ${String(i + 1).padStart(3, "0")}`,
  status: i % 2 ? "Active" : "Inactive",
  amount: (56 - i) * 100,
  date: `2026-12-${String((i % 20) + 1).padStart(2, "0")}`,
}));
const props: ReportTableProps<Row> = {
  id: "sample",
  label: "Sample report",
  rows,
  rowKey: (r) => r.id,
  columns: [
    { key: "name", label: "Name", render: (r) => r.name, text: (r) => r.name },
    {
      key: "status",
      label: "Status",
      render: (r) => r.status,
      text: (r) => r.status,
    },
    {
      key: "amount",
      label: "Actual",
      render: (r) => `₱${r.amount}`,
      text: (r) => `₱${r.amount}`,
      sortValue: (r) => r.amount,
    },
    {
      key: "date",
      label: "Date",
      render: (r) => r.date,
      text: (r) => r.date,
      sortValue: (r) => r.date,
    },
  ],
  filters: [{ key: "status", label: "Status", text: (r) => r.status }],
  loadRows: async () => rows,
};
const list = (p = props) => ReportTable(p).props.children[0];

describe("complete report tables (SP-0425)", () => {
  it("pages the complete result and exposes every figure on phone cards", () => {
    const html = renderToStaticMarkup(<ReportTable {...props} />);
    expect(html.includes("Showing 1–50 of 56 records")).toBe(true);
    expect(html.includes("SAMPLE 050")).toBe(true);
    expect(html.includes("SAMPLE 051")).toBe(false);
    expect(html.includes("Show all figures")).toBe(false);
    expect(html.includes("sm:sticky sm:left-0")).toBe(true);
    for (const c of props.columns)
      expect(html.includes(c.label), c.label).toBe(true);
  });
  it("searches all report details, including rows beyond page one", () => {
    expect(
      reportMatches(rows, props.columns, "sample 056").map((r) => r.id),
    ).toEqual(["56"]);
    expect(reportMatches(rows, props.columns, "active")).toHaveLength(56);
    expect(
      sortTableRows(rows, props.columns, { key: "amount", direction: "asc" })[0]
        ?.id,
    ).toBe("56");
    expect(
      sortTableRows(rows, props.columns, { key: "date", direction: "desc" })[0]
        ?.date,
    ).toBe("2026-12-20");
  });
  it("owns independent URL keys and clears search plus every filter atomically", () => {
    state.search =
      "?sample.q=SAMPLE&sample.status=Active&sample.page=2&other.q=keep";
    const p = list().props;
    expect(p.page).toBe(1);
    expect(p.tableFilters[0].value).toBe("Active");
    p.onSearch("056");
    expect(state.set).toHaveBeenLastCalledWith({
      "sample.q": "056",
      "sample.page": null,
    });
    p.onClearAll();
    expect(state.set).toHaveBeenLastCalledWith({
      "sample.q": null,
      "sample.status": null,
      "sample.page": null,
    });
    expect(p.stateKey).toBe("sample");
  });
  it("freshly reads all authorized rows before applying the same filtered projection", async () => {
    state.search = "?sample.status=Active&sample.q=SAMPLE";
    const fresh = vi.fn(async () => rows);
    const config = list({ ...props, loadRows: fresh }).props.download;
    const signal = new AbortController().signal;
    expect(await config.load("all", signal)).toHaveLength(rows.length);
    expect(await config.load("filtered", signal)).toEqual(
      rows.filter((r) => r.status === "Active"),
    );
    expect(fresh).toHaveBeenCalledTimes(2);
    expect(fresh).toHaveBeenLastCalledWith(signal);
  });
  it("does not download stale selected rows after a refusal or an incomplete read", async () => {
    const denied = list({
      ...props,
      loadRows: async () => {
        throw new Error("Refused");
      },
    }).props.download;
    await expect(
      denied.load("all", new AbortController().signal),
    ).rejects.toThrow("Refused");
    const duplicates = list({
      ...props,
      loadRows: async () => [rows[0]!, rows[0]!],
    }).props.download;
    await expect(
      duplicates.load("all", new AbortController().signal),
    ).rejects.toThrow("list changed");
    const missing = list({
      ...props,
      loadRows: async () => [{ ...rows[0]!, id: "" }],
    }).props.download;
    await expect(
      missing.load("all", new AbortController().signal),
    ).rejects.toThrow("list changed");
  });
  it("keeps actual row links and provides a readable record for aggregate rows", () => {
    const html = renderToStaticMarkup(
      <ReportTable {...props} rowHref={(r) => `/record/${r.id}`} />,
    );
    expect(html.includes('href="/record/1"')).toBe(true);
    state.search = "?sample.record=56&sample.page=2";
    const detail = ReportTable(props).props.children[1];
    expect(detail.props.open).toBe(true);
    detail.props.onClose();
    expect(state.set).toHaveBeenLastCalledWith({
      "sample.record": null,
      "sample.page": "2",
    });
  });
  it("adapts literal cells and status chips without running arbitrary components", () => {
    expect(
      literalCellText(
        <span>
          <span>₱0.00</span>
          <span aria-hidden> decoration</span>
        </span>,
      ),
    ).toBe("₱0.00");
    expect(literalCellText(<StatusChip status="overdue" />)).toBe("Overdue");
    const html = renderToStaticMarkup(
      <SharedDrillTable<Row>
        label="Sample report"
        columns={props.columns.map((c) => ({
          ...c,
          sort: (r: Row) => c.sortValue?.(r) ?? null,
        }))}
        rows={rows}
        rowKey={(r) => r.id}
        loadRows={async () => rows}
      />,
    );
    expect(html.includes("Showing 1–50 of 56 records")).toBe(true);
    expect(html.includes(">Download</button>")).toBe(true);
  });
  it("hides previously cached dashboard rows after permission is withdrawn", () => {
    for (const status of [401, 403]) {
      const html = renderToStaticMarkup(
        <PageData
          result={{
            data: rows,
            error: new ApiError({
              code: "out_of_scope",
              message: "Access changed",
              status,
            }),
            refetch: async () => {},
          }}
          label="sample report"
        >
          {() => <p>Private cached row</p>}
        </PageData>,
      );
      expect(html.includes("Private cached row")).toBe(false);
      expect(html.includes("Retry")).toBe(true);
    }
  });
  it("retains scope and period on fresh report reads, strips file format, and refuses truncated reports", async () => {
    vi.stubGlobal("window", { location: { origin: "http://127.0.0.1:5051" } });
    state.fetch.mockResolvedValue({ rows });
    const signal = new AbortController().signal;
    expect(
      await readReportRows(
        "/api/v1/analytics/sales?from=2026-12-01&unitId=cebu&format=xlsx",
        signal,
      ),
    ).toEqual(rows);
    expect(state.fetch).toHaveBeenLastCalledWith(
      "/api/v1/analytics/sales?from=2026-12-01&unitId=cebu",
      { signal },
    );
    state.fetch.mockResolvedValue({ rows, truncated: true });
    await expect(
      readReportRows("/api/v1/analytics/sales", signal),
    ).rejects.toThrow("complete list");
  });
});
