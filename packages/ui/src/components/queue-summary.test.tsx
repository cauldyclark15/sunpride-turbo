import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CategoryBarChart, CompactQueueRow, NumberTile } from "./queue-summary";

const html = (node: React.ReactElement) => renderToStaticMarkup(node);

describe("queue summary blocks", () => {
  it("formats money without changing bar proportions and retains credits below zero", () => {
    const out = html(
      createElement(CategoryBarChart, {
        label: "Net sales",
        data: [
          { label: "Sales", value: 30000, displayValue: "₱300.00" },
          { label: "Credits", value: -10000, displayValue: "−₱100.00" },
        ],
      }),
    );
    expect(out).toContain("₱300.00");
    expect(out).toContain("−₱100.00");
    expect(out).toContain("left:25%;width:75%");
    expect(out).toContain("left:0%;width:25%");
    expect(out).not.toContain("NaN");
  });
  it("renders a number and its coverage without invented comparisons", () => {
    const out = html(
      createElement(
        "dl",
        null,
        createElement(NumberTile, {
          label: "Money involved",
          value: "₱1,920.00",
          detail: "2 without an amount",
        }),
      ),
    );
    expect(out).toContain("<dt");
    expect(out).toContain("₱1,920.00");
    expect(out).toContain("2 without an amount");
    expect(out).not.toContain("last period");
  });

  it("keeps chart values readable without relying on colour or tooltips", () => {
    const out = html(
      createElement(CategoryBarChart, {
        label: "Waiting by type",
        data: [
          { label: "Counts", value: 2 },
          { label: "Loads", value: 4 },
        ],
      }),
    );
    expect(out).toContain('aria-label="Waiting by type"');
    expect(out).toContain("Counts");
    expect(out).toContain("Loads");
    expect(out).toContain("width:50%");
    expect(out).toContain("width:100%");
    expect(out).toContain("var(--chart-3)");
  });

  it("handles empty and zero-only charts without invalid geometry", () => {
    expect(
      html(
        createElement(CategoryBarChart, { label: "Waiting by type", data: [] }),
      ),
    ).toContain("Nothing waiting");
    const out = html(
      createElement(CategoryBarChart, {
        label: "Waiting by type",
        data: [{ label: "Counts", value: 0 }],
      }),
    );
    expect(out).toContain("width:0%");
    expect(out).not.toContain("NaN");
  });

  it("keeps amounts, age and one action outside the truncating name", () => {
    const out = html(
      createElement(CompactQueueRow, {
        name: "Cebu Truck 1",
        meta: "Load difference",
        amount: "₱1,920.00",
        age: "3 days",
        action: createElement("button", null, "Open"),
      }),
    );
    expect(out).toContain('title="Cebu Truck 1"');
    expect(out).toContain("₱1,920.00");
    expect(out).toContain("3 days");
    expect(out.match(/<button/g)).toHaveLength(1);
    expect(out).toContain("whitespace-nowrap");
  });
});
