"use client";

import type { ReactNode } from "react";
import { apiFetch } from "../../lib/api";
import { collectTablePages } from "../list-page/table-model";
import {
  RecordsTable,
  fact,
  dateFact,
  type RecordColumn,
} from "../list-page/records-table";
import { readPartner } from "./table-columns";
import type { Order, Health, HealthRow, PartnerDocument } from "./types";
import { money, words } from "./kit";

export function readPartnerOrders(id: string, signal: AbortSignal) {
  return collectTablePages(
    async (after) =>
      apiFetch<{ rows: Order[]; next: string | null }>(
        "/api/v1/distributors/orders",
        { query: { distributorId: id, after }, signal },
      ),
    (r) => r.id,
    signal,
  );
}
export const partnerOrderColumns: RecordColumn<Order>[] = [
  fact("number", "Order", (r) => r.order_number, { primary: true }),
  fact("po", "Your PO", (r) => r.customer_po_number),
  fact("amount", "Amount", (r) => r.total_centavos, {
    text: (r) => money(r.total_centavos),
    render: (r) => money(r.total_centavos),
  }),
  fact("status", "Status", (r) => words(r.status), { filter: "select" }),
  dateFact("delivery", "Promised delivery", (r) => r.promised_delivery_date),
  dateFact("acknowledged", "Acknowledged", (r) => r.acknowledged_at),
  fact(
    "next",
    "Next step",
    (r) =>
      r.acknowledged_at ? "Follow delivery" : "Awaiting SAP acknowledgement",
    { filter: "select" },
  ),
];
export function PartnerOrdersTable({
  id,
  rows,
}: {
  id: string;
  rows: Order[];
}) {
  return (
    <RecordsTable
      id="partner-orders"
      scope={id}
      noun={{ one: "order", many: "orders" }}
      rows={rows}
      columns={partnerOrderColumns}
      rowKey={(r) => r.id}
      load={(signal) => readPartnerOrders(id, signal)}
    />
  );
}
export const healthColumns: RecordColumn<HealthRow>[] = [
  fact("name", "Product", (r) => r.name, { primary: true }),
  fact("code", "Code", (r) => r.code),
  fact("status", "Status", (r) => words(r.status), { filter: "select" }),
  fact("stock", "Declared stock", (r) => r.onHandBase, {
    text: (r) =>
      r.onHand
        ? `${r.onHand.cases} cases + ${r.onHand.pieces} pieces`
        : "Unknown",
    render: (r) =>
      r.onHand
        ? `${r.onHand.cases} cases + ${r.onHand.pieces} pieces`
        : "Unknown",
  }),
  fact("days", "Days of inventory", (r) => r.daysOfInventory, {
    text: (r) => r.daysOfInventory?.toFixed(1) ?? "Unknown",
    render: (r) => r.daysOfInventory?.toFixed(1) ?? "Unknown",
  }),
  fact("minimum", "Target days: minimum", (r) => r.targetDays.min),
  fact("maximum", "Target days: maximum", (r) => r.targetDays.max),
  fact("near", "Near expiry (pieces)", (r) => r.nearExpiryBase),
  fact("expired", "Expired (pieces)", (r) => r.expiredBase),
  fact("next", "Next step", (r) => r.nextAction, { filter: "select" }),
];
export function PartnerHealthTable({ id, data }: { id: string; data: Health }) {
  return (
    <RecordsTable
      id="partner-stock-health"
      scope={id}
      noun={{ one: "product", many: "products" }}
      rows={data.rows}
      columns={healthColumns}
      rowKey={(r) => r.productId}
      load={async (signal) =>
        (await readPartner<Health>(id, "stock-health", signal)).rows
      }
      record={(row) => (
        <RecordsTable<HealthRow["locations"][number]>
          id="partner-stock-batches"
          scope={id + row.productId}
          noun={{ one: "batch", many: "batches" }}
          rows={row.locations}
          rowKey={(r) => `${r.locationId}:${r.batch}:${r.expiry ?? ""}`}
          columns={[
            fact("location", "Location", (r) => r.locationName, {
              primary: true,
              filter: "select",
            }),
            fact("batch", "Batch", (r) => r.batch),
            dateFact("expiry", "Expiry", (r) => r.expiry),
            fact("quantity", "Pieces", (r) => r.quantityBase),
          ]}
          load={async (signal) => {
            const fresh = (
              await readPartner<Health>(id, "stock-health", signal)
            ).rows.find((r) => r.productId === row.productId);
            if (!fresh)
              throw new Error(
                "Stock changed. Reopen the product and try again.",
              );
            return fresh.locations;
          }}
        />
      )}
    />
  );
}
export type DocumentReceipt = {
  id: string;
  document_id: string;
  name: string;
  created_at: string;
};
export type DocumentList = {
  rows: PartnerDocument[];
  receipts: DocumentReceipt[];
};
export const documentColumns: RecordColumn<PartnerDocument>[] = [
  fact("title", "Document", (r) => r.title, { primary: true }),
  fact("kind", "Type", (r) => words(r.kind), { filter: "select" }),
  fact("version", "Version", (r) => r.version),
  fact(
    "status",
    "Status",
    (r) => (r.published ? "Published" : "Not published"),
    { filter: "select" },
  ),
  fact("receipt", "Receipt", (r) => (r.read ? "Read" : "Unread"), {
    filter: "select",
  }),
  dateFact("created", "Added", (r) => r.created_at),
  fact("next", "Next step", (r) =>
    r.read ? "Recorded" : "Read and confirm document",
  ),
];
export function PartnerDocumentsTable({
  id,
  data,
  rowEnd,
}: {
  id: string;
  data: DocumentList;
  rowEnd: (row: PartnerDocument) => ReactNode;
}) {
  return (
    <RecordsTable
      id="partner-documents"
      scope={id}
      noun={{ one: "document", many: "documents" }}
      rows={data.rows}
      columns={documentColumns}
      rowKey={(r) => r.id}
      rowEnd={rowEnd}
      load={async (signal) =>
        (await readPartner<DocumentList>(id, "documents", signal)).rows
      }
    />
  );
}
export function PartnerDocumentReceipts({
  id,
  data,
}: {
  id: string;
  data: DocumentList;
}) {
  type Receipt = DocumentReceipt & { title: string; version: number | null };
  const rows = (d: DocumentList): Receipt[] =>
    d.receipts.map((r) => {
      const doc = d.rows.find((v) => v.id === r.document_id);
      return {
        ...r,
        title: doc?.title ?? "Document unavailable",
        version: doc?.version ?? null,
      };
    });
  return (
    <RecordsTable<Receipt>
      id="partner-document-receipts"
      scope={id}
      noun={{ one: "receipt", many: "receipts" }}
      rows={rows(data)}
      rowKey={(r) => r.id}
      columns={[
        fact("title", "Document", (r) => r.title, {
          primary: true,
          filter: "select",
        }),
        fact("version", "Version", (r) => r.version),
        fact("person", "Read by", (r) => r.name, { filter: "select" }),
        dateFact("date", "Read", (r) => r.created_at),
      ]}
      load={async (signal) =>
        rows(await readPartner<DocumentList>(id, "documents", signal))
      }
    />
  );
}
