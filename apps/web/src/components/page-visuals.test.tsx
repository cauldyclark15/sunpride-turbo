import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  NumberOverview,
  PlanDoneChart,
  ShortRow,
  categoryCounts,
} from "./page-visuals";

const html = (node: React.ReactElement) => renderToStaticMarkup(node);

describe("SP-0371 visual summaries", () => {
  it("counts the exact displayed categories, including an unset channel", () => {
    const rows = ["General Trade", "Route Sales", "Route Sales", "Not set"];
    const counts = categoryCounts(rows, (r) => r);
    expect(counts).toEqual([
      { label: "General Trade", value: 1 },
      { label: "Route Sales", value: 2 },
      { label: "Not set", value: 1 },
    ]);
    expect(counts.reduce((n, r) => n + r.value, 0)).toBe(rows.length);
    const out = html(
      <NumberOverview
        label="Customers"
        tiles={[
          { label: "Active", value: "0" },
          { label: "Waiting", value: "—" },
          { label: "Prospects", value: "4" },
          { label: "Inactive", value: "0" },
        ]}
        chart={{ label: "Channels · this page (4 of 54)", data: counts }}
      />,
    );
    expect(out.match(/<dt /g)).toHaveLength(4);
    expect(out).toContain("Channels · this page (4 of 54)");
    expect(out).toContain(">0</dd>");
    expect(out).toContain(">—</dd>");
  });

  it("keeps evidence and decision buttons outside the one-line summary", () => {
    const out = html(
      <ShortRow
        name="Corner shop"
        meta="Ana · General Trade"
        amount="Unknown"
        status="Waiting"
      >
        <p>Internal document 123 · Check this warning</p>
        <button>Approve</button>
        <button>Reject</button>
      </ShortRow>,
    );
    const summary = out.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)![1]!;
    expect(out).not.toContain("<details open");
    expect(summary).toContain("Corner shop");
    expect(summary).toContain("Unknown");
    expect(summary).toContain("data-compact-queue-row");
    expect(summary).not.toMatch(/document|warning|Approve|Reject/);
    expect(out).toContain(">Approve</button>");
    expect(out).toContain(">Reject</button>");
  });

  it("compares exact done/planned pairs without ranking no-plan people as failures", () => {
    const rows = [
      { label: "No plan", planned: 0, visited: 0 },
      ...Array.from({ length: 7 }, (_, i) => ({
        label: `Person ${i}`,
        planned: 10,
        visited: i,
      })),
    ];
    const original = structuredClone(rows);
    const out = html(<PlanDoneChart rows={rows} />);
    expect(out).toContain("lowest 5 of 7");
    expect(out).toContain("done / planned");
    expect(out).toContain("1 without planned visits");
    expect(out).toContain("0 / 10");
    expect(out).toContain("4 / 10");
    expect(out).not.toContain("Person 5");
    expect(out).not.toContain("Person 6");
    expect(out).toContain("text-foreground");
    expect(rows).toEqual(original);
    expect(html(<PlanDoneChart rows={[]} />)).toContain(
      "No visits planned yet",
    );
  });
});
