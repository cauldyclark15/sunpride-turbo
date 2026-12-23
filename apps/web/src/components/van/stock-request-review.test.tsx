import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect, vi } from "vitest";
vi.mock("../../lib/api", () => ({ mutate: vi.fn(), useApi: vi.fn() }));
import {
  StockRequestReview,
  requestDecisionBody,
  type StockRequest,
} from "./stock-request-review";
const r: StockRequest = {
  id: "r",
  number: "SAMPLE request",
  seller: "SAMPLE seller",
  vehicle: "SAMPLE van",
  weekStart: "2026-12-21",
  status: "submitted",
  revision: 1,
  rejectionReason: null,
  canDecide: true,
  lines: [
    {
      productId: "p",
      code: "SAMPLE",
      name: "SAMPLE canned goods",
      uom: "PC",
      quantityScale: "1",
      requestedBase: 12,
      approvedBase: null,
      servedBase: 0,
      countedBase: null,
    },
  ],
};
describe("phone request review", () => {
  it("keeps requested, approved, served and counted quantities distinct", () => {
    const html = renderToStaticMarkup(<StockRequestReview request={r} />);
    for (const label of [
      "Requested",
      "Approved",
      "Served",
      "Counted",
      "Approve SAMPLE canned goods",
      "Reason if rejected",
    ])
      expect(html).toContain(label);
  });
  it("sends adjusted quantities and a revision fence", () => {
    expect(requestDecisionBody(r, "approve", "", { p: "8" })).toEqual({
      id: "r",
      expectedRevision: 1,
      verdict: "approve",
      reason: "",
      lines: [{ productId: "p", approvedBase: 8 }],
    });
  });
  it("requires a reason for rejection but ignores unfinished approval edits", () => {
    expect(() => requestDecisionBody(r, "reject", "", {})).toThrow();
    expect(
      requestDecisionBody(r, "reject", "Reduce quantity", { p: "bad" }),
    ).not.toHaveProperty("lines");
  });
  it("retains exact decimal units while approving the complete product set", () => {
    const scaled = {
      ...r,
      lines: [
        {
          ...r.lines[0]!,
          quantityScale: "1000",
          uom: "KG",
          requestedBase: 1250,
        },
      ],
    };
    expect(requestDecisionBody(scaled, "approve", "", {}).lines).toEqual([
      { productId: "p", approvedBase: 1250 },
    ]);
    expect(
      requestDecisionBody(scaled, "approve", "", { p: "0.29" }).lines,
    ).toEqual([{ productId: "p", approvedBase: 290 }]);
    expect(() =>
      requestDecisionBody(scaled, "approve", "", { p: "0.0001" }),
    ).toThrow();
    expect(
      renderToStaticMarkup(<StockRequestReview request={scaled} />),
    ).toContain('value="1.25"');
  });
  it("hides decisions from another seller or the maker", () => {
    const html = renderToStaticMarkup(
      <StockRequestReview request={{ ...r, canDecide: false }} />,
    );
    expect(html).not.toContain('aria-label="Approve SAMPLE canned goods"');
    expect(html).not.toContain('inputMode="decimal"');
    expect(html).not.toContain(">Reject</button>");
  });
});
