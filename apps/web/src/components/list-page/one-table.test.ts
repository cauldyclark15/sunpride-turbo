import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * SP-0426: one table, one Download. A new page must use ListPage (directly or
 * through RecordTable, ReportTable, DataTable, SetupTable, RecordsTable,
 * SharedDrillTable). The lists below are what is left; they may only shrink.
 */
const SRC = join(__dirname, "..", "..");

/** Not record lists: entry sheets, calendar/matrix grids, printouts, chart text. */
const SHEETS: Record<string, number> = {
  "components/call-sheets/call-sheets-workspace.tsx": 1,
  "components/cockpit/kit/trend-chart.tsx": 1,
  "components/cockpit/pages/targets-editor.tsx": 1,
  "components/coverage-grid.tsx": 1,
  "components/coverage-print.tsx": 1,
  "components/modern-trade/intake.tsx": 1,
  "components/target-cascade-panel.tsx": 1,
};

/** Still to move to the shared table. Remove a line when its page is moved. */
const NOT_MOVED_TABLES: Record<string, number> = {
  "components/coverage-map-view.tsx": 1,
  "components/daily-sales/daily-sales-workspace.tsx": 3,
  "components/integration/integration-workspace.tsx": 1,
  "components/issues/issues-list.tsx": 1,
  "components/pjp-planner.tsx": 2,
  "components/storepos/discount-rules.tsx": 1,
  "components/supervision/report-depth.tsx": 2,
  "components/target-cascade-panel.tsx": 1,
  "components/territory-scenarios.tsx": 1,
  "components/van/weekly-audit.tsx": 2,
};

/** Page-owned download buttons still to be replaced by the shared Download. */
const NOT_MOVED_DOWNLOADS = [
  "components/call-sheets/call-sheets-workspace.tsx",
  "components/coverage-export.tsx",
  "components/daily-sales/daily-sales-workspace.tsx",
  "components/issues/issues-page.tsx",
  "components/issues/projects-page.tsx",
  "components/modern-trade/kit.tsx",
  "components/plan-actual/workspace.tsx",
  "components/supervision/report-depth.tsx",
];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name)
      ? [path]
      : [];
  });
}

const files = sources(SRC).map((path) => ({
  name: relative(SRC, path),
  text: readFileSync(path, "utf8"),
}));

describe("one table and one Download across the website", () => {
  it("has no new hand-made table", () => {
    const found: Record<string, number> = {};
    for (const file of files) {
      // "<Table>" inside a spreadsheet XML string is not an HTML table.
      const count = file.text.match(/<table\b/g)?.length ?? 0;
      if (count) found[file.name] = count;
    }
    const allowed: Record<string, number> = { ...SHEETS };
    for (const [name, count] of Object.entries(NOT_MOVED_TABLES))
      allowed[name] = (allowed[name] ?? 0) + count;
    expect(found).toEqual(allowed);
  });

  it("has not brought back the old table components", () => {
    // Pages may still call SharedDrillTable by the short name; the old one is gone.
    const old = files
      .filter((file) =>
        /import\s*\{[^}]*\bDataTable\b[^}]*\}\s*from\s*"@sunpride\/ui"|import\s*\{[^}]*(?<!SharedDrillTable as )\bDrillTable\b[^}]*\}|export function DrillTable\b/.test(
          file.text,
        ),
      )
      .map((file) => file.name);
    expect(old).toEqual([]);
  });

  it("has no new page-owned CSV button", () => {
    const own = files
      .filter((file) => !file.name.startsWith("components/list-page/"))
      .filter((file) =>
        />\s*Export CSV\s*<|"Export CSV"|: "Export CSV"/.test(file.text),
      )
      .map((file) => file.name)
      .sort();
    expect(own.filter((name) => !NOT_MOVED_DOWNLOADS.includes(name))).toEqual(
      [],
    );
  });
});
