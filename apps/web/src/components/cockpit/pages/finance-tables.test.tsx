import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RecordColumn } from "../../list-page/records-table";
import { sortTableRows } from "../../list-page/table-model";
import { reportCsv } from "../../../lib/report-csv";
import { analyticsFixture, fixtureNow } from "../fixtures";
import type { VanRow } from "../types";
import { VansRecords } from "./finance-tables";

const data = analyticsFixture(
  "vans",
  { date: "2026-12-23" },
  fixtureNow(Date.parse("2026-12-23T12:00:00+08:00")),
);
const props = {
  data,
  csv: "/api/v1/analytics/vans",
  link: (href: string) => href,
};
const columns = VansRecords(props).props.columns as RecordColumn<VanRow>[];
const row = {
  ...data.rows[0]!,
  loadedCases: 79.01402777777777,
  soldCases: 13.437499999999998,
  returnedCases: 1234.56789,
};

const column = (key: string) => columns.find((c) => c.key === key)!;

describe("shared van table quantities", () => {
  it("formats loaded, sold and depot-return cases without raw division tails", () => {
    const out = renderToStaticMarkup(
      <VansRecords {...props} data={{ ...data, rows: [row] }} />,
    );
    for (const text of ["79.0", "13.4", "1,234.6 cs"])
      expect(out).toContain(text);
    for (const raw of [row.loadedCases, row.soldCases, row.returnedCases])
      expect(out).not.toContain(String(raw));
  });

  it.each([
    ["loadedCases", "79.0", row.loadedCases],
    ["soldCases", "13.4", row.soldCases],
    ["returnedCases", "1,234.6 cs", row.returnedCases],
  ] as const)(
    "keeps %s display and download text equal, with raw numeric sorting",
    (key, text, raw) => {
      const c = column(key);
      expect(c.render(row)).toBe(text);
      expect(c.text!(row)).toBe(text);
      expect(c.sortValue!(row)).toBe(raw);
      const csv = reportCsv([{ label: c.label, text: c.text! }], [row]);
      expect(csv).toContain(`"${text}"`);
      expect(csv).not.toContain(String(raw));
    },
  );

  it("keeps whole counts, grouped thousands, zero and On route distinct", () => {
    const whole = {
      ...row,
      loadedCases: 1200,
      soldCases: 0,
      voids: 2,
      returnedCases: null,
    };
    expect(column("loadedCases").render(whole)).toBe("1,200");
    expect(column("soldCases").render(whole)).toBe("0");
    expect(column("voids").render(whole)).toBe("2");
    expect(column("returnedCases").render(whole)).toBe("On route");
    expect(column("returnedCases").text!(whole)).toBe("On route");
  });

  it("sorts by the unchanged numbers even when displayed quantities round alike", () => {
    const larger = { ...row, tripId: "larger", loadedCases: 79.04 };
    const smaller = { ...row, tripId: "smaller", loadedCases: 79.01 };
    expect(column("loadedCases").render(larger)).toBe(
      column("loadedCases").render(smaller),
    );
    expect(
      sortTableRows([larger, smaller], columns, {
        key: "loadedCases",
        direction: "asc",
      }),
    ).toEqual([smaller, larger]);
    expect(row.loadedCases).toBe(79.01402777777777);
    expect(row.soldCases).toBe(13.437499999999998);
  });
});
