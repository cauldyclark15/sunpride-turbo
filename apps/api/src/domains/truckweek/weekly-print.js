import { invalid } from "../../core/errors.js";
import { printStockRequest } from "./request-print.js";
import {
  html,
  quantity,
  money,
  paymentName,
  difference,
  sapNumber,
} from "./display.js";

/** @param {string[]} headings @param {any[][]} rows */
function table(headings, rows) {
  return `<div class="table"><table><thead><tr>${headings.map((v) => `<th>${html(v)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${html(v)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${headings.length}">No products recorded</td></tr>`}</tbody></table></div>`;
}
/** Signed payment details and the authorized cash receipt projection. @param {any} a */
export function cashSummary(a) {
  const f = a?.facts ?? a?.basis;
  // readAudit already prefers the frozen office receipt and retains older weeks' receipts.
  const receipt = a?.cashReceipt ?? f?.cashReceipt;
  return `<h2>Cash</h2><p>Cash sales + collections − refunds</p><dl><div><dt>Expected cash</dt><dd>${html(money(f?.cashMinor))}</dd></div><div><dt>Cash received</dt><dd>${html(money(receipt?.receivedMinor))}</dd></div><div><dt>Cash difference</dt><dd>${html(receipt ? money(String(BigInt(receipt.receivedMinor) - BigInt(receipt.expectedMinor))) : "Not received")}</dd></div></dl>${receipt ? `<p>Received by: ${html(receipt.receivedBy)}${receipt.note ? ` · ${html(receipt.note)}` : ""}</p>` : ""}<h3>Cash remittances</h3>${
    f?.remittances?.length
      ? table(
          ["Payment method", "Reference", "Amount"],
          f.remittances.map((/** @type {any} */ r) => [
            paymentName(r.channel, r.channel_other),
            r.reference_number,
            money(r.amount_minor),
          ]),
        )
      : `<p>${f?.remittances ? "No cash remittances linked" : "Remittance details not recorded"}</p>`
  }`;
}

/** Authorized persisted projection only. No scripts, external assets or caller markup.
 * @param {any} d @param {string} kind */
export function printReport(d, kind) {
  if (!["request", "loading", "count", "cashier"].includes(kind))
    throw invalid("Choose a stock report.");
  if (kind === "request") {
    if (!d.requestFacts) throw invalid("Prepare the stock request first.");
    return printStockRequest(d);
  }
  const title = {
    loading: "Actual stock served",
    count: "Saturday count sheet",
    cashier: "Cashier stock reconciliation",
  }[kind];
  const f = d.requestFacts;
  const audit = d.audit;
  const facts = audit?.facts ?? audit?.basis;
  let body = "";
  if (kind === "loading") {
    body =
      `<p>Compare the approved stock with the actual load. The salesman confirmation is recorded separately.</p>` +
      table(
        [
          "Product",
          "Asked",
          "Approved",
          "Actual loaded",
          "Load difference",
          "Salesman confirmed",
          "Loaded by",
        ],
        d.lines
          .filter((/** @type {any} */ l) => !l.notLoaded)
          .map((/** @type {any} */ l) => {
            const loaded = d.loading?.lines.find(
              (/** @type {any} */ a) => a.productId === l.productId,
            );
            const approved = loaded?.approvedBase ?? l.approvedBase;
            const actual = loaded
              ? loaded.loadedBase
              : d.loading
                ? null
                : l.servedBase;
            return [
              `${l.code} · ${l.name}`,
              quantity(l.requestedBase, l),
              approved == null ? "Not approved" : quantity(approved, l),
              actual == null ? "Not loaded" : quantity(actual, l),
              actual == null
                ? "Not loaded"
                : approved == null
                  ? "Not approved"
                  : actual === approved
                    ? "As approved"
                    : `${quantity(Math.abs(actual - approved), l)} ${actual < approved ? "less" : "more"}`,
              loaded?.confirmedBase == null
                ? "Waiting"
                : quantity(loaded.confirmedBase, l),
              loaded?.checker ?? "Not recorded",
            ];
          }),
      );
  } else if (kind === "count") {
    body =
      `<p>Compare the salesman and checker counts with the stock that should be left. Missing and extra stock are shown separately.</p>` +
      table(
        [
          "Product",
          "Loaded",
          "Sold after returns",
          "Should be left",
          "Salesman count",
          "Checker count",
          "Difference",
          "Reason / note",
        ],
        (facts?.lines ?? d.lines).map((/** @type {any} */ l) => {
          const loaded = l.loadedBase ?? l.servedBase;
          const expected = loaded + (l.carriedBase ?? 0) - l.soldBase;
          const counted = facts ? l.checkerBase : l.countedBase;
          return [
            `${l.code} · ${l.name}`,
            quantity(loaded, l),
            quantity(l.soldBase, l),
            quantity(expected, l),
            quantity(facts ? l.salesmanBase : l.countedBase, l),
            quantity(counted, l),
            difference(counted == null ? null : expected - counted, l),
            l.reason ||
              [l.reasonName, l.note].filter(Boolean).join(" · ") ||
              "Not provided",
          ];
        }),
      ) +
      `<p>Checker: ${html(facts?.checker ?? "Not recorded")}</p>`;
  } else {
    body =
      cashSummary(audit) +
      `<h2>Stock value</h2><p>Loaded stock + carried stock − salesman count = stock to account for. This stock value is not cash due or a receipt for money.</p>` +
      table(
        [
          "Product",
          "Loaded",
          "Carried stock",
          "Salesman count",
          "Stock to account for",
          "Price per unit",
          "Stock value",
        ],
        d.lines.map((/** @type {any} */ l) => [
          `${l.code} · ${l.name}`,
          quantity(l.servedBase, l),
          quantity(l.carriedBase ?? 0, l),
          quantity(l.countedBase, l),
          quantity(l.accountableBase, l),
          money(l.unitPriceMinor),
          money(l.accountableMinor),
        ]),
      ) +
      `<p>Stock value total: <strong>${html(money(d.cashier?.amountMinor))}</strong><br>Sales invoices (cancelled invoices excluded): ${html(money(d.pos?.invoicesMinor))}<br>Recorded refunds: ${html(money(d.pos?.refundsMinor))}</p><p>Credit sales, discounts, refunds and remittances are separate from stock value. Missing prices or counts mean the total is unavailable. ${d.lines.some((/** @type {any} */ l) => l.priceSource === "sap_sample") ? "SAMPLE PRICES — not client pricing." : ""}</p>`;
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${html(title)}</title><style>
  body{font:13px Arial,sans-serif;margin:28px;color:#181818}h1{font-size:25px}h2{font-size:18px;margin-top:26px}h3{font-size:15px}h2,h3,h2+p{break-after:avoid}p{line-height:1.6}.meta{border-block:1px solid #aaa;padding:12px 0}.table{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:12px}th,td{padding:10px 8px;border-bottom:1px solid #ccc;text-align:right;vertical-align:top}th:first-child,td:first-child,th:last-child,td:last-child{text-align:left}thead{display:table-header-group}tr{break-inside:avoid}dl{display:flex;flex-wrap:wrap;gap:36px}dt{font-size:12px;color:#555}dd{margin:6px 0;font-size:20px;font-weight:bold}.foot{font-size:11px;color:#555;margin-top:24px}@page{size:A4 landscape;margin:12mm}@media print{body{margin:0}.table{overflow:visible}}
  </style></head><body><h1>${html(title)}</h1><p class="meta">${html(d.seller)} · Week of ${html(d.weekStart)} · ${html(d.status === "reviewed" ? "Checked and closed" : d.status === "counted" ? "Counted" : "Open")}<br>Truck: ${html(f?.vehicle)} · ${html(f?.plate)} · Issuing depot: ${html(f?.depot)}<br>Stock transfer number: ${html(d.stockTransferNumber ?? "Not provided")}<br>SAP SO number: ${html(sapNumber(d))}<br>Included trips: ${html(f?.trips?.map((/** @type {any} */ t) => t.number).join(", ") || "None linked")}</p><p>${d.loading ? `Loading record: ${html(d.loading.number)}. Actual loads are recorded separately.` : "This report does not move stock. Record loading and returns separately."} ${d.status === "reviewed" ? "Closed copy; the saved figures are kept." : "Working copy; figures can still change."}</p>${body}<p class="foot">Office note: ${html(d.reviewNote || "Not provided")}</p></body></html>`;
}
