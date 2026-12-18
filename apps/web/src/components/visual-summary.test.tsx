import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CountSummary, ReportDetails, SummaryStrip } from "./visual-summary";
import { TrendChart } from "./cockpit/kit/trend-chart";

describe("SP-0370 visual summaries", () => {
  it("keeps zero and unknown facts distinct and details folded", () => {
    const out = renderToStaticMarkup(
      <>
        <SummaryStrip
          label="Facts"
          tiles={[
            { label: "Recorded", value: "0" },
            { label: "Unknown", value: "—" },
            { label: "Prior", value: "5" },
          ]}
        />
        <ReportDetails>
          <p>Original evidence</p>
        </ReportDetails>
        <CountSummary label="No entries" data={[]} />
      </>,
    );
    expect(out).toContain('aria-label="Facts"');
    expect(out).toContain(">0</dd>");
    expect(out).toContain(">—</dd>");
    expect(out).toContain("Nothing recorded yet");
    expect(out).toContain("Original evidence");
    expect(out).not.toMatch(/<details[^>]* open/);
  });
  it("draws signed sales inside the plot and uses theme tokens for every trend series", () => {
    for (const kind of ["line", "bar"] as const) {
      const out = renderToStaticMarkup(
        <TrendChart
          label="Net sales"
          height={150}
          dates={["2026-12-01", "2026-12-02", "2026-12-03"]}
          series={[
            { key: "sales", label: "Sales", kind, values: [-20000, 0, 40000] },
          ]}
        />,
      );
      expect(out).toContain("−₱200");
      expect(out).toContain("var(--foreground)");
      expect(out).not.toContain("NaN");
      if (kind === "line") {
        const path = out.match(/d="(M[^"]+)"/)![1]!;
        const ys = [...path.matchAll(/(?:M|L)[\d.]+,([\d.-]+)/g)].map((m) =>
          Number(m[1]),
        );
        expect(ys).toHaveLength(3);
        expect(ys.every((y) => y >= 10 && y <= 126)).toBe(true);
      } else {
        expect(out).toContain("var(--chart-3)");
        expect(out).not.toMatch(/height="-/);
      }
    }
  });
});
