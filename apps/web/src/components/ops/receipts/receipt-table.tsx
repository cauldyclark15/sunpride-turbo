"use client";
import { apiFetch } from "../../../lib/api";
import { formatDateTime } from "../../../lib/format";
import { collectTablePages } from "../../list-page/table-model";
import { fact } from "../../list-page/record-table";
import { money } from "../../orders/model";
import type { ReceiptRow } from "./receipt-types";
export const privilegeWords = (type: string | null) =>
  ({
    senior: "Senior citizen",
    pwd: "PWD",
    solo_parent: "Solo parent",
    athlete: "Athlete",
    uniformed: "Uniformed",
  })[type ?? ""] ??
  type ??
  "None";
export const receiptColumns = [
  {
    ...fact<ReceiptRow>("number", "Number", (r) => r.documentNumber),
    primary: true,
  },
  fact<ReceiptRow>("name", "Buyer", (r) => r.buyerName ?? "No buyer name"),
  fact<ReceiptRow>("status", "Status", (r) => (r.voided ? "Voided" : "Valid")),
  fact<ReceiptRow>("area", "Area", (r) => r.areaName ?? "Not set"),
  fact<ReceiptRow>("person", "Seller", (r) => r.sellerName ?? "Not set"),
  fact<ReceiptRow>(
    "date",
    "Issued on",
    (r) => formatDateTime(r.issuedAt),
    (r) => r.issuedAt,
  ),
  fact<ReceiptRow>(
    "amount",
    "Amount",
    (r) => money(r.totalDueMinor == null ? null : Number(r.totalDueMinor)),
    (r) => (r.totalDueMinor == null ? null : Number(r.totalDueMinor)),
  ),
  fact<ReceiptRow>("privilege", "Discount", (r) =>
    privilegeWords(r.privilegeType),
  ),
  fact<ReceiptRow>(
    "copies",
    "Reprints",
    (r) => String(r.reprints),
    (r) => r.reprints,
  ),
  fact<ReceiptRow>("next", "Next step", (r) =>
    r.voided ? "View voided receipt" : "View or reprint receipt",
  ),
];
export async function readReceipts(signal?: AbortSignal) {
  return collectTablePages(
    async (cursor) => {
      const p = await apiFetch<{
        receipts: ReceiptRow[];
        nextCursor?: string | null;
        hasMore: boolean;
      }>("/api/v1/fiscal/receipts", { query: { cursor, limit: 200 }, signal });
      if (p.hasMore && !p.nextCursor)
        throw new Error("Could not read every receipt. Try again.");
      return { rows: p.receipts, next: p.nextCursor ?? null };
    },
    (r) => r.id,
    signal,
  );
}
