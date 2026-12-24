"use client";
import { formatDate, formatStatus } from "../../../lib/format";
import { VisualSummary } from "../visual-summary";
import { apiFetch, useApi, useLive } from "../../../lib/api";
import { RecordTable, fact } from "../../list-page/record-table";
import {
  COUNTS_KEY,
  COUNTS_PATH,
  type CountCard,
  type MyCounts as MyCountsData,
} from "./model";

export const countColumns = [
  {
    ...fact<CountCard>(
      "name",
      "Count",
      (r) => r.title ?? r.location ?? "Stock count",
    ),
    primary: true,
  },
  fact<CountCard>("number", "Number", (r) => r.number),
  fact<CountCard>("location", "Location", (r) => r.location ?? "Not set"),
  fact<CountCard>("status", "Status", (r) => formatStatus(r.status)),
  fact<CountCard>("scope", "Covers", (r) => r.scope),
  fact<CountCard>("type", "Type", (r) =>
    r.blindCount ? "Blind count" : "Open count",
  ),
  fact<CountCard>(
    "date",
    "Planned for",
    (r) => (r.scheduledFor ? formatDate(r.scheduledFor) : "Not set"),
    (r) => r.scheduledFor,
  ),
  fact<CountCard>(
    "counted",
    "Counted lines",
    (r) => String(r.progress.counted),
    (r) => r.progress.counted,
  ),
  fact<CountCard>(
    "total",
    "Total lines",
    (r) => String(r.progress.total),
    (r) => r.progress.total,
  ),
  fact<CountCard>(
    "recount",
    "To recount",
    (r) => String(r.progress.recount),
    (r) => r.progress.recount,
  ),
  fact<CountCard>("next", "Next step", (r) =>
    r.status === "submitted"
      ? "Review count"
      : r.progress.counted === 0
        ? "Count"
        : "Continue counting",
  ),
];

/** Counts remain blind: these columns expose progress, never expected or variance. */
export function MyCounts({
  onOpen,
  onReview,
  onPlan,
}: {
  onOpen: (sessionId: string) => void;
  onReview?: (sessionId: string) => void;
  onPlan?: () => void;
}) {
  const read = (signal?: AbortSignal) =>
    apiFetch<MyCountsData>(`${COUNTS_PATH}/mine`, { signal });
  const result = useApi<MyCountsData>([...COUNTS_KEY, "mine"], ({ signal }) =>
    read(signal),
  );
  useLive("inventory", [COUNTS_KEY]);
  const data = result.error ? undefined : result.data;
  return (
    <div className="grid min-w-0 gap-4">
      <h1 className="text-2xl font-semibold">Counts</h1>
      {data ? (
        <VisualSummary
          tiles={[
            { label: "To count", value: String(data.mine.length) },
            { label: "To review", value: String(data.toReview.length) },
            {
              label: "Counted lines",
              value: String(
                data.mine.reduce((n, r) => n + r.progress.counted, 0),
              ),
            },
            {
              label: "To recount",
              value: String(
                data.mine.reduce((n, r) => n + r.progress.recount, 0),
              ),
            },
          ]}
          label="My counts · lines"
          data={[
            {
              label: "Counted",
              value: data.mine.reduce((n, r) => n + r.progress.counted, 0),
            },
            {
              label: "Not counted",
              value: data.mine.reduce(
                (n, r) => n + r.progress.total - r.progress.counted,
                0,
              ),
            },
          ]}
          note="Progress for your assigned counts"
        />
      ) : null}
      {(["mine", "toReview"] as const).map((kind) => (
        <section
          key={kind}
          aria-label={kind === "mine" ? "Counts to do" : "Counts to review"}
          className="grid gap-3"
        >
          <h2>{kind === "mine" ? "To count" : "Waiting for your review"}</h2>
          <RecordTable<CountCard>
            id={`counts-${kind}`}
            noun={{ one: "count", many: "counts" }}
            rows={data?.[kind] ?? null}
            rowKey={(r) => r.id}
            columns={
              kind === "toReview"
                ? [
                    ...countColumns,
                    fact<CountCard>(
                      "review",
                      "Needs a decision",
                      (r) => String(r.progress.needsReview),
                      (r) => r.progress.needsReview,
                    ),
                  ]
                : countColumns
            }
            onRow={(r) => (kind === "mine" ? onOpen(r.id) : onReview?.(r.id))}
            load={async (signal) => (await read(signal))[kind]}
            onAdd={kind === "mine" ? onPlan : undefined}
            filters={[
              { key: "status", label: "Status", value: (r) => r.status },
              {
                key: "location",
                label: "Location",
                value: (r) => r.location ?? "Not set",
              },
              {
                key: "type",
                label: "Type",
                value: (r) => (r.blindCount ? "Blind count" : "Open count"),
              },
            ]}
            error={result.error?.userMessage}
            onRetry={() => void result.refetch()}
            actions={(r) => (
              <button
                type="button"
                className="min-h-11 rounded-lg border border-border px-4"
                onClick={() =>
                  kind === "mine" ? onOpen(r.id) : onReview?.(r.id)
                }
              >
                {kind === "mine"
                  ? r.progress.counted === 0
                    ? "Count"
                    : "Continue counting"
                  : "Review count"}
              </button>
            )}
          />
        </section>
      ))}
    </div>
  );
}
