import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  MyTeamView,
  TeamSalesView,
  Sparkline,
  priorityDownload,
  salesColumns,
} from "./report-depth";
import { cellText } from "../list-page/data-table";
import { rowFacts } from "../list-page/row-facts";
import { reportCsv } from "../../lib/report-csv";
import type { TeamCockpit, TeamDsr } from "./depth-model";
vi.mock("./report-api", () => ({
  useReportSearch: () => "",
  replaceReportSearch: () => {},
  useReport: () => undefined,
}));
const team: TeamCockpit = {
  serviceDate: "2026-10-19",
  week: { start: "2026-10-19", end: "2026-10-25" },
  definition: "Recorded server evidence; unsynced work may be missing.",
  rows: [
    {
      profileId: "private-person-identifier",
      name: "Ana",
      position: "Distributor Specialist",
      channel: "GT",
      today: { planned: 5, visited: 3, productive: 2, standard: 5 },
      week: { planned: 10, visited: 7, productive: 6, priorVisited: 8 },
      trend: [1, 2, 4],
      workWith: { done: 1, required: 4 },
      talkActions: 2,
      overdue: 1,
      perDiemWaiting: 1,
      darMissing: true,
      actions: {
        day: "/analytics?view=agent-day",
        workWith: "/supervision?tab=workwith",
        talk: "/supervision?tab=talk",
        perDiem: "/supervision?tab=perdiem",
        report: "/activity-reports",
      },
    },
  ],
};
const sales: TeamDsr = {
  serviceDate: "2026-10-19",
  definition: "Sales are net order lines in centavos",
  totals: { todaySales: 12345, mtdSales: 50000, target: 100000, prior: 40000 },
  rows: [
    {
      profileId: "ana",
      name: "Ana",
      todaySales: 12345,
      mtdSales: 50000,
      target: 100000,
      dailyTarget: null,
      balanceToSell: 50000,
      calls: 3,
      productive: 2,
      orders: 1,
      trend: [{ date: "2026-10-19", sales: 12345, cumulative: 50000 }],
      prior: 40000,
    },
  ],
};
describe("owner depth", () => {
  it("read-only people see the missing report without an invitation to prepare it", () => {
    const html = renderToStaticMarkup(<MyTeamView report={team} />);
    expect(html).not.toContain("Prepare missing DAR");
    expect(html).toContain("View missing DAR");
  });
  it("shows day and prior-week comparisons, coaching cadence, overdue actions and a next action for each exception", () => {
    const html = renderToStaticMarkup(<MyTeamView report={team} canPrepare />);
    for (const label of [
      "My team today and this week",
      "Planned today",
      "Visited prior week",
      "5 calls required",
      "Prepare missing DAR",
      "Download",
      "Print / Save PDF",
    ])
      expect(html).toContain(label);
    const ana = rowFacts(html, "private-person-identifier");
    expect(ana).toContain("|Work-With done: 1|");
    expect(ana).toContain("|Work-With required: 4|");
    expect(ana).toContain("|Open actions: 2|");
    expect(ana).toContain("|Overdue actions: 1|");
    expect(html).not.toContain("Export CSV");
    expect(html).toContain("text-danger");
    expect(html).toContain('href="/supervision?tab=talk"');
    expect(html.replace(/ data-row-key="[^"]*"/g, "")).not.toContain(
      "private-person-identifier",
    );
  });
  it("keeps a measured zero distinct from standards that need setup", () => {
    const row = team.rows[0]!;
    const html = renderToStaticMarkup(
      <MyTeamView
        report={{
          ...team,
          rows: [
            {
              ...row,
              today: { planned: 0, visited: 0, productive: 0, standard: null },
              workWith: { done: 0, required: null },
            },
          ],
        }}
      />,
    );
    const text = rowFacts(html, "private-person-identifier");
    for (const cell of [
      "Planned today: 0|",
      "Visited today: 0|",
      "Productive today: 0|",
      "Work-With done: 0|",
      "Work-With required: Needs setup|",
    ])
      expect(text).toContain(cell);
    expect(html).toContain("Call standard needs setup");
  });
  it("team downloads keep the report day, every amount and safe cells", () => {
    const row = { ...sales.rows[0]!, id: "ana", name: "=SUM(1,2)" };
    const csv = reportCsv(
      salesColumns(sales).map((c) => ({
        label: c.label,
        text: c.text ?? ((r: typeof row) => cellText(c.render(r))),
      })),
      [row],
    );
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("\r\n");
    for (const cell of [
      '"\'=SUM(1,2)"',
      '"₱123.45"',
      '"₱500.00"',
      '"₱1,000.00"',
      '"₱400.00"',
      '"Date"',
      '"Oct 19, 2026"',
      '"Visits"',
      '"Productive visits"',
      '"Orders"',
      // 50,000 of 100,000 centavos, and 500 against 400 the month before.
      '"50%"',
      '"Up 25%"',
    ])
      expect(csv).toContain(cell);
    const rows = team.rows.map((r) => ({ ...r, id: r.profileId }));
    const columns = priorityDownload(team, true);
    const file = Object.fromEntries(
      columns.map((c) => [c.label, c.text(rows[0]!)]),
    );
    expect(file).toMatchObject({
      "Visited prior week": "8",
      "Work-With done": "1",
      "Work-With required": "4",
      "Open actions": "2",
      "Overdue actions": "1",
      "Report date": "2026-10-19",
    });
    const priorities = reportCsv(columns, rows);
    expect(priorities).not.toContain("private-person-identifier");
  });
  it("whole-team mode shows totals, prior period, sortable rows, trends and individual drill-down", () => {
    const html = renderToStaticMarkup(
      <TeamSalesView report={sales} onPerson={() => {}} />,
    );
    expect(html).toContain("Whole team · daily sales");
    expect(html).toContain("₱123.45");
    expect(html).toContain("₱500.00");
    expect(html).toContain("₱1,000.00");
    expect(html).toContain("Prior MTD");
    // Every column header sorts, so no separate sort picker is needed.
    expect(html).toContain("Month to date ↕");
    expect(html).toContain("Not set");
    expect(html).toContain("cumulative sales this month");
    expect(html).toContain("Review calls");
  });
  it("sparkline keeps negative net-sales data visible instead of clipping it", () => {
    const html = renderToStaticMarkup(
      <Sparkline values={[-200, 0, 400, -100]} label="Net sales" />,
    );
    const points = /points="([^"]*)"/.exec(html)![1]!.split(" ");
    expect(points).toHaveLength(4);
    expect(
      points.every((p) => {
        const y = Number(p.split(",")[1]);
        return y >= 0 && y <= 32;
      }),
    ).toBe(true);
  });
});
