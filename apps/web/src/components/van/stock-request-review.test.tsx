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
  it("shows both request sections and notes with a printable office copy", () => {
    const html = renderToStaticMarkup(
      <StockRequestReview
        request={{
          ...r,
          notes: "SAMPLE <notes>",
          pullout: [
            {
              productId: "p",
              code: "SAMPLE",
              name: "SAMPLE remaining",
              uomCode: "PC",
              quantityScale: "1",
              quantityBase: 3,
            },
          ],
        }}
      />,
    );
    for (const text of [
      "Extra stock needed",
      "Remaining stock to pull out",
      "SAMPLE remaining",
      "SAMPLE &lt;notes&gt;",
      "Print form",
      "format=print",
    ])
      expect(html).toContain(text);
    expect(html).not.toContain("SAMPLE <notes>");
  });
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
  it("hides decisions from another seller or the maker", () => {
    const html = renderToStaticMarkup(
      <StockRequestReview request={{ ...r, canDecide: false }} />,
    );
    expect(html).not.toContain("<input");
    expect(html).not.toContain(">Reject</button>");
  });
});
