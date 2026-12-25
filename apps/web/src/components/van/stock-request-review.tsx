"use client";
import { useState } from "react";
import { FormField, Notice } from "@sunpride/ui";
import { apiFetch, mutate, useApi } from "../../lib/api";
import { RecordsTable, fact } from "../list-page/records-table";
import { stockQuantity } from "./weekly-truck-stock-model";
import { routeBase } from "./route-format";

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
  sellerInactive?: boolean;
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
          const value =
            quantities[l.productId] ??
            stockQuantity(l.requestedBase, { ...l, uom: "" }).trim();
          const base = Number(routeBase(value, l.quantityScale));
          if (!Number.isSafeInteger(base) || base > 100000000)
            throw new Error("Check the approved quantity.");
          return { productId: l.productId, approvedBase: base };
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
      {r.sellerInactive && (
        <Notice
          tone="warning"
          title="This salesman is no longer active. The request is kept here and cannot be changed."
        />
      )}
      {r.rejectionReason && <Notice tone="warning" title={r.rejectionReason} />}
      <RecordsTable<StockRequest["lines"][number]>
        id="request-review-products"
        scope={r.id}
        noun={{ one: "product", many: "products" }}
        rows={r.lines}
        rowKey={(l) => l.productId}
        load={async (signal) =>
          (
            await apiFetch<StockRequest>("/api/v1/stock-requests", {
              query: { id: r.id },
              signal,
            })
          ).lines
        }
        columns={[
          fact("name", "Product", (l) => l.name, { primary: true }),
          fact("code", "Code", (l) => l.code),
          fact("uom", "UOM", (l) => l.uom, { filter: "select" }),
          ...(
            [
              ["requestedBase", "Requested"],
              ["approvedBase", "Approved"],
              ["servedBase", "Served"],
              ["countedBase", "Counted"],
            ] as const
          ).map(([key, label]) =>
            fact<StockRequest["lines"][number]>(key, label, (l) => l[key], {
              text: (l) =>
                key === "approvedBase" && l[key] == null
                  ? "Not approved"
                  : stockQuantity(l[key], l),
              render: (l) =>
                key === "approvedBase" && l[key] == null
                  ? "Not approved"
                  : stockQuantity(l[key], l),
              sortValue: (l) =>
                l[key] == null ? null : l[key]! / Number(l.quantityScale),
            }),
          ),
        ]}
        rowEnd={
          r.canDecide && !done
            ? (l) => (
                <FormField label={`Approved (${l.uom})`}>
                  <input
                    aria-label={`Approve ${l.name}`}
                    inputMode="decimal"
                    value={
                      quantities[l.productId] ??
                      stockQuantity(l.requestedBase, { ...l, uom: "" }).trim()
                    }
                    onChange={(e) =>
                      setQuantities((current) => ({
                        ...current,
                        [l.productId]: e.target.value,
                      }))
                    }
                    disabled={busy}
                  />
                </FormField>
              )
            : undefined
        }
      />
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
