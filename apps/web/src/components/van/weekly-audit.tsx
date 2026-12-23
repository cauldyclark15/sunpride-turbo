"use client";

import { useState, type PointerEvent } from "react";
import { stockQuantity, stockMoney } from "./weekly-truck-stock-model";
import { channelLabel } from "../remittances/channels";
import { mutate, useApi } from "../../lib/api";

type Pen = { strokes: number[][][] };
type Signature = Pen | { confirmedBy: string; name: string; at: number };
type AuditLine = {
  productId: string;
  name: string;
  code: string;
  uom: string;
  quantityScale: string;
  loadedBase: number;
  soldBase: number;
  returnedBase: number;
  postedReturnedBase?: number;
  remainingBase: number;
  salesmanBase: number | null;
  checkerBase: number;
  varianceBase: number;
  reason: string;
  unsoldBase: number;
  damagedBase: number;
  expiredBase: number;
  customerReturnsBase: number;
  empties: number;
};
type Facts = {
  seller: string;
  weekStart: string;
  lines: AuditLine[];
  cashMinor: string;
  checker?: string;
  manager?: string;
  salesmanSignature?: Signature;
  checkerSignature?: Signature;
  managerSignature?: Signature;
  remittances?: {
    id: string;
    amount_minor: string;
    channel: string;
    channel_other: string | null;
    reference_number: string;
  }[];
};
export type WeekAudit = {
  weekId: string;
  locked: boolean;
  status: string;
  canLock: boolean;
  contentHash: string | null;
  facts: Facts | null;
  basis: Facts | null;
  check: { id: string; signature: Signature } | null;
  remittances: {
    id: string;
    amountMinor: string;
    channel: string;
    reference: string;
  }[];
  remittancesTruncated: boolean;
  amendments: { id: string; author: string; note: string }[];
};
const button =
  "rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50";
export function DrawnSignature({
  sign,
  label,
}: {
  sign?: Signature | null;
  label: string;
}) {
  return (
    <div>
      <p className="text-sm font-medium">{label}</p>
      {sign && "strokes" in sign ? (
        <svg
          viewBox="0 0 10000 10000"
          preserveAspectRatio="none"
          className="h-24 w-52"
          aria-label={`${label} signature`}
        >
          {sign.strokes.map((s, i) => (
            <polyline
              key={i}
              points={s.map((p) => p.join(",")).join(" ")}
              fill="none"
              stroke="currentColor"
              strokeWidth={50}
            />
          ))}
        </svg>
      ) : sign && "confirmedBy" in sign ? (
        <p className="text-sm text-muted">Confirmed by {sign.name}</p>
      ) : (
        <p className="text-sm text-muted">Not signed</p>
      )}
    </div>
  );
}
export function SignaturePad({
  onChange,
}: {
  onChange: (s: Pen | null) => void;
}) {
  const [strokes, setStrokes] = useState<number[][][]>([]);
  const point = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [
      Math.round(
        Math.max(0, Math.min(10000, ((e.clientX - r.left) / r.width) * 10000)),
      ),
      Math.round(
        Math.max(0, Math.min(10000, ((e.clientY - r.top) / r.height) * 10000)),
      ),
    ];
  };
  return (
    <div className="grid gap-2">
      <p className="text-sm">Warehouse manager signature</p>
      <svg
        viewBox="0 0 10000 10000"
        preserveAspectRatio="none"
        className="h-40 w-full touch-none rounded-lg border border-border bg-white text-black"
        aria-label="Sign here"
        onPointerDown={(e) => {
          if (strokes.length >= 30) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const next = [...strokes, [point(e)]];
          setStrokes(next);
          onChange(null);
        }}
        onPointerMove={(e) => {
          if (
            !e.currentTarget.hasPointerCapture(e.pointerId) ||
            !strokes.length ||
            strokes[strokes.length - 1]!.length >= 1000 ||
            strokes.flat().length >= 2000
          )
            return;
          const next = [
            ...strokes.slice(0, -1),
            [...strokes[strokes.length - 1]!, point(e)],
          ];
          setStrokes(next);
          onChange({ strokes: next.filter((s) => s.length >= 2) });
        }}
        onPointerUp={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            e.currentTarget.releasePointerCapture(e.pointerId);
        }}
      >
        {strokes.map((s, i) => (
          <polyline
            key={i}
            points={s.map((p) => p.join(",")).join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth={50}
          />
        ))}
      </svg>
      <button
        className={button}
        onClick={() => {
          setStrokes([]);
          onChange(null);
        }}
      >
        Clear signature
      </button>
    </div>
  );
}
/** All arithmetic is server-derived; no editable variance cells. */
export function VarianceFacts({ audit }: { audit: WeekAudit }) {
  const f = audit.facts ?? audit.basis;
  if (!f) return null;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="font-semibold">Weekly variance</h3>
        <span>{audit.status}</span>
      </div>
      <p className="text-sm text-muted">
        Loaded − net sold − returned − remaining = variance
      </p>
      <div
        className="overflow-x-auto"
        role="region"
        aria-label="Variance lines"
        tabIndex={0}
      >
        <table className="w-full min-w-[1000px] text-sm [&_td]:p-3 [&_th]:p-3 [&_td]:text-right [&_th]:text-right [&_td:first-child]:min-w-44 [&_th:first-child]:text-left">
          <thead>
            <tr>
              {[
                "Product",
                "Loaded",
                "Net sold",
                "Returned",
                "Remaining",
                "Variance",
                "Salesman",
                "Checker",
                "Reason",
              ].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {f.lines.map((l) => (
              <tr key={l.productId} className="border-t border-border">
                <td>
                  <span className="block text-left">{l.name}</span>
                  <small className="block text-left text-muted">
                    {l.code} · {l.uom}
                  </small>
                </td>
                {[
                  l.loadedBase,
                  l.soldBase,
                  l.returnedBase,
                  l.remainingBase,
                  l.varianceBase,
                  l.salesmanBase,
                  l.checkerBase,
                ].map((v, i) => (
                  <td key={i}>{stockQuantity(v, l)}</td>
                ))}
                <td>{l.reason || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details>
        <summary className="cursor-pointer text-sm">Unload split</summary>
        <div className="overflow-x-auto">
          <table className="w-full text-sm [&_td]:p-3 [&_th]:p-3">
            <thead>
              <tr>
                {[
                  "Product",
                  "Unsold",
                  "Damaged",
                  "Expired",
                  "Customer pickups",
                  "Empties",
                  "Warehouse receipt",
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {f.lines.map((l) => (
                <tr key={l.productId}>
                  <td>{l.name}</td>
                  {[
                    l.unsoldBase,
                    l.damagedBase,
                    l.expiredBase,
                    l.customerReturnsBase,
                    l.empties,
                    l.postedReturnedBase,
                  ].map((v, i) => (
                    <td key={i}>
                      {i === 4
                        ? `${v ?? "Not counted"} containers`
                        : stockQuantity(v, l)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      {audit.locked && (
        <section
          className="grid gap-2 text-sm"
          aria-label="Signed cash remittances"
        >
          <h4 className="font-medium">Cash remittance</h4>
          <p>Cash collected · {stockMoney(f.cashMinor)}</p>
          {f.remittances?.map((r) => (
            <p key={r.id}>
              {channelLabel({
                channel: r.channel,
                channelOther: r.channel_other,
              })}{" "}
              · {r.reference_number} · {stockMoney(r.amount_minor)}
            </p>
          ))}
          {!f.remittances && <p>Remittance details not recorded</p>}
          {f.remittances?.length === 0 && <p>No cash remittances linked</p>}
        </section>
      )}
      <div className="flex flex-wrap gap-8">
        <DrawnSignature
          sign={f.salesmanSignature}
          label={`Salesman · ${f.seller}`}
        />
        <DrawnSignature
          sign={f.checkerSignature ?? audit.check?.signature}
          label={`Checker · ${f.checker ?? "Waiting"}`}
        />
        <DrawnSignature
          sign={f.managerSignature}
          label={`Warehouse manager · ${f.manager ?? "Waiting"}`}
        />
      </div>
      <a
        className={`${button} w-fit`}
        href={`/api/v1/truck-weeks/audit?id=${audit.weekId}&format=print`}
        target="_blank"
        rel="noreferrer"
      >
        Print variance
      </a>
      {audit.locked && <p className="text-sm">Signed record · Locked</p>}
      {audit.amendments.map((n) => (
        <p key={n.id} className="text-sm">
          Correction · {n.author} · {n.note}
        </p>
      ))}
    </div>
  );
}
export function WeeklyAudit({ weekId }: { weekId: string }) {
  const q = useApi<WeekAudit>(
    ["truck-weeks", "audit", weekId],
    `/api/v1/truck-weeks/audit?id=${weekId}`,
  );
  if (q.error) return <p role="alert">{q.error.message}</p>;
  if (!q.data) return <p>Loading variance…</p>;
  const a = q.data;
  return (
    <AuditForm
      key={`${weekId}:${a.check?.id ?? "waiting"}:${a.locked}`}
      audit={a}
      weekId={weekId}
    />
  );
}

/** A signature belongs to this week and this exact checker count. */
function AuditForm({ audit: a, weekId }: { audit: WeekAudit; weekId: string }) {
  const [sign, setSign] = useState<Pen | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function save(kind: "lock" | "amend") {
    setBusy(true);
    setMessage("");
    try {
      await mutate(
        `/api/v1/truck-weeks/${kind}`,
        kind === "lock"
          ? {
              weekId,
              checkId: a.check?.id,
              signature: sign,
              remittanceIds: selected,
            }
          : { weekId, note },
        { idempotencyKey: crypto.randomUUID(), invalidate: [["truck-weeks"]] },
      );
      setMessage(kind === "lock" ? "Week locked" : "Correction saved");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="grid gap-4 border-t border-border pt-4"
      aria-label="Weekly audit"
    >
      <VarianceFacts audit={a} />
      {a.canLock && a.check && !a.locked && (
        <div className="grid gap-3">
          <h4 className="font-medium">Cash remittance</h4>
          <p className="text-sm">
            Cash collected ·{" "}
            {stockMoney(a.facts?.cashMinor ?? a.basis?.cashMinor)}
          </p>
          {a.remittances.map((r) => (
            <label className="flex gap-3 text-sm" key={r.id}>
              <input
                type="checkbox"
                checked={selected.includes(r.id)}
                onChange={(e) =>
                  setSelected(
                    e.target.checked
                      ? [...selected, r.id]
                      : selected.filter((id) => id !== r.id),
                  )
                }
              />
              {channelLabel(r)} · {r.reference} · {stockMoney(r.amountMinor)}
            </label>
          ))}
          {a.remittancesTruncated && (
            <p role="alert">
              More remittances exist. Ask Finance to narrow the list.
            </p>
          )}
          {!a.remittances.length && (
            <p className="text-sm">No confirmed remittances</p>
          )}
          <SignaturePad onChange={setSign} />
          <button
            className={`${button} w-fit`}
            disabled={busy || !sign}
            onClick={() => save("lock")}
          >
            Sign and lock
          </button>
        </div>
      )}
      {a.canLock && a.locked && (
        <div className="grid gap-2">
          <label htmlFor={`amend-${weekId}`}>Correction note</label>
          <input
            id={`amend-${weekId}`}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={500}
          />
          <button
            className={`${button} w-fit`}
            disabled={busy || !note.trim()}
            onClick={() => save("amend")}
          >
            Add correction
          </button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
