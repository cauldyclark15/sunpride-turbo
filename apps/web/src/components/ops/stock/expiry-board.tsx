"use client";
import { Notice, PageHeader } from "@sunpride/ui";
import { useRef, useState } from "react";
import { apiFetch, useApi, useLive, useMutate } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { RecordTable, fact } from "../../list-page/record-table";
import {
  setTableLocation,
  useTableLocation,
} from "../../list-page/table-location";
import { formatPeso } from "../peso";
import { VisualSummary } from "../visual-summary";
import type { ExpiryBoardData, ExpiryRow } from "./types";

type Action = "hold" | "bad_order" | "prioritise" | "unprioritise";
const button =
  "min-h-11 rounded-lg border border-border px-4 text-sm disabled:opacity-40";
export const expiryColumns = [
  { ...fact<ExpiryRow>("name", "Product", (r) => r.name), primary: true },
  fact<ExpiryRow>("code", "Code", (r) => r.code),
  fact<ExpiryRow>("location", "Location", (r) => r.locationName ?? "Not set"),
  fact<ExpiryRow>("lot", "Batch", (r) => r.lotNumber),
  fact<ExpiryRow>(
    "expiry",
    "Expiry",
    (r) => formatDate(r.expiresAt),
    (r) => r.expiresAt,
  ),
  fact<ExpiryRow>(
    "days",
    "Days left",
    (r) => String(r.daysLeft),
    (r) => r.daysLeft,
  ),
  fact<ExpiryRow>(
    "quantity",
    "Quantity",
    (r) => r.quantity.display,
    (r) => r.quantity.base,
  ),
  fact<ExpiryRow>(
    "value",
    "Value at cost",
    (r) => formatPeso(r.valueCentavos),
    (r) => r.valueCentavos,
  ),
  fact<ExpiryRow>("status", "Status", (r) =>
    ["hold", "quality_hold"].includes(r.status)
      ? "On hold"
      : r.status.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()),
  ),
  fact<ExpiryRow>("recall", "Recall", (r) =>
    r.onRecall ? "Recalled" : "No recall",
  ),
  fact<ExpiryRow>("priority", "Priority", (r) =>
    r.prioritised ? "Ship first" : "Normal",
  ),
  fact<ExpiryRow>("next", "Next step", (r) =>
    r.daysLeft < 0
      ? "Review bad order"
      : r.prioritised
        ? "Ship first"
        : "Review expiry",
  ),
];

export function ExpiryBoard({ locationId }: { locationId?: string }) {
  const location = useTableLocation();
  const days = [30, 60, 90].includes(Number(location.get("expiryDays")))
    ? Number(location.get("expiryDays"))
    : 90;
  const query = { days, ...(locationId ? { locationId } : {}) };
  const read = (signal?: AbortSignal) =>
    apiFetch<ExpiryBoardData>("/api/v1/inventory/expiry-board", {
      signal,
      query,
    });
  const data = useApi<ExpiryBoardData>(
    ["inventory", "expiry-board", query],
    ({ signal }) => read(signal),
  );
  useLive(["inventory"], [["inventory", "expiry-board"]]);
  const write = useMutate();
  const keys = useRef(new Map<string, string>());
  const [notice, setNotice] = useState<string | null>(null);
  async function act(row: ExpiryRow, action: Action) {
    if (write.pending) return;
    const body = {
      action,
      lotId: row.lotId,
      locationId: row.locationId,
      note: action === "bad_order" ? "Will not sell in time" : undefined,
      reasonCode: action === "bad_order" ? "EXP" : undefined,
    };
    const fingerprint = JSON.stringify(body);
    let key = keys.current.get(fingerprint);
    if (!key) keys.current.set(fingerprint, (key = crypto.randomUUID()));
    try {
      await write.mutate(
        "/api/v1/inventory/expiry/act",
        { ...body, idempotencyKey: key },
        { invalidate: [["inventory"]] },
      );
      keys.current.delete(fingerprint);
      setNotice(null);
    } catch (error) {
      setNotice(
        (error as { message?: string }).message ??
          "That did not work. Try again.",
      );
    }
  }
  const rows = data.error
    ? null
    : (data.data?.buckets.flatMap((b) => b.rows) ?? null);
  return (
    <div className="grid min-w-0 gap-4" data-screen="expiry-board">
      <PageHeader title="Expiry board" />
      <VisualSummary
        tiles={[
          { label: "Batches shown", value: String(rows?.length ?? 0) },
          {
            label: "Value at cost",
            value: rows
              ? formatPeso(rows.reduce((n, r) => n + r.valueCentavos, 0))
              : "—",
          },
          {
            label: "Expired",
            value: String(rows?.filter((r) => r.daysLeft < 0).length ?? 0),
          },
          {
            label: "Within 30 days",
            value: String(
              rows?.filter((r) => r.daysLeft >= 0 && r.daysLeft <= 30).length ??
                0,
            ),
          },
        ]}
        label="Expiry · batches"
        data={
          data.data?.buckets.map((b) => ({ label: b.label, value: b.count })) ??
          []
        }
      />
      {notice ? <Notice title={notice} tone="danger" /> : null}
      <RecordTable
        id="expiry"
        noun={{ one: "batch", many: "batches" }}
        rows={rows}
        columns={expiryColumns}
        rowKey={(r) => `${r.lotId}:${r.locationId}:${r.status}`}
        scope={JSON.stringify(query)}
        load={async (signal) =>
          (await read(signal)).buckets.flatMap((b) => b.rows)
        }
        error={data.error?.userMessage}
        onRetry={() => void data.refetch()}
        filters={[
          {
            key: "location",
            label: "Location",
            value: (r) => r.locationName ?? "Not set",
          },
          { key: "status", label: "Status", value: (r) => r.status },
          {
            key: "recall",
            label: "Recall",
            value: (r) => (r.onRecall ? "Recalled" : "No recall"),
          },
          {
            key: "priority",
            label: "Priority",
            value: (r) => (r.prioritised ? "Ship first" : "Normal"),
          },
        ]}
        filterPanel={{
          active: 0,
          node: (
            <label className="grid gap-1 text-sm">
              Look ahead
              <select
                value={days}
                onChange={(e) =>
                  setTableLocation({
                    expiryDays: e.target.value,
                    expiry_page: null,
                  })
                }
              >
                {[30, 60, 90].map((d) => (
                  <option key={d} value={d}>
                    Next {d} days
                  </option>
                ))}
              </select>
            </label>
          ),
        }}
        actions={(r) => (
          <div className="flex flex-wrap gap-2">
            {r.status === "available" && r.availableToMove.base > 0 ? (
              <>
                <button
                  type="button"
                  disabled={write.pending}
                  className={button}
                  onClick={() => void act(r, "hold")}
                >
                  Hold
                </button>
                <button
                  type="button"
                  disabled={write.pending}
                  className={button}
                  onClick={() => void act(r, "bad_order")}
                >
                  Move to bad order
                </button>
              </>
            ) : null}
            <button
              type="button"
              disabled={write.pending}
              className={button}
              onClick={() =>
                void act(r, r.prioritised ? "unprioritise" : "prioritise")
              }
            >
              {r.prioritised ? "Stop shipping first" : "Ship first"}
            </button>
          </div>
        )}
      />
    </div>
  );
}
