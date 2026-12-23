"use client";

import type { ReactNode } from "react";
import { apiFetch } from "../../../lib/api";
import { formatDate, formatDateTime } from "../../../lib/format";
import { RecordTable, dateFilters, fact } from "../../list-page/record-table";
import { collectTablePages } from "../../list-page/table-model";
import { formatCasesPieces } from "../qty-cases-pieces";
import { formatPeso } from "../peso";
import {
  COUNTS_PATH,
  toleranceChip,
  type CountReview,
  type ReviewLine,
} from "./model";

/** Every page is authorized by the count reader; no partially loaded table/download. */
export async function readCountReview(
  sessionId: string,
  signal?: AbortSignal,
): Promise<CountReview> {
  let first: CountReview | undefined;
  const lines = await collectTablePages(
    async (cursor) => {
      const page = await apiFetch<CountReview>(`${COUNTS_PATH}/review`, {
        query: { sessionId, filter: "all", sort: "diff", limit: 200, cursor },
        signal,
      });
      first ??= page;
      if (
        first.canSeeExpected !== page.canSeeExpected ||
        first.session.id !== page.session.id
      )
        throw new Error("The count changed. Refresh this page and try again.");
      return { rows: page.lines, next: page.nextCursor };
    },
    (line) => line.id,
    signal,
  );
  if (!first) throw new Error("Could not read the count. Try again.");
  return { ...first, lines, nextCursor: null };
}

export function CountReviewTable({
  review,
  detail,
}: {
  review: CountReview;
  detail: (line: ReviewLine) => ReactNode;
}) {
  const see = review.canSeeExpected;
  const status = (line: ReviewLine) =>
    see
      ? toleranceChip(line).label
      : line.needsRecount
        ? "Waiting for a recount"
        : line.counted
          ? "Count recorded"
          : "Not counted yet";
  return (
    <RecordTable<ReviewLine>
      id="count-review-lines"
      scope={`${review.session.id}:${see}`}
      noun={{ one: "line", many: "lines" }}
      rows={review.lines}
      rowKey={(line) => line.id}
      load={async (signal) => {
        const fresh = await readCountReview(review.session.id, signal);
        if (fresh.canSeeExpected !== see)
          throw new Error(
            "Your access changed. Refresh this page before downloading.",
          );
        return fresh.lines;
      }}
      columns={[
        {
          ...fact<ReviewLine>("name", "Product", (line) => line.name),
          primary: true,
        },
        fact("code", "Code", (line) => line.code),
        fact("bin", "Bin", (line) => line.bin),
        fact("batch", "Batch", (line) => line.lotNumber ?? "No tracked batch"),
        fact(
          "expiry",
          "Expiry",
          (line) => (line.expiresAt ? formatDate(line.expiresAt) : "No expiry"),
          (line) => line.expiresAt,
        ),
        fact(
          "counted",
          "Counted",
          (line) =>
            line.counted
              ? formatCasesPieces(line.counted.base, line.basePerCase)
              : "Not counted",
          (line) => line.counted?.base,
        ),
        ...(see
          ? [
              fact<ReviewLine>(
                "expected",
                "Books say",
                (line) =>
                  line.expected
                    ? formatCasesPieces(line.expected.base, line.basePerCase)
                    : "Not set",
                (line) => line.expected?.base,
              ),
              fact<ReviewLine>(
                "variance",
                "Difference",
                (line) =>
                  line.variance
                    ? formatCasesPieces(line.variance.base, line.basePerCase)
                    : "Not set",
                (line) => line.variance?.base,
              ),
              fact<ReviewLine>(
                "value",
                "Value",
                (line) =>
                  formatPeso(
                    line.diffCentavos == null
                      ? null
                      : (line.variance?.base ?? 0) < 0
                        ? -line.diffCentavos
                        : line.diffCentavos,
                  ),
                (line) =>
                  line.diffCentavos == null
                    ? null
                    : (line.variance?.base ?? 0) < 0
                      ? -line.diffCentavos
                      : line.diffCentavos,
              ),
            ]
          : []),
        fact("status", "Status", status),
        fact(
          "date",
          "Counted on",
          (line) =>
            line.countedAt ? formatDateTime(line.countedAt) : "Not counted",
          (line) => line.countedAt,
        ),
        fact("note", "Note", (line) => line.reviewNote ?? line.note ?? "None"),
      ]}
      filters={[
        { key: "status", label: "Status", value: status },
        { key: "bin", label: "Bin", value: (line) => line.bin },
        ...dateFilters<ReviewLine>((line) => line.countedAt),
      ]}
      actions={(_, open) => (
        <button
          type="button"
          className="min-h-11 rounded-lg border border-border px-4"
          onClick={open}
        >
          Review
        </button>
      )}
      detail={(line) => <ul>{detail(line)}</ul>}
    />
  );
}
