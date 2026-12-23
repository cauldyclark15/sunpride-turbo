"use client";
import { Button } from "@heroui/react";
import { Card, FormField } from "@sunpride/ui";
import { useState } from "react";
import { apiFetch, useApi, useMutate } from "../../lib/api";
import { formatDateTime, formatStatus } from "../../lib/format";
import { formatPhp } from "../cockpit/format";
import { VisualSummary, ageBuckets } from "../ops/visual-summary";
import {
  RecordsTable,
  fact,
  dateFact,
  type RecordColumn,
} from "../list-page/records-table";

import { channelLabel } from "./channels";
export { REMITTANCE_CHANNELS, channelLabel } from "./channels";
export const REMITTANCE_STATUS = {
  submitted: "Waiting for Finance",
  confirmed: "Confirmed",
  rejected: "Rejected",
} as const;
export type Remittance = {
  id: string;
  salesmanProfileId: string;
  salesman: string;
  orgUnitId: string;
  branch: string;
  amountMinor: number;
  channel: string;
  channelOther: string | null;
  referenceNumber: string;
  remittedAt: number;
  submittedAt: number;
  note: string | null;
  status: keyof typeof REMITTANCE_STATUS;
  rejectReason: string | null;
  reviewedBy: string | null;
  reviewedAt: number | null;
};
export type RemittanceList = {
  items: Remittance[];
  salesmen: { id: string; name: string }[];
  branches: { id: string; name: string }[];
  canReview: boolean;
};
export type RemittanceFilters = {
  from: string;
  to: string;
  unit: string;
  salesman: string;
  status: string;
};

export function statusLabel(status: string) {
  return formatStatus(status, REMITTANCE_STATUS);
}
const receiptUrl = (id: string) =>
  `/api/v1/remittances/${encodeURIComponent(id)}/receipt`;
function csvCell(value: string) {
  return /[",\n\r]/.test(value) || /^[=+\-@]/.test(value)
    ? `"${(/^[=+\-@]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`
    : value;
}
/** Retained serializer for older consumers; website downloads use the shared column schema. */
export function remittancesCsv(items: readonly Remittance[]) {
  const header = [
    "Remitted",
    "Salesman",
    "Branch",
    "Amount (PHP)",
    "Sent through",
    "Reference number",
    "Status",
    "Reason rejected",
    "Checked by",
    "Checked",
    "Note",
  ];
  const rows = items.map((r) => [
    formatDateTime(r.remittedAt),
    r.salesman,
    r.branch,
    (r.amountMinor / 100).toFixed(2),
    channelLabel(r),
    r.referenceNumber,
    statusLabel(r.status),
    r.rejectReason ?? "",
    r.reviewedBy ?? "",
    r.reviewedAt ? formatDateTime(r.reviewedAt) : "",
    r.note ?? "",
  ]);
  return [header, ...rows]
    .map((row) => row.map((cell) => csvCell(String(cell))).join(","))
    .join("\r\n");
}
export function remittanceQuery(f: RemittanceFilters) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) q.set(k, v);
  return q.size ? `?${q}` : "";
}
type Decide = (
  id: string,
  decision: "confirm" | "reject",
  reason?: string,
) => Promise<void>;
function ReviewActions({ row, decide }: { row: Remittance; decide: Decide }) {
  const [rejecting, setRejecting] = useState(false),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function run(decision: "confirm" | "reject") {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await decide(row.id, decision, reason.trim() || undefined);
      setRejecting(false);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? "userMessage" in cause
            ? String(cause.userMessage)
            : cause.message
          : "Could not save. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          className="min-h-11"
          isDisabled={busy}
          onPress={() => void run("confirm")}
        >
          Confirm
        </Button>
        <Button
          className="min-h-11"
          variant="secondary"
          isDisabled={busy}
          onPress={() => setRejecting((v) => !v)}
        >
          Reject
        </Button>
      </div>
      {rejecting && (
        <div className="grid gap-2">
          <FormField label="Why reject?">
            <input
              aria-label="Reason for rejecting"
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
          <Button
            variant="danger"
            isDisabled={busy}
            onPress={() => void run("reject")}
          >
            Reject remittance
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
export function remittanceColumns(
  onPhoto: (id: string) => void,
): RecordColumn<Remittance>[] {
  return [
    fact("reference", "Reference number", (r) => r.referenceNumber, {
      primary: true,
    }),
    dateFact("remitted", "Remitted", (r) => r.remittedAt),
    fact("salesman", "Salesman", (r) => r.salesman, { filter: "select" }),
    fact("branch", "Branch", (r) => r.branch, { filter: "select" }),
    fact("method", "Sent through", channelLabel, { filter: "select" }),
    fact("amount", "Amount", (r) => r.amountMinor, {
      text: (r) => formatPhp(r.amountMinor, { cents: true }),
      render: (r) => formatPhp(r.amountMinor, { cents: true }),
    }),
    // There is no per-remittance expected amount authority. Never manufacture one from a day's sales.
    fact("expected", "Expected", () => "Not supplied"),
    fact("difference", "Difference", () => "Unknown"),
    fact("photo", "Receipt", () => "Photo", {
      render: (r) => (
        <button
          type="button"
          className="min-h-11 underline"
          onClick={() => onPhoto(r.id)}
        >
          View receipt
        </button>
      ),
    }),
    fact("status", "Status", (r) => statusLabel(r.status), {
      filter: "select",
    }),
    fact("reason", "Reason rejected", (r) => r.rejectReason ?? "None"),
    fact("reviewer", "Checked by", (r) => r.reviewedBy ?? "Not checked", {
      filter: "select",
    }),
    dateFact("reviewed", "Checked", (r) => r.reviewedAt),
    fact("note", "Note", (r) => r.note ?? "None"),
    fact(
      "next",
      "Next step",
      (r) =>
        r.status === "submitted"
          ? "Finance to check receipt"
          : r.status === "rejected"
            ? "Salesman to correct"
            : "Confirmed",
      { filter: "select" },
    ),
  ];
}
export function RemittancesView({
  data,
  decide,
  onPhoto,
  load,
  error,
  onRetry,
}: {
  data: RemittanceList;
  filters: RemittanceFilters;
  onFilters: (next: RemittanceFilters) => void;
  decide: Decide;
  onPhoto: (id: string) => void;
  load?: (signal: AbortSignal) => Promise<Remittance[]>;
  error?: string;
  onRetry?: () => void;
}) {
  const [now] = useState(() => Date.now());
  const waiting = data.items.filter((r) => r.status === "submitted");
  const sum = (status?: string) =>
    data.items
      .filter((r) => !status || r.status === status)
      .reduce((n, r) => n + r.amountMinor, 0);
  return (
    <Card label="Cash remittances">
      <div className="grid min-w-0 gap-4 p-4">
        <VisualSummary
          tiles={[
            { label: "Sent · shown", value: formatPhp(sum(), { cents: true }) },
            {
              label: "Confirmed",
              value: formatPhp(sum("confirmed"), { cents: true }),
            },
            {
              label: "To check",
              value: formatPhp(sum("submitted"), { cents: true }),
              detail: `${waiting.length} waiting for Finance`,
            },
            {
              label: "Rejected",
              value: formatPhp(sum("rejected"), { cents: true }),
            },
          ]}
          label="Waiting remittances · age since sent"
          data={ageBuckets(waiting, (r) => r.remittedAt, now)}
          note="Expected collections not supplied"
        />
        <RecordsTable
          id="remittances"
          noun={{ one: "remittance", many: "remittances" }}
          rows={data.items}
          columns={remittanceColumns(onPhoto)}
          rowKey={(r) => r.id}
          load={load ?? readRemittances}
          error={error}
          onRetry={onRetry}
          rowEnd={
            data.canReview
              ? (r) =>
                  r.status === "submitted" ? (
                    <ReviewActions row={r} decide={decide} />
                  ) : null
              : undefined
          }
        />
      </div>
    </Card>
  );
}
function ReceiptDialog({ id, onClose }: { id: string; onClose: () => void }) {
  return (
    <div
      role="dialog"
      aria-label="Receipt photo"
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"
      onClick={onClose}
    >
      <div
        className="grid max-h-full gap-2 rounded-xl bg-background p-3"
        onClick={(e) => e.stopPropagation()}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- private, cookie-authorized image */}
        <img
          src={receiptUrl(id)}
          alt="Remittance receipt"
          className="max-h-[80vh] max-w-full object-contain"
        />
        <div className="flex justify-between gap-2">
          <a
            className="underline"
            href={receiptUrl(id)}
            target="_blank"
            rel="noreferrer"
          >
            Open full size
          </a>
          <Button onPress={onClose}>Close</Button>
        </div>
      </div>
    </div>
  );
}
export async function readRemittances(signal: AbortSignal) {
  return (await apiFetch<RemittanceList>("/api/v1/remittances", { signal }))
    .items;
}
export function RemittancesWorkspace() {
  const [photo, setPhoto] = useState<string | null>(null);
  const query = useApi<RemittanceList>(
    ["remittances", "complete"],
    "/api/v1/remittances",
  );
  const { mutate } = useMutate();
  const decide: Decide = async (id, decision, reason) => {
    await mutate(
      `/api/v1/remittances/${encodeURIComponent(id)}/${decision}`,
      decision === "reject" ? { reason } : {},
      { invalidate: [["remittances"]] },
    );
  };
  return (
    <>
      <RemittancesView
        data={
          query.error
            ? { items: [], salesmen: [], branches: [], canReview: false }
            : (query.data ?? {
                items: [],
                salesmen: [],
                branches: [],
                canReview: false,
              })
        }
        filters={{ from: "", to: "", unit: "", salesman: "", status: "" }}
        onFilters={() => {}}
        decide={decide}
        onPhoto={setPhoto}
        error={query.error?.userMessage}
        onRetry={() => void query.refetch()}
      />
      {photo && <ReceiptDialog id={photo} onClose={() => setPhoto(null)} />}
    </>
  );
}
