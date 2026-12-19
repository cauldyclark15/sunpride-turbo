"use client";

import Link from "next/link";
import { useState } from "react";
import { Card, FormField, Notice, Pager } from "@sunpride/ui";
import { mutate, useApi, useLive } from "../../lib/api";
import { formatDate, formatDateTime } from "../../lib/format";
import type { TruckWeek, LeftoverFacts } from "./weekly-truck-stock-model";

const button =
  "h-10 rounded-[10px] border border-border px-3 text-sm disabled:opacity-50";
export type RequestQueue = {
  rows: TruckWeek[];
  canApprove: boolean;
  canEncode: boolean;
  canManage: boolean;
  canConfigure: boolean;
  seriesScope: "depot" | "company";
  nextCursor: string | null;
  totals: { waiting: number; preparing: number };
};

export function LeftoverTable({ facts }: { facts?: LeftoverFacts | null }) {
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold">Leftover / carried over</h3>
      {facts?.countedAt && (
        <p className="text-xs text-muted">
          Last count · {formatDateTime(facts.countedAt)}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm [&_td]:px-2 [&_td]:py-3 [&_th]:px-2 [&_th]:py-2">
          <thead>
            <tr className="text-right text-xs text-muted">
              <th className="text-left">Product</th>
              <th>Unsold</th>
              <th>Damaged</th>
              <th>Expired</th>
              <th>Customer returns</th>
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            {facts?.lines.map((l) => (
              <tr
                key={l.productId}
                className="border-t border-border text-right"
              >
                <td className="text-left">
                  {l.name}
                  <span className="block text-xs text-muted">
                    {l.code} · {l.uom} · scale {l.quantityScale}
                  </span>
                </td>
                {(
                  ["unsold", "damaged", "expired", "customerReturns"] as const
                ).map((k) => (
                  <td key={k}>{l.quantities?.[k] ?? "—"}</td>
                ))}
                <td>
                  {l.totalBase}
                  {!l.quantities && (
                    <span className="block text-xs text-muted">
                      Unclassified
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!facts?.lines.length && (
        <p className="text-sm text-muted">No earlier count</p>
      )}
    </section>
  );
}

export function StockRequests() {
  const [cursors, setCursors] = useState<string[]>([]);
  const cursor = cursors.at(-1);
  const queue = useApi<RequestQueue>(
    ["stock-requests", cursor ?? "first"],
    `/api/v1/stock-requests${cursor ? `?before=${encodeURIComponent(cursor)}` : ""}`,
  );
  const [open, setOpen] = useState<string | null>(null);
  useLive(["van"], [["stock-requests"], ["truck-weeks"]]);
  if (queue.error)
    return <Notice title={queue.error.userMessage} tone="danger" />;
  if (!queue.data) return <p>Loading requests…</p>;
  const data = queue.data;
  const waiting = data.totals.waiting;
  const encoding = data.totals.preparing;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {waiting} to approve · {encoding} to prepare
        </p>
        {data.canManage && (
          <Link
            className={button + " inline-flex items-center"}
            href="/van-trips"
          >
            New request
          </Link>
        )}
      </div>
      <Card label="Requests">
        <div className="grid divide-y divide-border">
          {!data.rows.length && (
            <p className="py-4 text-sm text-muted">No approved requests yet</p>
          )}
          {data.rows.map((w) => (
            <div
              key={w.id}
              className="flex items-center justify-between gap-4 py-3"
            >
              <div>
                <p className="text-sm font-medium">{w.seller}</p>
                <p className="text-xs text-muted">
                  {w.requestFacts?.depot} · {formatDate(w.weekStart)} ·{" "}
                  {w.requestStatus}
                </p>
              </div>
              <button
                className={button}
                onClick={() => setOpen(open === w.id ? null : w.id)}
              >
                Open
              </button>
            </div>
          ))}
        </div>
        <Pager
          label="Request pages"
          page={cursors.length + 1}
          canPrevious={cursors.length > 0}
          canNext={!!data.nextCursor}
          onPrevious={() => {
            setOpen(null);
            setCursors((all) => all.slice(0, -1));
          }}
          onNext={() => {
            setOpen(null);
            if (data.nextCursor)
              setCursors((all) => [...all, data.nextCursor!]);
          }}
        />
      </Card>
      {open && data.rows.find((w) => w.id === open) && (
        <RequestEditor
          key={open + data.rows.find((w) => w.id === open)!.updatedAt}
          week={data.rows.find((w) => w.id === open)!}
          permissions={data}
        />
      )}
      {data.canConfigure && (
        <Link
          className="text-sm underline"
          href="/admin?section=stock-request-series"
        >
          Set up request series
        </Link>
      )}
    </div>
  );
}

export function RequestEditor({
  week: w,
  permissions: p,
}: {
  week: TruckWeek;
  permissions: Pick<RequestQueue, "canApprove" | "canEncode" | "canManage">;
}) {
  const [reference, setReference] = useState(
    w.encoderFacts?.sapOrderReference ??
      w.requestFacts?.sapOrderReference ??
      "",
  );
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function act(action: string) {
    setBusy(true);
    setMessage("");
    try {
      await mutate(
        `/api/v1/stock-requests/${action}`,
        {
          id: w.id,
          baseUpdatedAt: w.updatedAt,
          sapOrderReference: reference,
          reason,
        },
        {
          idempotencyKey: crypto.randomUUID(),
          invalidate: [["stock-requests"], ["truck-weeks"]],
        },
      );
      setMessage("Request saved");
    } catch (e) {
      setMessage(
        e instanceof Error
          ? "userMessage" in e
            ? String(e.userMessage)
            : e.message
          : "Could not save",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card label={w.stockTransferNumber ?? "Stock request"}>
      <div className="grid gap-5">
        <div>
          <h2 className="text-base font-semibold">{w.seller}</h2>
          <p className="text-sm text-muted">
            {w.requestFacts?.depot} · {w.requestFacts?.vehicle} ·{" "}
            {formatDate(w.weekStart)}
          </p>
        </div>
        <section>
          <h3 className="mb-2 text-sm font-semibold">Additional stock</h3>
          <div className="divide-y divide-border">
            {w.lines
              .filter((l) => l.requestedBase > 0)
              .map((l) => (
                <div
                  key={l.productId}
                  className="flex justify-between gap-4 py-2 text-sm"
                >
                  <span>
                    {l.name}
                    <span className="block text-xs text-muted">
                      {l.code} · {l.uom} · scale {l.quantityScale ?? "1"}
                    </span>
                  </span>
                  <span className="tabular-nums">{l.requestedBase}</span>
                </div>
              ))}
          </div>
        </section>
        <LeftoverTable facts={w.leftoverFacts} />
        {w.requestApproval && (
          <p className="text-sm text-muted">
            Approved by {w.requestApproval.name}
          </p>
        )}
        {w.encoderFacts && (
          <p className="text-sm text-muted">
            Prepared by {w.encoderFacts.name} ·{" "}
            {formatDateTime(w.encoderFacts.at)}
          </p>
        )}
        {w.requestRejection && (
          <Notice tone="warning" title={w.requestRejection} />
        )}
        {p.canEncode &&
          w.requestStatus === "approved" &&
          w.status !== "reviewed" && (
            <div className="flex flex-wrap items-end gap-3">
              <FormField label="SAP SO number">
                <input
                  aria-label="SAP SO number"
                  maxLength={100}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </FormField>
              <button
                className={button}
                disabled={busy || !reference.trim()}
                onClick={() => act("encode")}
              >
                Save number
              </button>
            </div>
          )}
        <div className="flex flex-wrap gap-2">
          {p.canManage &&
            ["draft", "rejected"].includes(w.requestStatus ?? "draft") && (
              <button
                className={button}
                disabled={busy}
                onClick={() => act("submit")}
              >
                Submit request
              </button>
            )}
          {p.canApprove && w.requestStatus === "submitted" && (
            <>
              <button
                className={button}
                disabled={busy}
                onClick={() => act("approve")}
              >
                Approve request
              </button>
              <FormField label="Return reason">
                <input
                  aria-label="Return reason"
                  maxLength={300}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </FormField>
              <button
                className={button}
                disabled={busy || !reason.trim()}
                onClick={() => act("reject")}
              >
                Return request
              </button>
            </>
          )}
          <a
            className={button + " inline-flex items-center"}
            href={`/api/v1/truck-weeks?id=${w.id}&format=print&report=request`}
            target="_blank"
            rel="noreferrer"
          >
            Print form
          </a>
        </div>
        {message && <p role="status">{message}</p>}
      </div>
    </Card>
  );
}
