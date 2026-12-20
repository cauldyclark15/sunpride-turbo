/** @param {any} v */
const html = (v) =>
  String(v ?? "—").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ] ?? c,
  );
/** Exact decimal units from persisted scaled integer quantities. @param {number} n @param {string} scale */
function quantity(n, scale = "1") {
  const q = BigInt(n),
    s = BigInt(scale);
  if (s === 1n) return String(q);
  // All scale values are integer powers of ten in the product contract; retain an exact fraction otherwise.
  if (!/^10*$/.test(scale)) return `${q}/${s}`;
  return `${q / s}.${String(q % s).padStart(scale.length - 1, "0")}`;
}
/** Single A4 request: additional and all carry-over categories, including carry-only products.
 * @param {any} d */
export function printStockRequest(d) {
  const f = d.requestFacts;
  const additional = d.lines.filter(
    (/** @type {any} */ l) => l.requestedBase > 0,
  );
  const leftovers = d.leftoverFacts?.lines ?? [];
  const pullout = f.pullout ?? [];
  const pullRows = pullout
    .map(
      (/** @type {any} */ l) =>
        `<tr><td>${html(l.code)}<br>${html(l.name)}</td><td>${html(l.uomCode)}</td><td>${html(quantity(l.quantityBase, l.quantityScale))}</td></tr>`,
    )
    .join("");
  const extraRows = additional
    .map((/** @type {any} */ l) => {
      const old = leftovers.find(
        (/** @type {any} */ p) => p.productId === l.productId,
      );
      return `<tr><td>${html(l.code)}<br>${html(l.name)}</td><td>${html(l.uom)}</td><td>${html(quantity(l.requestedBase, l.quantityScale))}</td><td>${l.approvedBase == null ? "—" : html(quantity(l.approvedBase, l.quantityScale))}</td><td>${html(quantity(l.servedBase, l.quantityScale))}</td><td>${l.countedBase == null ? "—" : html(quantity(l.countedBase, l.quantityScale))}</td><td>${html(quantity(old?.totalBase ?? 0, old?.quantityScale))}</td></tr>`;
    })
    .join("");
  const leftRows = leftovers
    .map(
      (/** @type {any} */ l) =>
        `<tr><td>${html(l.code)}<br>${html(l.name)}</td><td>${html(l.uom)}</td>${["unsold", "damaged", "expired", "customerReturns"].map((k) => `<td>${l.quantities ? html(quantity(l.quantities[k], l.quantityScale)) : "—"}</td>`).join("")}<td>${html(quantity(l.totalBase, l.quantityScale))}${l.quantities ? "" : " (unclassified)"}</td></tr>`,
    )
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Stock transfer request ${html(d.stockTransferNumber ?? "Draft")}</title><style>
  @page{size:A4 portrait;margin:14mm}*{box-sizing:border-box}body{font:12px Arial,sans-serif;color:#181818;margin:0 auto;padding:24px;max-width:794px}h1{font-size:23px;margin:0 0 8px}h2{font-size:15px;margin:24px 0 10px}p{line-height:1.6}.meta{display:grid;grid-template-columns:1fr 1fr;gap:4px 20px;border-top:2px solid #333;border-bottom:1px solid #aaa;padding:14px 0}.number{font-size:16px;margin-bottom:18px}table{border-collapse:collapse;width:100%;font-size:11px}th,td{border-bottom:1px solid #ccc;padding:9px 5px;text-align:right;vertical-align:top}th{font-weight:600}td:first-child,th:first-child,td:nth-child(2),th:nth-child(2){text-align:left}thead{display:table-header-group}tr{break-inside:avoid}.signatures{display:grid;grid-template-columns:1fr 1fr;gap:36px;margin-top:44px;break-inside:avoid}.signatures div{border-top:1px solid #333;padding-top:7px}.foot{font-size:10px;color:#555;margin-top:24px}@media print{body{padding:0;max-width:none}}
  </style></head><body><h1>Stock transfer request</h1><div class="number">${html(d.requestNumber ?? d.stockTransferNumber ?? "Draft — not yet approved")}</div><div class="meta"><span>Depot: ${html(f.depot)}</span><span>Date: ${html(d.weekStart)}</span><span>Salesman: ${html(d.seller)}</span><span>Van: ${html(f.vehicle)} · ${html(f.plate)}</span><span>Approver: ${html(d.requestApproval?.name)}</span><span>Encoder: ${html(d.encoderFacts?.name)}</span><span>SAP SO number: ${html(d.encoderFacts?.sapOrderReference || f.sapOrderReference || "Not entered")}</span><span>Status: ${html(d.requestStatus)}</span></div>
  <h2>Additional stock</h2><table><thead><tr><th>Product</th><th>Unit</th><th>Requested</th><th>Approved</th><th>Served</th><th>Counted</th><th>Leftover</th></tr></thead><tbody>${extraRows || '<tr><td colspan="7">No additional stock</td></tr>'}</tbody></table>
  <h2>Remaining stock to pull out</h2><table><thead><tr><th>Product</th><th>Unit</th><th>Quantity</th></tr></thead><tbody>${pullRows || '<tr><td colspan="3">None requested</td></tr>'}</tbody></table>${f.notes ? `<p>Notes: ${html(f.notes)}</p>` : ""}
  <h2>Leftover / carried over</h2><table><thead><tr><th>Product</th><th>Unit</th><th>Unsold</th><th>Damaged</th><th>Expired</th><th>Customer returns</th><th>Total</th></tr></thead><tbody>${leftRows || '<tr><td colspan="7">No earlier counted stock</td></tr>'}</tbody></table><p class="foot">${d.leftoverFacts?.countedAt ? `Last count: ${html(new Date(d.leftoverFacts.countedAt).toISOString().slice(0, 10))}. ` : ""}Leftover stock is separate from the new load. Damaged, expired and returned stock need checking.</p>
  <div class="signatures"><div>Requested by · Salesman<br>${html(d.seller)}</div><div>Approved by<br>${html(d.requestApproval?.name)}</div><div>Prepared by · Sales encoder<br>${html(d.encoderFacts?.name)}</div><div>Checked / received by<br>Name, signature and date</div></div><p class="foot">Quantity record only · Stock movements and receiving are recorded separately.</p></body></html>`;
}
