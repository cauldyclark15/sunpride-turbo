"use client";

import { RecordTable, fact } from "../../list-page/record-table";
import { formatDate } from "../../../lib/format";
import { Notice, PageHeader } from "@sunpride/ui";
import { VisualSummary } from "../visual-summary";
import { useRef, useState } from "react";
import { apiFetch, useApi, useLive, useMutate } from "@/lib/api";
import {
  CasesPiecesStepper,
  DocNumber,
  Peso,
  QtyCasesPieces,
  ReasonSelect,
  StatusPill,
  formatPeso,
  reasonNeeds,
  toBaseQty,
} from "../index";
import type { ReasonCode } from "../index";
import { DECISION_CHOICES, approvalHint, missingForRequest } from "./helpers";
import type {
  DispositionDecision,
  DispositionQueue,
  DispositionRequest,
  WaitingStock,
} from "./types";

/** SHA-256 of a photo, hex. The server matches uploaded photos by this digest. */
export async function photoDigest(file: Blob): Promise<string> {
  const bytes = await file.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Office photo upload (IP-INT2): raw JPEG to the office route (purpose disposition-photo); resolves the SHA-256 the request sends. */
export async function uploadOfficePhoto(file: File): Promise<string> {
  const response = await fetch("/api/v1/inventory/dispositions/upload", {
    method: "POST",
    headers: { "content-type": "image/jpeg" },
    body: file,
    credentials: "same-origin",
  });
  const body = (await response.json().catch(() => null)) as {
    sha256?: string;
    error?: { message?: string };
  } | null;
  if (!response.ok || !body?.sha256)
    throw new Error(
      body?.error?.message ?? "The photo did not upload. Try again.",
    );
  return body.sha256;
}

/**
 * Bad orders (SPEC 4.4): stock waiting for a decision, with its value and photos.
 * One main action per row: decide what happens to it; a second person approves.
 */
export function BadOrders({
  uploadPhoto = uploadOfficePhoto,
}: {
  /** Uploads the photo bytes and returns its SHA-256. Defaults to the office upload route (purpose disposition-photo). */
  uploadPhoto?: (file: File) => Promise<string>;
}) {
  const status = "all";
  const read = (signal?: AbortSignal) =>
    apiFetch<DispositionQueue>("/api/v1/inventory/dispositions", {
      signal,
      query: { status },
    });
  const data = useApi<DispositionQueue>(
    ["inventory", "dispositions", { status }],
    ({ signal }) => read(signal),
  );
  useLive(["inventory"], [["inventory", "dispositions"]]);
  const write = useMutate();
  const keys = useRef(new Map<string, string>());
  const [notice, setNotice] = useState<string | null>(null);
  async function run(action: string, body: Record<string, unknown>) {
    if (write.pending) return false;
    const fingerprint = JSON.stringify([action, body]);
    let key = keys.current.get(fingerprint);
    if (!key) keys.current.set(fingerprint, (key = crypto.randomUUID()));
    try {
      await write.mutate(
        `/api/v1/inventory/${action}`,
        { ...body, idempotencyKey: key },
        { invalidate: [["inventory"]] },
      );
      keys.current.delete(fingerprint);
      setNotice(null);
      return true;
    } catch (error) {
      setNotice(
        (error as { message?: string }).message ??
          "That did not work. Try again.",
      );
      return false;
    }
  }
  const q = data.data;
  return (
    <div className="space-y-4" data-screen="bad-orders">
      <PageHeader title="Bad orders" />
      {notice ? <Notice title={notice} tone="danger" /> : null}
      {data.error ? (
        <Notice title={data.error.userMessage} tone="danger" />
      ) : null}
      <VisualSummary
        tiles={[
          {
            label: "Stock waiting",
            value: String(q?.summary.waitingCount ?? 0),
          },
          {
            label: "Waiting value",
            value: q ? formatPeso(q.summary.waitingValueCentavos) : "—",
          },
          {
            label: "Asked, waiting for approval",
            value: String(q?.summary.requestedCount ?? 0),
          },
          {
            label: "Requested value",
            value: q ? formatPeso(q.summary.requestedValueCentavos) : "—",
          },
        ]}
        label="Waiting stock · lines by status"
        data={Array.from(
          new Set(q?.waiting.map((w) => w.statusLabel) ?? []),
        ).map((label) => ({
          label,
          value: q!.waiting.filter((w) => w.statusLabel === label).length,
        }))}
      />

      <RecordTable<DispositionRequest>
        id="bad-order-requests"
        noun={{ one: "request", many: "requests" }}
        rows={data.error ? null : (q?.requests ?? null)}
        rowKey={(r) => r.id}
        load={async (signal) => (await read(signal)).requests}
        error={data.error?.userMessage}
        onRetry={() => void data.refetch()}
        columns={[
          {
            ...fact<DispositionRequest>("name", "Product", (r) => r.name),
            primary: true,
          },
          fact("code", "Code", (r) => r.code),
          fact("number", "Request", (r) => r.number),
          fact("location", "Location", (r) => r.locationName ?? "Not set"),
          fact("batch", "Batch", (r) => r.lotNumber ?? "No batch"),
          fact("status", "Status", (r) => r.status),
          fact("decision", "Requested action", (r) => r.decisionLabel),
          fact(
            "quantity",
            "Quantity",
            (r) => r.quantity.display,
            (r) => r.quantity.base,
          ),
          fact(
            "value",
            "Value",
            (r) => formatPeso(r.valueCentavos),
            (r) => r.valueCentavos,
          ),
          fact(
            "date",
            "Requested on",
            (r) => formatDate(r.requestedAt),
            (r) => r.requestedAt,
          ),
          fact("responsible", "Approval", (r) => approvalHint(r, formatPeso)),
          fact("next", "Next step", (r) =>
            r.needsPhoto
              ? "Add a photo"
              : r.status === "requested"
                ? "Review request"
                : "View decision",
          ),
        ]}
        filters={[
          { key: "status", label: "Status", value: (r) => r.status },
          {
            key: "location",
            label: "Location",
            value: (r) => r.locationName ?? "Not set",
          },
          {
            key: "decision",
            label: "Requested action",
            value: (r) => r.decisionLabel,
          },
        ]}
        actions={(r, openDetail) =>
          r.canDecide ? (
            <button
              type="button"
              className="min-h-11 rounded-lg border border-border px-4"
              onClick={openDetail}
            >
              Review
            </button>
          ) : null
        }
        detail={(r) => (
          <RequestRow
            r={r}
            pending={write.pending}
            onDecide={(verdict, note) =>
              run("dispositions/decide", { dispositionId: r.id, verdict, note })
            }
          />
        )}
      />
      <RecordTable<WaitingStock>
        id="bad-stock"
        noun={{ one: "stock row", many: "stock rows" }}
        rows={data.error ? null : (q?.waiting ?? null)}
        rowKey={(r) =>
          `${r.productId}:${r.locationId}:${r.lotId ?? ""}:${r.status}`
        }
        load={async (signal) => (await read(signal)).waiting}
        error={data.error?.userMessage}
        onRetry={() => void data.refetch()}
        columns={[
          {
            ...fact<WaitingStock>("name", "Product", (r) => r.name),
            primary: true,
          },
          fact("code", "Code", (r) => r.code),
          fact("location", "Location", (r) => r.locationName ?? "Not set"),
          fact("batch", "Batch", (r) => r.lotNumber ?? "No batch"),
          fact("status", "Status", (r) => r.statusLabel),
          fact("unit", "Unit", (r) => r.units.baseCode),
          fact(
            "quantity",
            "Quantity",
            (r) => r.quantity.display,
            (r) => r.quantity.base,
          ),
          fact(
            "value",
            "Value",
            (r) => formatPeso(r.valueCentavos),
            (r) => r.valueCentavos,
          ),
          fact(
            "expiry",
            "Expiry",
            (r) =>
              r.expiresAt == null ? "No expiry" : formatDate(r.expiresAt),
            (r) => r.expiresAt,
          ),
          fact("next", "Next step", () => "Decide what happens to this stock"),
        ]}
        filters={[
          { key: "status", label: "Status", value: (r) => r.statusLabel },
          {
            key: "location",
            label: "Location",
            value: (r) => r.locationName ?? "Not set",
          },
        ]}
        actions={(_r, openDetail) => (
          <button
            type="button"
            className="min-h-11 rounded-lg border border-border px-4"
            onClick={openDetail}
          >
            Decide
          </button>
        )}
        detail={(w) => (
          <RequestForm
            w={w}
            pending={write.pending}
            uploadPhoto={uploadPhoto}
            onSend={(body) => run("dispositions/request", body)}
          />
        )}
      />
    </div>
  );
}

export function RequestRow({
  r,
  pending,
  onDecide,
}: {
  r: DispositionRequest;
  pending: boolean;
  onDecide: (verdict: "approve" | "reject", note: string) => void;
}) {
  const [note, setNote] = useState("");
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-medium">
            {r.name} <span className="text-gray-500">· {r.decisionLabel}</span>
          </div>
          <div className="text-xs text-gray-500">
            <DocNumber value={r.number} /> · {r.fromStatusLabel} ·{" "}
            {r.locationName}
            {r.lotNumber ? ` · Batch ${r.lotNumber}` : ""}
          </div>
          <div className="text-xs text-gray-500">
            {approvalHint(r, formatPeso)}
          </div>
          {r.note ? <div className="text-sm">{r.note}</div> : null}
          {r.supplierRef ? (
            <div className="text-sm">Return slip {r.supplierRef}</div>
          ) : null}
          {r.decisionNote ? (
            <div className="text-sm text-gray-600">
              Decision: {r.decisionNote}
            </div>
          ) : null}
        </div>
        <div className="text-right">
          <div>
            <QtyCasesPieces base={r.quantity.base} />
          </div>
          <div className="text-sm">
            <Peso centavos={r.valueCentavos} />
          </div>
        </div>
        <StatusPill
          state={
            r.status === "requested"
              ? "requested"
              : r.status === "posted"
                ? "posted"
                : r.status === "rejected"
                  ? "rejected"
                  : "approved"
          }
        />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {r.photoUrls.map((u) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={u}
            src={u}
            alt="Photo of the stock"
            className="h-16 w-16 rounded-lg border border-gray-200 object-cover"
          />
        ))}
        {r.needsPhoto ? (
          <span className="text-sm text-red-700">
            Needs a photo before it can be approved.
          </span>
        ) : null}
      </div>
      {r.canDecide ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            className="min-h-12 min-w-[14rem] flex-1 rounded-xl border border-gray-300 px-3"
            placeholder="Note (needed to decline)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <button
            type="button"
            disabled={pending || r.needsPhoto}
            className="min-h-12 rounded-xl bg-orange-600 px-5 font-medium text-white disabled:opacity-50"
            onClick={() => onDecide("approve", note)}
          >
            Approve
          </button>
          <button
            type="button"
            disabled={pending || !note.trim()}
            className="min-h-12 rounded-xl border border-gray-300 px-5 disabled:opacity-50"
            onClick={() => onDecide("reject", note)}
          >
            Decline
          </button>
        </div>
      ) : null}
    </div>
  );
}

function RequestForm({
  w,
  pending,
  uploadPhoto,
  onSend,
}: {
  w: WaitingStock;
  pending: boolean;
  uploadPhoto?: (file: File) => Promise<string>;
  onSend: (body: Record<string, unknown>) => void;
}) {
  const [decision, setDecision] = useState<DispositionDecision | null>(null);
  const [qty, setQty] = useState({ cases: 0, pieces: w.quantity.base });
  const [reason, setReason] = useState<ReasonCode | null>(null);
  const [note, setNote] = useState("");
  const [supplierRef, setSupplierRef] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const base = toBaseQty(qty, w.units.basePerCase);
  const missing = missingForRequest({
    decision,
    quantityBase: base,
    maxBase: w.quantity.base,
    reasonCode: reason?.code ?? null,
    note,
    supplierRef,
    photos: photos.length,
    reasonNeedsNote: reason?.requiresNote,
    reasonNeedsPhoto: reason?.requiresPhoto,
  });
  const choices = DECISION_CHOICES.filter(
    (c) => c.value !== "release" || w.releasable,
  );
  return (
    <div className="mt-3 space-y-3 rounded-2xl bg-gray-50 p-4">
      <p className="text-[13px] text-muted">
        {w.code} · {w.locationName} ·{" "}
        {w.lotNumber ? `Batch ${w.lotNumber}` : "No batch"} ·{" "}
        <QtyCasesPieces
          base={w.quantity.base}
          basePerCase={w.units.basePerCase}
        />
      </p>
      <div
        className="flex flex-wrap gap-2"
        role="radiogroup"
        aria-label="What to do"
      >
        {choices.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={decision === c.value}
            onClick={() => setDecision(c.value)}
            className={`min-h-12 rounded-xl border px-4 text-sm ${decision === c.value ? "border-orange-600 bg-orange-50 text-orange-700" : "border-gray-300 bg-white"}`}
          >
            {c.label}
          </button>
        ))}
      </div>
      {decision ? (
        <p className="text-sm text-gray-600">
          {choices.find((c) => c.value === decision)?.hint}
        </p>
      ) : null}
      <CasesPiecesStepper
        value={qty}
        onChange={setQty}
        basePerCase={w.units.basePerCase ?? undefined}
      />
      {decision && decision !== "release" ? (
        <ReasonSelect
          value={reason?.code ?? null}
          direction="out"
          onChange={(_code, r) => setReason(r)}
        />
      ) : null}
      {reason && reasonNeeds(reason).length ? (
        <p className="text-sm text-gray-600">
          This reason needs {reasonNeeds(reason).join(" and ")}.
        </p>
      ) : null}
      <input
        className="min-h-12 w-full rounded-xl border border-gray-300 px-3"
        placeholder={
          decision === "release" ? "Why is it fine to sell?" : "Note"
        }
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      {decision === "return_to_supplier" ? (
        <input
          className="min-h-12 w-full rounded-xl border border-gray-300 px-3"
          placeholder="Supplier or return slip number"
          value={supplierRef}
          onChange={(e) => setSupplierRef(e.target.value)}
        />
      ) : null}
      {decision && decision !== "release" ? (
        <label className="block text-sm">
          <span className="mb-1 block text-xs uppercase tracking-wide text-gray-500">
            Photos ({photos.length})
          </span>
          <input
            type="file"
            accept="image/jpeg"
            capture="environment"
            disabled={!uploadPhoto}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file || !uploadPhoto) return;
              try {
                setProblem(null);
                setPhotos([...photos, await uploadPhoto(file)]);
              } catch (error) {
                setProblem(
                  (error as Error).message ||
                    "The photo did not upload. Try again.",
                );
              }
            }}
          />
          {!uploadPhoto ? (
            <span className="block text-xs text-gray-500">
              Photo upload is not switched on for this screen yet.
            </span>
          ) : null}
        </label>
      ) : null}
      {problem ? <Notice title={problem} tone="danger" /> : null}
      {missing.length && decision ? (
        <ul className="text-sm text-red-700">
          {missing.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      ) : null}
      <button
        type="button"
        disabled={pending || !decision || missing.length > 0}
        className="min-h-12 rounded-xl bg-orange-600 px-6 font-medium text-white disabled:opacity-50"
        onClick={() =>
          onSend({
            productId: w.productId,
            locationId: w.locationId,
            lotId: w.lotId ?? undefined,
            fromStatus: w.status,
            quantityBase: base,
            decision,
            reasonCode: reason?.code,
            note,
            supplierRef: supplierRef || undefined,
            photoDigests: photos,
          })
        }
      >
        Send for approval
      </button>
    </div>
  );
}
