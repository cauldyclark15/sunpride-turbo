import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("./coverage-data", () => ({
  useCoverageClient: () => ({ query: vi.fn() }),
  useCoverageQuery: () => ({
    territories: [
      {
        id: "raw-territory-id",
        code: "DEMO-T1",
        name: "Demo North Metro Territory",
      },
    ],
    routes: [{ id: "raw-route-id", code: "DEMO-R1", name: "Demo City Route" }],
  }),
}));
import { CoverageExport, SCHEDULE_COLUMNS } from "./coverage-export";
import { reportCsv } from "../lib/report-csv";

it("renders plan-scoped export pickers rather than raw ID fields", () => {
  const html = renderToStaticMarkup(
    <CoverageExport planId={"plan" as never} />,
  );
  expect(html).toContain("DEMO-T1 · Demo North Metro Territory");
  expect(html).toContain("DEMO-R1 · Demo City Route");
  expect(html).not.toContain("raw-territory-id");
  expect(html).not.toContain("raw-route-id");
  expect(html).not.toContain("Territory ID");
  expect(html).not.toContain("Route ID");
});

it("downloads words, not codes, and guards spreadsheet formulas", () => {
  const csv = reportCsv(SCHEDULE_COLUMNS, [
    {
      slotKey: "s",
      serviceDate: "2026-09-28",
      kind: "outlet_visit",
      outletCode: "+X",
      name: '=SUM(1,2)\n"quoted"',
      routeId: "raw-route-id",
      sequence: 1,
      visitStatus: "planned",
      durationMinutes: 20,
      header: {
        planId: "raw-plan-id",
        localMonth: "2026-09",
        version: 2,
        status: "active",
        assigneeName: "Seller",
        preparedByName: "Manager",
        preparedAt: Date.UTC(2026, 8, 25, 15, 5),
        signedHashPrefix: "abcdef012345",
      },
    },
  ]);
  for (const text of [
    "'+X",
    `"'=SUM(1,2)\n""quoted"""`,
    "2026-09-25 23:05",
    "Store visit",
    "Planned",
    "abcdef012345",
  ])
    expect(csv).toContain(text);
  for (const raw of ["raw-plan-id", "raw-route-id", "outlet_visit"])
    expect(csv).not.toContain(raw);
});
