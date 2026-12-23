"use client";

import { useState } from "react";
import { FormField, Notice } from "@sunpride/ui";
import { mutate, useApi } from "../../lib/api";
import { formatTime, manilaDay } from "../../lib/format";
import { LoadingForm } from "./stock-loading";
import {
  expectedLeftText,
  stockMoney,
  stockQuantity,
  stockDifference,
  stockCountBase,
} from "./weekly-truck-stock-model";
import { routeBase } from "./route-format";
import { channelLabel } from "../remittances/channels";
import type { TruckWeek } from "./weekly-truck-stock-model";

const button =
  "min-h-10 rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50";
const box = "grid min-w-0 gap-3 rounded-xl border border-border p-4";
export function officeMoney(value: string | null | undefined) {
  const n = BigInt(value ?? 0),
    negative = n < 0n,
    absolute = negative ? -n : n;
  return value == null
    ? "—"
    : `${negative ? "−" : ""}₱${new Intl.NumberFormat("en-PH", { maximumFractionDigits: 0 }).format(absolute / 100n)}.${String(absolute % 100n).padStart(2, "0")}`;
}
export type OfficeDay = {
  day: string;
  visits: {
    id: string;
    order: number;
    store: string;
    startedAt: number;
    endedAt: number | null;
    status: string;
    salesMinor: string;
    collectionsMinor: string;
    returnedBase: string;
    noSaleReason: string | null;
    notes: string[];
  }[];
  totals: {
    visits: number;
    salesMinor: string;
    collectionsMinor: string;
    returnedBase: string;
  };
};
export function DayVisits({ data }: { data: OfficeDay }) {
  return (
    <section className={box} aria-label="Store visits">
      <h3 className="font-semibold">Store visits</h3>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ["Visits", data.totals.visits],
          ["Sales", officeMoney(data.totals.salesMinor)],
          ["Collections", officeMoney(data.totals.collectionsMinor)],
          ["Returns", data.totals.returnedBase],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <ol className="grid divide-y divide-border">
        {data.visits.map((v) => (
          <li key={v.id} className="grid gap-2 py-3">
            <div className="flex items-start justify-between gap-3">
              <strong className="text-sm">
                {v.order}. {v.store}
              </strong>
              <span className="text-xs text-muted">
                {formatTime(v.startedAt)}
                {v.endedAt ? ` – ${formatTime(v.endedAt)}` : " · Visiting"}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
              <span>Sales {officeMoney(v.salesMinor)}</span>
              <span>Collections {officeMoney(v.collectionsMinor)}</span>
              <span>Returns {v.returnedBase}</span>
            </div>
            {v.noSaleReason && <p className="text-sm">{v.noSaleReason}</p>}
            {v.notes.map((n, i) => (
              <p key={i} className="text-sm text-muted">
                {n}
              </p>
            ))}
          </li>
        ))}
      </ol>
      {!data.visits.length && (
        <p className="text-sm text-muted">No visits yet</p>
      )}
    </section>
  );
}
export type OfficeAuditLine = {
  productId: string;
  name: string;
  code: string;
  uom: string;
  quantityScale: string;
  loadedBase: number;
  soldBase: number;
  returnedBase: number;
  salesmanBase: number | null;
  checkerBase?: number;
  remainingBase?: number;
  unsoldBase?: number;
  damagedBase?: number;
  expiredBase?: number;
  customerReturnsBase?: number;
  empties?: number;
  reason?: string;
};
export type OfficeAuditData = {
  weekId: string;
  locked: boolean;
  status: string;
  basisHash: string | null;
  canCheck: boolean;
  canReceive: boolean;
  canClose: boolean;
  check: { id: string } | null;
  basis: { lines: OfficeAuditLine[]; cashMinor: string } | null;
  facts: {
    lines: OfficeAuditLine[];
    cashMinor: string;
    remittances?: {
      id: string;
      channel: string;
      channel_other: string | null;
      reference_number: string;
      amount_minor: string;
    }[];
  } | null;
  cashReceipt: {
    expectedMinor: string;
    receivedMinor: string;
    receivedBy?: string;
    note: string;
  } | null;
};
export function OfficeAudit({ weekId }: { weekId: string }) {
  const q = useApi<OfficeAuditData>(
    ["truck-weeks", "audit", weekId],
    `/api/v1/truck-weeks/audit?id=${weekId}`,
  );
  if (q.error) return <Notice tone="danger" title={q.error.userMessage} />;
  if (!q.data) return <p>Loading count…</p>;
  return (
    <OfficeAuditForm
      key={`${weekId}:${q.data.basisHash}:${q.data.check?.id}:${q.data.cashReceipt?.receivedMinor}:${q.data.locked}`}
      audit={q.data}
    />
  );
}
export function OfficeAuditForm({ audit: a }: { audit: OfficeAuditData }) {
  const source = a.locked
    ? a.facts
    : a.basis
      ? {
          ...a.basis,
          lines: a.basis.lines.map((l) => ({
            ...l,
            ...a.facts?.lines.find((f) => f.productId === l.productId),
            loadedBase: l.loadedBase,
            soldBase: l.soldBase,
            salesmanBase: l.salesmanBase,
          })),
        }
      : a.facts;
  const [counts, setCounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      (source?.lines ?? []).map((l) => [
        l.productId,
        l.checkerBase != null
          ? stockQuantity(l.checkerBase, { ...l, uom: "" }).trim()
          : l.salesmanBase != null
            ? stockQuantity(l.salesmanBase, { ...l, uom: "" }).trim()
            : "",
      ]),
    ),
  );
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState(
    a.cashReceipt ? (Number(a.cashReceipt.receivedMinor) / 100).toFixed(2) : "",
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function act(kind: "check" | "receive-cash" | "close") {
    if (!source) return;
    setBusy(true);
    setMessage("");
    try {
      let details: Record<string, unknown> = {};
      if (kind === "check") {
        if (
          source.lines.some(
            (l) => !/^\d+(?:\.\d+)?$/.test(counts[l.productId] ?? ""),
          )
        )
          throw new Error("Count every product.");
        details = {
          basisHash: a.basisHash,
          lines: source.lines.map((l) => ({
            productId: l.productId,
            countedBase: Number(
              routeBase(counts[l.productId]!, l.quantityScale),
            ),
            unsoldBase: 0,
            damagedBase: 0,
            expiredBase: 0,
            customerReturnsBase: l.customerReturnsBase ?? 0,
            empties: l.empties ?? 0,
            remainingBase: 0,
            reason: note,
          })),
        };
      } else if (kind === "receive-cash") {
        if (!/^\d+(\.\d{1,2})?$/.test(amount.trim()))
          throw new Error("Enter the cash received.");
        const [whole, decimal = ""] = amount.trim().split(".");
        details = {
          basisHash: a.basisHash,
          amountMinor: String(
            BigInt(whole!) * 100n + BigInt(decimal.padEnd(2, "0")),
          ),
          note,
        };
      } else details = { checkId: a.check?.id };
      await mutate(
        `/api/v1/truck-weeks/${kind}`,
        { weekId: a.weekId, ...details },
        {
          idempotencyKey: crypto.randomUUID(),
          invalidate: [["truck-weeks"], ["van"]],
        },
      );
      setMessage(
        kind === "close"
          ? "Week closed"
          : kind === "check"
            ? "Count saved"
            : "Cash received",
      );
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
  if (!source) return null;
  return (
    <section className={box} aria-label="Count and cash">
      <div className="flex justify-between gap-3">
        <h3 className="font-semibold">Count and cash</h3>
        <strong className="text-sm">
          {a.locked ? "Closed" : a.check ? "Count checked" : "To count"}
        </strong>
      </div>
      <div className="grid gap-3">
        {source.lines.map((l) => {
          const expected = l.loadedBase - l.soldBase;
          const count = a.locked
            ? l.checkerBase
            : stockCountBase(counts[l.productId] ?? "", l.quantityScale);
          const difference =
            (a.locked || counts[l.productId] !== "") && count != null
              ? count - expected
              : null;
          return (
            <div
              key={l.productId}
              className="grid gap-3 border-t border-border pt-3"
            >
              <div>
                <h4 className="text-sm font-medium">{l.name}</h4>
                <span className="text-xs text-muted">
                  {l.code} · {l.uom}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-3 text-sm">
                <div>
                  <span className="block text-xs text-muted">Expected</span>
                  {stockQuantity(expected, l)}
                </div>
                <div>
                  <span className="block text-xs text-muted">
                    Salesman count
                  </span>
                  {stockQuantity(l.salesmanBase, l)}
                </div>
                <div
                  className={
                    difference ? "rounded bg-warning/15 px-2 font-semibold" : ""
                  }
                >
                  <span className="block text-xs text-muted">Difference</span>
                  {stockDifference(difference == null ? null : -difference, l)}
                </div>
              </div>
              {a.canCheck && !a.locked ? (
                <FormField label={`Checker count (${l.uom})`}>
                  <input
                    aria-label={`Counted ${l.name}`}
                    inputMode="numeric"
                    value={counts[l.productId] ?? ""}
                    onChange={(e) =>
                      setCounts((v) => ({
                        ...v,
                        [l.productId]: e.target.value,
                      }))
                    }
                  />
                </FormField>
              ) : (
                <p className="text-sm">
                  Checker count {stockQuantity(l.checkerBase, l)}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {!a.locked && (a.canCheck || a.canReceive) && (
        <FormField label="Note">
          <input
            aria-label="Count note"
            placeholder="Optional"
            value={note}
            maxLength={300}
            onChange={(e) => setNote(e.target.value)}
          />
        </FormField>
      )}
      {a.canCheck && !a.locked && (
        <button
          className={button}
          disabled={busy}
          onClick={() => void act("check")}
        >
          {a.check ? "Save count" : "Confirm count"}
        </button>
      )}
      <div className="grid gap-3 border-t border-border pt-3">
        <h4 className="text-sm font-semibold">Cash</h4>
        <p className="text-xs text-muted">Cash sales + collections − refunds</p>
        <dl className="grid grid-cols-3 gap-2 text-sm">
          <div>
            <dt className="text-xs text-muted">Expected</dt>
            <dd>{officeMoney(source.cashMinor)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Received</dt>
            <dd>{officeMoney(a.cashReceipt?.receivedMinor)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Difference</dt>
            <dd>
              {a.cashReceipt
                ? officeMoney(
                    String(
                      BigInt(a.cashReceipt.receivedMinor) -
                        BigInt(a.cashReceipt.expectedMinor),
                    ),
                  )
                : "—"}
            </dd>
          </div>
        </dl>
        {a.cashReceipt?.receivedBy && (
          <p className="text-xs text-muted">
            Received · {a.cashReceipt.receivedBy}
          </p>
        )}
        {a.canReceive && !a.locked && (
          <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
            <FormField label="Received cash">
              <input
                aria-label="Received cash"
                inputMode="decimal"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </FormField>
            <button
              className={button}
              disabled={busy}
              onClick={() => void act("receive-cash")}
            >
              {a.cashReceipt ? "Update cash" : "Receive cash"}
            </button>
          </div>
        )}
      </div>
      {a.locked && a.facts?.remittances && (
        <section
          className="grid gap-2 text-sm"
          aria-label="Signed cash remittances"
        >
          <h4 className="font-medium">Cash remittances</h4>
          {a.facts.remittances.map((r) => (
            <p key={r.id}>
              {channelLabel({
                channel: r.channel,
                channelOther: r.channel_other,
              })}{" "}
              · {r.reference_number} · {officeMoney(r.amount_minor)}
            </p>
          ))}
          {!a.facts.remittances.length && <p>No cash remittances linked</p>}
        </section>
      )}
      <a
        className={`${button} w-fit`}
        href={`/api/v1/truck-weeks/audit?id=${a.weekId}&format=print`}
        target="_blank"
        rel="noreferrer"
      >
        Print weekly check
      </a>
      {a.canClose && !a.locked && (
        <button
          className={`${button} bg-accent text-accent-foreground`}
          disabled={busy || !a.check || !a.cashReceipt}
          onClick={() => void act("close")}
        >
          Close week
        </button>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </section>
  );
}
export function OfficeWeek({
  week,
  canLoad,
  canApprove,
}: {
  week: TruckWeek;
  canLoad: boolean;
  canApprove: boolean;
}) {
  const [day, setDay] = useState(() => manilaDay(Date.now()) ?? week.weekStart);
  const q = useApi<OfficeDay>(
    ["truck-weeks", "day", week.id, day],
    `/api/v1/truck-weeks/day?id=${week.id}&day=${day}`,
  );
  return (
    <div className="grid min-w-0 gap-5" aria-label="Van week">
      <h2 className="text-lg font-semibold">
        {week.seller} · {week.requestFacts?.vehicle}
      </h2>
      <LoadingForm
        key={week.updatedAt}
        week={week}
        canManage={canLoad}
        canApprove={canApprove}
      />
      {week.lines.some((l) => l.expectedLeftBase < 0) && (
        <Notice
          tone="warning"
          title="Some products were sold more than was loaded."
          meta={week.lines
            .filter((l) => l.expectedLeftBase < 0)
            .map((l) => (
              <p key={l.productId}>
                {l.name} · {expectedLeftText(l.expectedLeftBase)}
              </p>
            ))}
        />
      )}
      <details>
        <summary className="cursor-pointer text-sm">Reports</summary>
        <div className="mt-3 flex flex-wrap gap-2">
          {(
            [
              ["request", "Stock request"],
              ["loading", "Actual stock served"],
              ["count", "Saturday count"],
              ["cashier", "Cashier report"],
            ] as const
          ).map(([report, label]) => (
            <a
              key={report}
              className={button}
              href={`/api/v1/truck-weeks?id=${week.id}&format=print&report=${report}`}
              target="_blank"
              rel="noreferrer"
            >
              {label}
            </a>
          ))}
        </div>
        <p className="mt-2 text-sm">
          Stock value {stockMoney(week.cashier?.amountMinor)} · not cash due
        </p>
      </details>
      <FormField label="Visit date">
        <input
          aria-label="Visit date"
          type="date"
          value={day}
          onChange={(e) => setDay(e.target.value)}
        />
      </FormField>
      {q.error ? (
        <Notice tone="danger" title={q.error.userMessage} />
      ) : q.data ? (
        <DayVisits data={q.data} />
      ) : (
        <p>Loading visits…</p>
      )}
      <OfficeAudit weekId={week.id} />
    </div>
  );
}
