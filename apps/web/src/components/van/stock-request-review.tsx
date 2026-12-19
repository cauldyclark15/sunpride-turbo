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
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm [&_th]:p-2 [&_td]:p-2">
          <thead>
            <tr className="text-right text-muted">
              <th className="text-left">Product</th>
              <th>Requested</th>
              <th>Approved</th>
              <th>Served</th>
              <th>Counted</th>
            </tr>
          </thead>
          <tbody>
            {r.lines.map((l) => (
              <tr
                key={l.productId}
                className="border-t border-border text-right"
              >
                <td className="text-left">
                  {l.name}
                  <span className="block text-xs text-muted">
                    {l.code} · {l.uom}
                    {l.quantityScale !== "1" ? ` / ${l.quantityScale}` : ""}
                  </span>
                </td>
                <td>{l.requestedBase}</td>
                <td>
                  {r.canDecide && !done ? (
                    <input
                      aria-label={`Approve ${l.name}`}
                      className="h-10 w-24 rounded-lg border border-border bg-surface px-2 text-right"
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
                  ) : (
                    (l.approvedBase ?? "—")
                  )}
                </td>
                <td>{l.servedBase}</td>
                <td>{l.countedBase ?? "Not counted"}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
