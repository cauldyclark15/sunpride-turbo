import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { apiFetch } from "../../../lib/api";
import { CountReviewTable, readCountReview } from "./review-table";
import type { CountReview, ReviewLine } from "./model";

vi.mock("../../../lib/api", () => ({ apiFetch: vi.fn() }));
const request = vi.mocked(apiFetch);
beforeEach(() => request.mockReset());
const qty = (base: number) => ({
  base,
  cases: null,
  pieces: base,
  display: String(base),
  basePerCase: null,
  basePerPiece: 1,
});
const line = (id: string): ReviewLine => ({
  id,
  name: `Sample ${id}`,
  code: id,
  productId: id,
  locationId: null,
  bin: "Sample bin",
  lotId: null,
  lotNumber: null,
  expiresAt: null,
  stockStatus: "available",
  source: "plan",
  basePerCase: null,
  basePerPiece: 1,
  counted: qty(5),
  countedAt: 1,
  finding: null,
  note: null,
  photoFileId: null,
  needsRecount: false,
  recountNote: null,
  expected: qty(8),
  variance: qty(-3),
  diffCentavos: 987654,
  decision: null,
  auto: false,
  reasonCode: null,
  reviewNote: null,
  countedBy: null,
  recountCount: 0,
  tolerance: { within: false, reason: "over" },
});
const review = (lines: ReviewLine[], see = true) =>
  ({
    session: { id: "sample", number: "Sample count" },
    canSeeExpected: see,
    lines,
    nextCursor: null,
  }) as CountReview;

it("shows a complete saved count with shared paging and separate figures", () => {
  const html = renderToStaticMarkup(
    createElement(CountReviewTable, {
      review: review(Array.from({ length: 51 }, (_, i) => line(`line-${i}`))),
      detail: () => null,
    }),
  );
  expect(html).toContain("Showing 1–50 of 51 lines");
  expect(html.match(/data-row-key=/g)).toHaveLength(50);
  expect(html).toContain("Books say");
  expect(html).toContain("Difference");
  expect(html).toContain("Download");
});
it("omits blind expected, difference, value and derived status from every table/export column", () => {
  const html = renderToStaticMarkup(
    createElement(CountReviewTable, {
      review: review([line("one")], false),
      detail: () => null,
    }),
  );
  expect(html).toContain("Count recorded");
  for (const forbidden of [
    "Books say",
    "Difference",
    "987,654",
    "9,876.54",
    "Bigger than allowed",
  ])
    expect(html).not.toContain(forbidden);
});
it("reads past a full page and an empty continuation without losing the parent", async () => {
  request
    .mockResolvedValueOnce({ ...review([line("one")]), nextCursor: "1" })
    .mockResolvedValueOnce({ ...review([]), nextCursor: "2" })
    .mockResolvedValueOnce(review([line("two")]));
  const complete = await readCountReview("sample");
  expect(complete.lines.map((r) => r.id)).toEqual(["one", "two"]);
  expect(request.mock.calls.map(([, o]) => o?.query?.sessionId)).toEqual([
    "sample",
    "sample",
    "sample",
  ]);
  expect(complete.nextCursor).toBeNull();
});
it("refuses a later denial or permission change rather than returning partial count facts", async () => {
  request
    .mockResolvedValueOnce({ ...review([line("one")]), nextCursor: "1" })
    .mockRejectedValueOnce(new Error("Not allowed"));
  await expect(readCountReview("sample")).rejects.toThrow("Not allowed");
  request
    .mockResolvedValueOnce({ ...review([line("one")]), nextCursor: "1" })
    .mockResolvedValueOnce(review([line("two")], false));
  await expect(readCountReview("sample")).rejects.toThrow("count changed");
});
