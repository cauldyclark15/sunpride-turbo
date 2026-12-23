import { quantity, money, paymentName } from "./display.js";
/** @param {any} v */
const escape = (v) =>
  String(v ?? "—").replace(
    /[&<>"']/g,
    (s) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        s
      ] ?? s,
  );
/** Normalized validated points only. @param {any} sign */
function pen(sign) {
  if (sign?.confirmedBy) return `<p>Confirmed by ${escape(sign.name)}</p>`;
  if (!sign?.strokes) return "<p>Not signed</p>";
  return `<svg viewBox="0 0 10000 10000" width="210" height="100" preserveAspectRatio="none" aria-label="Drawn signature">${sign.strokes.map((/** @type {number[][]} */ stroke) => `<polyline points="${stroke.map(([x, y]) => `${Number(x)},${Number(y)}`).join(" ")}" fill="none" stroke="#111" stroke-width="50"/>`).join("")}</svg>`;
}
/** Authorized audit projection, shared for printable locked and pre-lock copies. @param {any} a */
export function printAudit(a) {
  const f = a.facts ?? a.basis;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Weekly variance report</title><style>body{font:14px system-ui;color:#222;margin:28px}h1{font-size:26px;font-weight:600}table{width:100%;border-collapse:collapse}th,td{text-align:right;border-bottom:1px solid #ddd;padding:12px 8px}th:first-child,td:first-child{text-align:left}th{font-size:12px}section{display:flex;gap:32px;margin-top:28px;break-inside:avoid}section>div{flex:1;border-top:1px solid #ddd;padding-top:12px}small{color:#666}tr{break-inside:avoid}@page{size:landscape;margin:12mm}</style><h1>Weekly variance report</h1><p>${escape(f.seller)} · Week of ${escape(f.weekStart)} · ${escape(a.status)}</p><p>Loaded − net sold − returned to depot − remaining = variance</p><table><thead><tr>${["Product", "Unit", "Loaded", "Net sold", "Returned to depot", "Remaining", "Variance", "Salesman", "Checker", "Reason"].map((t) => `<th>${t}</th>`).join("")}</tr></thead><tbody>${f.lines.map((/** @type {any} */ l) => `<tr><td>${escape(l.name)}<br><small>${escape(l.code)}</small></td><td>${escape(l.uom)}</td>${["loadedBase", "soldBase", "returnedBase", "remainingBase", "varianceBase", "salesmanBase", "checkerBase"].map((k) => `<td>${escape(quantity(l[k], l))}</td>`).join("")}<td>${escape(l.reason)}</td></tr>`).join("")}</tbody></table><h2>Unload</h2><table><thead><tr><th>Product</th><th>Unsold</th><th>Damaged</th><th>Expired</th><th>Customer pickups</th><th>Empties</th><th>Warehouse receipt</th></tr></thead><tbody>${f.lines.map((/** @type {any} */ l) => `<tr><td>${escape(l.name)}</td>${["unsoldBase", "damagedBase", "expiredBase", "customerReturnsBase", "empties", "postedReturnedBase"].map((k) => `<td>${escape(k === "empties" ? (l[k] == null ? "Not counted" : `${l[k]} containers`) : quantity(l[k], l))}</td>`).join("")}</tr>`).join("")}</tbody></table><p>Customer pickups are separate custody, not subtracted from loaded stock again. Net sold already includes stock credited back to the van.</p><p>Cash: ${escape(money(f.cashMinor))} · ${(f.remittances ?? []).map((/** @type {any} */ r) => `${escape(paymentName(r.channel, r.channel_other))} · ${escape(r.reference_number)} · ${escape(money(r.amount_minor))}`).join("; ") || "Remittance not linked"}</p><section>${[
    ["Salesman", f.seller, f.salesmanSignature],
    ["Checker", f.checker, f.checkerSignature ?? a.check?.signature],
    ["Warehouse manager", f.manager, f.managerSignature],
  ]
    .map(
      ([label, name, sign]) =>
        `<div><strong>${escape(label)}</strong><br>${escape(name)}<br>${pen(sign)}</div>`,
    )
    .join(
      "",
    )}</section><p>${a.locked ? "Signed record · Locked" : "Not locked"}</p><small>${escape(a.contentHash ?? "")}</small>${a.amendments.map((/** @type {any} */ n) => `<p>Correction · ${escape(n.author)} · ${escape(n.note)}</p>`).join("")}</html>`;
}
