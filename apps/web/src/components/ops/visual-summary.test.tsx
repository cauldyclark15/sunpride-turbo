import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ageBuckets, ItemDetails, VisualSummary } from "./visual-summary";

const render = (node: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(node);
describe("Wave 2c presentation blocks", () => {
  it("keeps the supplied exact values, accessible category counts and coverage note", () => {
    const html = render(
      createElement(VisualSummary, {
        tiles: [
          { label: "Expected", value: "₱5,000.00" },
          { label: "Received", value: "Not counted" },
          { label: "Open", value: "2" },
        ],
        label: "Trips by stage",
        data: [
          { label: "Open", value: 2 },
          { label: "Closed", value: 0 },
        ],
        note: "2 not received",
      }),
    );
    expect(html.match(/<dt /g)).toHaveLength(3);
    expect(html).toContain("₱5,000.00");
    expect(html).toContain("Not counted");
    expect(html).toContain('aria-label="Trips by stage"');
    expect(html).toContain('title="Closed"');
    expect(html).toContain("2 not received");
  });
  it("keeps all evidence and decision controls outside the closed row", () => {
    const html = render(
      createElement(
        ItemDetails,
        {
          name: "Sample truck",
          meta: "Sample seller",
          amount: "₱100.00",
          age: "Pending",
          children: createElement("button", null, "Approve load"),
        },
      ),
    );
    const summary = html.slice(
      html.indexOf("<summary"),
      html.indexOf("</summary>"),
    );
    expect(summary).toContain("Sample truck");
    expect(summary).toContain("₱100.00");
    expect(summary).toContain("Pending");
    expect(summary).toContain("Open");
    expect(summary).not.toContain("Approve load");
    expect(html).toContain("Approve load");
    expect(html).not.toContain("<details open");
  });
  it("age buckets partition the same rows including exact boundaries", () => {
    const now = Date.UTC(2026, 11, 18, 4),
      day = 86400000;
    const rows = [0, 1, 2, 7, 8, 31].map((age) => ({ at: now - age * day }));
    const buckets = ageBuckets(rows, (r) => r.at, now);
    expect(buckets.map((b) => b.value)).toEqual([2, 2, 2]);
    expect(buckets.reduce((n, b) => n + b.value, 0)).toBe(rows.length);
    expect(ageBuckets([], () => now, now).map((b) => b.value)).toEqual([
      0, 0, 0,
    ]);
  });
});
