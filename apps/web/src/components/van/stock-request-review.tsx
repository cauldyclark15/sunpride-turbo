"use client";
import { useState } from "react";
import { FormField, Notice } from "@sunpride/ui";
import { mutate, useApi } from "../../lib/api";

export type StockRequest = {
  id: string;
  number: string;
  seller: string;
  vehicle: string;
  weekStart: string;
  status: "draft" | "submitted" | "approved" | "rejected" | "revised";
  revision: number;
  rejectionReason: string | null;
  canDecide: boolean;
  lines: {
    productId: string;
    code: string;
    name: string;
    uom: string;
    quantityScale: string;
    requestedBase: number;
    approvedBase: number | null;
    servedBase: number;
    countedBase: number | null;
  }[];
};
const button =
  "h-10 rounded-[10px] border border-border px-3 text-sm disabled:opacity-50";
export function requestDecisionBody(
  r: StockRequest,
  verdict: "approve" | "reject",
  reason: string,
  quantities: Record<string, string>,
) {
  if (verdict === "reject" && !reason.trim())
    throw new Error("Give a rejection reason.");
  const lines =
    verdict === "approve"
      ? r.lines.map((l) => {
          const value = quantities[l.productId] ?? String(l.requestedBase);
          if (
            !/^\d+$/.test(value) ||
            !Number.isSafeInteger(Number(value)) ||
            Number(value) > 100000000
          )
            throw new Error("Enter whole quantities from 0.");
          return { productId: l.productId, approvedBase: Number(value) };
        })
      : undefined;
  return {
    id: r.id,
    expectedRevision: r.revision,
    verdict,
    reason: reason.trim(),
    ...(lines ? { lines } : {}),
  };
}
export function StockRequestReview({ request: r }: { request: StockRequest }) {
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState("");
  async function decide(verdict: "approve" | "reject") {
    setBusy(true);
    setMessage("");
    try {
      await mutate(
        "/api/v1/stock-requests/decide",
        requestDecisionBody(r, verdict, reason, quantities),
        {
          idempotencyKey: crypto.randomUUID(),
          invalidate: [
            ["stock-requests"],
            ["truck-weeks"],
            ["decide"],
            ["decide-inbox"],
          ],
        },
      );
      setDone(true);
      setMessage(
        verdict === "approve" ? "Request approved" : "Request rejected",
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label={`Stock request ${r.number}`} className="grid gap-3">
      <p className="text-sm text-muted">
        {r.number} · {r.vehicle} ·{" "}
        {r.status === "submitted" ? "Waiting" : r.status}
      </p>
      {r.rejectionReason && <Notice tone="warning" title={r.rejectionReason} />}
      <div className="grid divide-y divide-border">
        {r.lines.map((l) => (
          <div key={l.productId} className="grid gap-3 py-3">
            <div className="text-sm font-medium">
              {l.name}
              <span className="block text-xs font-normal text-muted">
                {l.code} · {l.uom}
              </span>
            </div>
            <dl className="grid grid-cols-3 gap-3 text-sm">
              <div>
                <dt className="text-xs text-muted">Requested</dt>
                <dd>{l.requestedBase}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Served</dt>
                <dd>{l.servedBase}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Counted</dt>
                <dd>{l.countedBase ?? "Not counted"}</dd>
              </div>
            </dl>
            {r.canDecide && !done ? (
              <FormField label="Approved">
                <input
                  aria-label={`Approve ${l.name}`}
                  inputMode="numeric"
                  value={quantities[l.productId] ?? String(l.requestedBase)}
                  onChange={(e) =>
                    setQuantities({
                      ...quantities,
                      [l.productId]: e.target.value,
                    })
                  }
                  disabled={busy}
                />
              </FormField>
            ) : (
              <p className="text-sm">Approved {l.approvedBase ?? "—"}</p>
            )}
          </div>
        ))}
      </div>
      {r.canDecide && !done && (
        <>
          <FormField label="Reason if rejected">
            <input
              aria-label="Rejection reason"
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
          <div className="flex gap-2">
            <button
              className={`${button} bg-accent text-accent-foreground`}
              disabled={busy}
              onClick={() => decide("approve")}
            >
              Approve
            </button>
            <button
              className={button}
              disabled={busy || !reason.trim()}
              onClick={() => decide("reject")}
            >
              Reject
            </button>
          </div>
        </>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </section>
  );
}
export function RequestDecision({ id }: { id: string }) {
  const q = useApi<StockRequest>(
    ["stock-requests", "detail", id],
    `/api/v1/stock-requests?id=${id}`,
  );
  return q.error ? (
    <Notice tone="danger" title={q.error.message} />
  ) : q.data ? (
    <StockRequestReview key={`${id}:${q.data.revision}`} request={q.data} />
  ) : (
    <p>Loading request…</p>
  );
}
