"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@heroui/react";
import Image from "next/image";
import { apiFetch, mutate, normalizeError, useApi } from "../../lib/api";
import { formatDateTime as formatManilaDateTime } from "../../lib/format";
import {
  SetupTable,
  setupColumn,
  type SetupColumn,
} from "../list-page/setup-table";
import { collectTablePages } from "../list-page/table-model";
import { readableValues } from "./phone-saves";

export type SavedWorkReview = {
  id: string;
  salesman: string;
  phone: string;
  store: string;
  what: string;
  phoneTime: number;
  receivedAt: number;
  status: "pending" | "approved" | "rejected";
  decidedBy: string | null;
  decidedAt: number | null;
  reason: string | null;
  switchOffReason?: string;
  timing: string;
  evidence: {
    label: string;
    state: "received" | "missing";
    imageUrl?: string;
  }[];
  values: Record<string, unknown>;
  inlineEvidence?: Record<string, unknown>;
};

export function SavedWorkDecision({
  row,
  refresh,
}: {
  row: SavedWorkReview;
  refresh: () => void;
}) {
  const [reason, setReason] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [error, setError] = useState("");
  async function decide(action: "approve" | "reject") {
    if (locked.current) return;
    if (action === "reject" && !reason.trim()) {
      setError("Enter a reason before rejecting.");
      return;
    }
    locked.current = true;
    setBusy(true);
    setError("");
    try {
      await mutate(`/api/v1/phone-work-reviews/${row.id}/decide`, {
        action,
        ...(action === "reject" ? { reason: reason.trim() } : {}),
      });
      refresh();
    } catch (cause) {
      setError(normalizeError(cause).message);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  if (row.status !== "pending")
    return (
      <p>
        {row.status === "approved" ? "Approved" : "Rejected"} by{" "}
        {row.decidedBy ?? "Office"} · {formatManilaDateTime(row.decidedAt)}
        {row.reason ? ` · ${row.reason}` : ""}
      </p>
    );
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">
        Approve sends this saved work through the usual sales, stock and cash
        checks. This does not turn the phone or person back on.
      </p>
      {rejecting ? (
        <label className="grid gap-1 text-sm">
          Reason for rejecting
          <textarea
            aria-label="Reason for rejecting"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="min-h-24"
          />
        </label>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button
          variant="primary"
          className="min-h-11"
          isDisabled={busy}
          onPress={() => void decide("approve")}
        >
          Approve
        </Button>
        <Button
          variant="outline"
          className="min-h-11"
          isDisabled={busy}
          onPress={() =>
            rejecting ? void decide("reject") : setRejecting(true)
          }
        >
          {rejecting ? "Confirm rejection" : "Reject"}
        </Button>
        {rejecting ? (
          <Button
            variant="outline"
            isDisabled={busy}
            onPress={() => setRejecting(false)}
          >
            Cancel
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function InlineEvidence({
  values,
}: {
  values: Record<string, unknown>;
}) {
  const photos = new Set<string>();
  const signatures: { name?: string; strokes: unknown[] }[] = [];
  function collect(value: unknown, key = "") {
    if (typeof value === "string" && /photo.*base64/i.test(key)) {
      if (value) photos.add(value);
      return;
    }
    if (typeof value === "string" && /signature/i.test(key)) {
      try {
        collect(JSON.parse(value) as unknown, key);
      } catch {
        /* Original text remains retained. */
      }
      return;
    }
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach((v) => collect(v, key));
      return;
    }
    const object = value as Record<string, unknown>;
    if (typeof object.base64 === "string" && /photo/i.test(key))
      photos.add(object.base64);
    if (Array.isArray(object.strokes)) {
      signatures.push({
        name: typeof object.name === "string" ? object.name : undefined,
        strokes: object.strokes,
      });
      return;
    }
    Object.entries(object).forEach(([k, v]) => collect(v, `${key} ${k}`));
  }
  collect(values);
  return (
    <>
      {[...photos].map((base64, i) => (
        <Image
          key={i}
          unoptimized
          width={320}
          height={180}
          src={`data:image/jpeg;base64,${base64}`}
          alt="Picture saved with this work"
        />
      ))}
      {signatures.map((ack, index) => (
        <div key={index}>
          <p>{ack.name ?? "Saved signature"}</p>
          <svg
            role="img"
            aria-label="Saved signature"
            viewBox="0 0 10000 10000"
            className="h-28 w-72 border border-border"
          >
            {ack.strokes.map((s, i) => (
              <polyline
                key={i}
                points={
                  Array.isArray(s)
                    ? s
                        .map((p: unknown) =>
                          Array.isArray(p) &&
                          p.length === 2 &&
                          p.every(
                            (n: unknown) =>
                              typeof n === "number" && Number.isFinite(n),
                          )
                            ? p.join(",")
                            : "",
                        )
                        .join(" ")
                    : ""
                }
                fill="none"
                stroke="currentColor"
                strokeWidth="60"
              />
            ))}
          </svg>
        </div>
      ))}
    </>
  );
}

/** Every page of received work, reauthorized by the server on each page. */
export const readSavedWorkReviews = (signal?: AbortSignal) =>
  collectTablePages<SavedWorkReview>(
    async (cursor) => {
      const result = await apiFetch<{
        rows: SavedWorkReview[];
        nextCursor: string | null;
      }>("/api/v1/phone-work-reviews", {
        query: { show: "all", ...(cursor ? { cursor } : {}) },
        signal,
      });
      return { rows: result.rows, next: result.nextCursor };
    },
    (r) => r.id,
    signal,
  );

const resultLabel = (status: SavedWorkReview["status"]) =>
  status === "pending"
    ? "Waiting for review"
    : status === "approved"
      ? "Approved"
      : "Rejected";

export const savedWorkColumns: SetupColumn<SavedWorkReview>[] = [
  setupColumn("salesman", "Person", (r) => r.salesman, {
    primary: true,
    filter: true,
  }),
  setupColumn("phone", "Phone", (r) => r.phone, { filter: true }),
  setupColumn("store", "Store", (r) => r.store),
  setupColumn("what", "Saved work", (r) => r.what, { filter: true }),
  setupColumn("status", "Result", (r) => resultLabel(r.status), {
    filter: true,
  }),
  setupColumn("phoneTime", "Phone's own time", (r) => r.phoneTime, {
    filter: "date",
  }),
  setupColumn("receivedAt", "Arrived at the office", (r) => r.receivedAt, {
    filter: "date",
  }),
  setupColumn("decidedBy", "Decided by", (r) => r.decidedBy, { filter: true }),
  setupColumn("decidedAt", "Decided", (r) => r.decidedAt, { filter: "date" }),
  setupColumn("reason", "Reason", (r) => r.reason),
  setupColumn("next", "Next step", (r) =>
    r.status === "pending" ? "Approve or reject" : "No action needed",
  ),
];

export function SavedWorkReviewTable({
  rows,
  open,
  error,
  onRetry,
}: {
  rows: SavedWorkReview[] | null;
  open: (row: SavedWorkReview) => void;
  error?: string;
  onRetry?: () => void;
}) {
  return (
    <SetupTable
      id="saved-work"
      noun={{ one: "saved work item", many: "saved work items" }}
      rows={rows}
      columns={savedWorkColumns}
      rowKey={(r) => r.id}
      load={readSavedWorkReviews}
      initialSort={{ key: "status", direction: "desc" }}
      error={error}
      onRetry={onRetry}
      onRow={open}
      rowEnd={(r) => (
        <Button variant="outline" className="min-h-11" onPress={() => open(r)}>
          Review saved work
        </Button>
      )}
    />
  );
}

export function SavedWorkReviews() {
  const [selected, setSelected] = useState<SavedWorkReview | null>(null);
  const detail = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selected)
      detail.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [selected]);
  const list = useApi<SavedWorkReview[]>(
    ["saved-work-review", "all"],
    ({ signal }) => readSavedWorkReviews(signal),
  );
  function refresh() {
    setSelected(null);
    void list.refetch();
  }
  return (
    <section
      aria-label="Work from switched-off phones"
      className="grid min-w-0 grid-cols-1 gap-4 rounded-xl border border-border p-4"
    >
      <div>
        <h2 className="text-lg font-semibold">Work from switched-off phones</h2>
        <p className="text-sm text-muted">
          Received safely. Nothing changes sales, stock or cash until the office
          approves. The phone's own time is not proof of when it was saved.
        </p>
      </div>
      <SavedWorkReviewTable
        rows={list.data ?? null}
        open={setSelected}
        error={list.error ? normalizeError(list.error).message : undefined}
        onRetry={() => void list.refetch()}
      />
      {selected ? (
        <section
          aria-label="Review received work"
          ref={detail}
          className="grid scroll-mt-28 gap-4 border-t border-border pt-4"
        >
          <h3 className="text-lg font-semibold">
            {selected.what} · {selected.salesman}
          </h3>
          <p className="font-medium">
            {selected.status === "pending"
              ? "Waiting for review"
              : selected.status === "approved"
                ? "Approved"
                : "Rejected"}
          </p>
          <p>
            {selected.phone} · {selected.store}
          </p>
          <p>
            Phone's own time: {formatManilaDateTime(selected.phoneTime)} ·
            Arrived: {formatManilaDateTime(selected.receivedAt)}
          </p>
          <p className="text-sm text-muted">
            {selected.switchOffReason === "phone_paused"
              ? "Phone paused"
              : selected.switchOffReason === "phone_removed"
                ? "Phone removed"
                : selected.switchOffReason === "person_inactive"
                  ? "Person no longer active"
                  : "Phone access switched off"}
          </p>
          <p className="text-sm text-muted">{selected.timing}</p>
          {selected.evidence.map((e, i) => (
            <div key={i}>
              <p
                className={e.state === "missing" ? "text-danger" : "text-muted"}
              >
                {e.label === "Photo"
                  ? `Photo ${selected.evidence.slice(0, i + 1).filter((item) => item.label === "Photo").length}`
                  : e.label}
                :{" "}
                {e.state === "missing"
                  ? "Missing — not received from the phone."
                  : "Received"}
              </p>
              {e.imageUrl ? (
                <Image
                  unoptimized
                  width={320}
                  height={180}
                  src={e.imageUrl}
                  alt="Picture received with this saved work"
                />
              ) : null}
            </div>
          ))}
          <InlineEvidence values={selected.inlineEvidence ?? selected.values} />
          <dl className="grid gap-2 text-sm">
            {readableValues(selected.values)
              .filter(([label]) => !/base64|strokes/i.test(label))
              .map(([label, value], i) => (
                <div key={i} className="grid gap-1 sm:grid-cols-2">
                  <dt className="text-muted">{label}</dt>
                  <dd className="break-words">{value}</dd>
                </div>
              ))}
          </dl>
          <SavedWorkDecision row={selected} refresh={refresh} />
          <Button variant="outline" onPress={() => setSelected(null)}>
            Close saved work
          </Button>
        </section>
      ) : null}
    </section>
  );
}
