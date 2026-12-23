"use client";
import { formatDateTime } from "../../lib/format";
import { useState } from "react";
import { SetupRecords, type SetupFact } from "../list-page/setup-records";
const object = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const money = (v: unknown) =>
  /^\d{1,13}$/.test(String(v))
    ? new Intl.NumberFormat("en-PH", {
        style: "currency",
        currency: "PHP",
      }).format(Number(v) / 100)
    : "Not recorded";
function units(q: unknown, s: unknown) {
  try {
    const qty = BigInt(String(q)),
      scale = BigInt(String(s));
    if (qty < 0n || scale <= 0n) return "Not recorded";
    const whole = qty / scale;
    let rem = qty % scale,
      tail = "";
    for (let i = 0; i < 6 && rem; i++) {
      rem *= 10n;
      tail += String(rem / scale);
      rem %= scale;
    }
    return rem ? `${qty}/${scale}` : String(whole) + (tail ? "." + tail : "");
  } catch {
    return "Not recorded";
  }
}
type Line = Record<string, unknown> & { index: number };
const lineRows = (value: unknown): Line[] => {
  const lines = object(value).lines;
  return Array.isArray(lines)
    ? lines.map((line, index) => ({ ...object(line), index }))
    : [];
};
function OverrideLines({
  value,
  load,
}: {
  value: unknown;
  load?: (signal: AbortSignal) => Promise<unknown>;
}) {
  const f = object(value),
    stock = f.kind === "stock",
    commercial = f.kind === "commercial_discount";
  const amount = (label: string, key: string): SetupFact<Line> => [
    label,
    (l) => money(l[key]),
    false,
    (l) => (l[key] == null ? null : String(l[key])),
  ];
  const facts: SetupFact<Line>[] = [
    ["Product", (l) => String(l.productName ?? "Product")],
    ["Code", (l) => String(l.productCode ?? "")],
    ...(stock
      ? ([
          ["Stock location", (l: Line) => String(l.locationName ?? ""), true],
          [
            "Before",
            (l: Line) => units(l.expectedBase, l.quantityScale),
            false,
            (l: Line) => Number(l.expectedBase) / Number(l.quantityScale),
          ],
          [
            "Proposed",
            (l: Line) => units(l.countedBase, l.quantityScale),
            false,
            (l: Line) => Number(l.countedBase) / Number(l.quantityScale),
          ],
        ] as SetupFact<Line>[])
      : [
          [
            "Quantity",
            (l: Line) =>
              commercial
                ? String(l.quantity ?? "")
                : units(l.quantityBase, l.quantityScale),
            false,
            (l: Line) =>
              commercial
                ? Number(l.quantity)
                : Number(l.quantityBase) / Number(l.quantityScale),
          ] as SetupFact<Line>,
        ]),
    ["Unit", (l) => String(l.uomCode ?? l.uom ?? ""), true],
    ...(stock
      ? [amount("Value for approval", "valueMinor")]
      : commercial
        ? [
            amount("Unit price", "unitPriceCentavos"),
            amount("Net line value", "totalCentavos"),
          ]
        : [
            ...(f.kind === "price"
              ? [
                  amount(
                    "Original governed unit price",
                    "originalUnitPriceMinor",
                  ),
                ]
              : []),
            amount("Unit price", "unitPriceMinor"),
            amount("Before", "grossMinor"),
            amount("Reduction", "discountMinor"),
            amount("After", "totalMinor"),
          ]),
    ["Next step", () => "Review proposed facts"],
  ];
  return (
    <SetupRecords
      id={`override-${String(f.kind)}-lines`}
      noun="Proposed lines"
      rows={lineRows(value)}
      rowKey={(l) => String(l.index)}
      facts={facts}
      load={async (signal) => {
        if (!load) throw new Error("Refresh the request before downloading.");
        const fresh = await load(signal);
        if (object(fresh).kind !== f.kind)
          throw new Error("The request changed. Refresh it.");
        return lineRows(fresh);
      }}
    />
  );
}
/** F-110/F-124: exact proposed line reductions, not opaque identifiers. */
export function OverrideFacts({
  value,
  load,
}: {
  value: unknown;
  load?: (signal: AbortSignal) => Promise<unknown>;
}) {
  const f = object(value);
  if (f.kind === "commercial_discount")
    return (
      <section className="space-y-2 text-sm">
        <p>
          {String(f.sourceNumber)} · {String(f.customerCode)}
        </p>
        <p>
          Published original {money(f.subtotalCentavos)} · final{" "}
          {money(f.totalCentavos)} · governed free-goods value{" "}
          {money(f.giftValueCentavos)}
        </p>
        <p>Finance checks this quotation; the base price stays unchanged.</p>
        <OverrideLines value={value} load={load} />
      </section>
    );
  if (f.kind === "sap_credit_exception")
    return (
      <section className="grid gap-2 text-sm">
        <p>
          One-document SAP credit exception ·{" "}
          {String(f.customerName ?? f.customerCode)}
        </p>
        <p>
          Requested amount {money(f.amountCentavos)} · account limit{" "}
          {money(f.limitCentavos)}
        </p>
        <p>
          SAP exposure at request {money(f.exposureCentavos)} · projected{" "}
          {money(f.projectedExposureCentavos)}
        </p>
        <p>
          Source {f.source === "sample" ? "SAMPLE mock SAP" : "SAP"} ·{" "}
          {Number.isFinite(Number(f.checkedAt))
            ? formatDateTime(Number(f.checkedAt))
            : "Check time unavailable"}
        </p>
        <p>Reason: {String(f.reason)}</p>
        <p>
          Finance approval alone does not permit this document. SAP must
          separately acknowledge the exception; its ordinary account limit
          remains unchanged.
        </p>
      </section>
    );
  if (f.version === 4 && f.kind === "stock" && Array.isArray(f.lines))
    return (
      <section className="overflow-x-auto">
        <p>
          {String(f.sourceNumber ?? "Stock correction")} · conservative current
          stock valuation for authority only
        </p>
        <OverrideLines value={value} load={load} />
        <p>
          Value for approval: {money(f.totalMinor)} · Stock document unchanged
        </p>
      </section>
    );
  if (![2, 3].includes(Number(f.version)) || !Array.isArray(f.lines))
    return (
      <p className="text-xs text-muted-foreground">
        Older request format. Check the source transaction in audit history
        before deciding.
      </p>
    );
  return (
    <div className="overflow-x-auto">
      {f.version === 3 && (
        <p>
          Requested {String(f.kind)} exception. Credit approval does not change
          SAP’s limit or replace its live reservation.
        </p>
      )}
      <OverrideLines value={value} load={load} />
      <p className="mt-2">
        Proposed cart total: {money(f.totalMinor)}. A changed product, quantity,
        price, reduction or reason needs a fresh matching approval.
      </p>
    </div>
  );
}
/** This certificate contains no login token or private key; it authorizes only the reviewed request. */
export function ApprovalGrant({ grant }: { grant: string }) {
  const [message, setMessage] = useState("");
  return (
    <section className="grid gap-2 rounded-xl border border-border p-4 text-sm">
      <h3>Exact-cart offline approval</h3>
      <p>
        Only the requester can use this code. They can also select Check
        approval on the phone while online. It expires with this request and the
        server rechecks authority on upload.
      </p>
      <label>
        Approval code
        <textarea
          readOnly
          value={grant}
          onFocus={(e) => e.currentTarget.select()}
          rows={3}
          className="mt-1 w-full rounded border border-border p-2 text-xs"
        />
      </label>
      <button
        type="button"
        className="w-fit rounded border border-border px-3 py-2"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(grant);
            setMessage("Copied. Share only with the requester.");
          } catch {
            setMessage("Select the code and copy it using your browser.");
          }
        }}
      >
        Copy approval code
      </button>
      <p aria-live="polite">{message}</p>
    </section>
  );
}
