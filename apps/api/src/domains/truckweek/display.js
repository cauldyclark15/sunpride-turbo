/** Plain display only: never changes the persisted quantities or signed facts. */
/** @param {any} value */
export const html = (value) =>
  String(value ?? "—").replace(
    /[&<>"']/g,
    (s) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        s
      ] ?? s,
  );

/** Exact decimal from the product contract's power-of-ten scale. @param {number|string|null|undefined} n @param {string} [scale] */
export function quantityText(n, scale = "1") {
  if (n == null) return "Not counted";
  if (!/^10*$/.test(String(scale))) return "Unit needs review";
  const q = BigInt(n),
    s = BigInt(scale),
    absolute = q < 0n ? -q : q;
  const fraction = String(absolute % s)
    .padStart(String(scale).length - 1, "0")
    .replace(/0+$/, "");
  return `${q < 0n ? "−" : ""}${absolute / s}${fraction ? `.${fraction}` : ""}`;
}
/** @param {number|string|null|undefined} n @param {any} line */
export function quantity(n, line) {
  return n == null
    ? "Not counted"
    : `${quantityText(n, line.quantityScale ?? "1")} ${line.uom ?? ""}`.trim();
}
/** @param {number|string|null|undefined} minor */
export function money(minor) {
  if (minor == null) return "Unavailable";
  const n = BigInt(minor),
    absolute = n < 0n ? -n : n;
  return `${n < 0n ? "−" : ""}₱${(absolute / 100n).toLocaleString("en-PH")}.${String(absolute % 100n).padStart(2, "0")}`;
}
/** @param {string|null|undefined} code @param {string|null} [other] */
export function paymentName(code, other = null) {
  if (code === "other" && other?.trim()) return other.trim();
  return (
    /** @type {Record<string,string>} */ ({
      palawan: "Palawan Express",
      cebuana: "Cebuana Lhuillier",
      gcash: "GCash",
      bank_deposit: "Bank deposit",
      other: "Other",
      cash: "Cash",
    })[code ?? ""] ??
    (code
      ? code.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase())
      : "Not provided")
  );
}
/** Positive means missing, negative means extra. @param {number|null|undefined} n @param {any} line */
export function difference(n, line) {
  return n == null
    ? "Not counted"
    : n === 0
      ? "Balanced"
      : `${quantity(Math.abs(n), line)} ${n > 0 ? "missing" : "extra"}`;
}
/** Prefer the encoder's saved reference, not an unsaved input. @param {any} d */
export function sapNumber(d) {
  return (
    [d.encoderFacts?.sapOrderReference, d.requestFacts?.sapOrderReference]
      .find((v) => typeof v === "string" && v.trim())
      ?.trim() ?? "Not provided"
  );
}
