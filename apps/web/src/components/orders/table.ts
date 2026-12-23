import { apiFetch } from "../../lib/api";
import { collectTablePages } from "../list-page/table-model";
import {
  creditLabel,
  money,
  stage,
  type OrderPage,
  type OrderRow,
} from "./model";
import { formatDate } from "../../lib/format";
import type { ListColumn } from "../list-page/list-page";
import { fact } from "../list-page/record-table";

export const orderNextStep = (row: OrderRow) =>
  row.totalCentavos === null
    ? "Set prices"
    : row.status === "pending_approval"
      ? "Review approval"
      : row.creditStatus === "over"
        ? "Review credit"
        : row.status === "draft"
          ? "Complete order"
          : row.status === "rejected"
            ? "Review reason"
            : row.status === "approved"
              ? "Arrange fulfilment"
              : "View history";
export const orderColumns: ListColumn<OrderRow>[] = [
  {
    key: "order",
    label: "Order",
    primary: true,
    render: (r) => r.orderNumber,
    text: (r) => r.orderNumber,
  },
  {
    key: "customer",
    label: "Customer",
    render: (r) => r.customerName,
    text: (r) => r.customerName,
  },
  {
    key: "code",
    label: "Customer Code",
    render: (r) => r.customerCode,
    text: (r) => r.customerCode,
  },
  {
    key: "status",
    label: "Status",
    render: (r) => stage(r.status),
    text: (r) => stage(r.status),
  },
  {
    key: "person",
    label: "Salesperson",
    render: (r) => r.salespersonName,
    text: (r) => r.salespersonName,
  },
  {
    key: "territory",
    label: "Territory",
    render: (r) => r.territoryName || "Not set",
    text: (r) => r.territoryName || "Not set",
  },
  {
    key: "channel",
    label: "Channel",
    render: (r) => r.channel || "Not set",
    text: (r) => r.channel || "Not set",
  },
  {
    key: "amount",
    label: "Amount",
    render: (r) => money(r.totalCentavos),
    text: (r) => money(r.totalCentavos),
    sortValue: (r) => r.totalCentavos,
    align: "right",
  },
  {
    key: "date",
    label: "Order date",
    render: (r) => formatDate(r.serviceDate),
    text: (r) => formatDate(r.serviceDate),
    sortValue: (r) => r.serviceDate,
  },
  {
    key: "credit",
    label: "Credit",
    render: (r) => creditLabel(r.creditStatus),
    text: (r) => creditLabel(r.creditStatus),
  },
  {
    key: "next",
    label: "Next step",
    render: orderNextStep,
    text: orderNextStep,
  },
  fact<OrderRow>("branch", "Branch", (r) => r.branchName ?? "Not set"),
  fact<OrderRow>(
    "items",
    "Items",
    (r) => (r.itemCount == null ? "Unknown" : String(r.itemCount)),
    (r) => r.itemCount,
  ),
  fact<OrderRow>(
    "reason",
    "Reason",
    (r) =>
      r.reason ||
      (r.totalCentavos == null
        ? "Prices missing"
        : r.status === "pending_approval"
          ? "Waiting for approval"
          : "None"),
  ),
];

/** Same scoped reader for screen and files. No CSV endpoint's single-page shortcut. */
export async function readOrderTable(
  query: Record<string, string>,
  signal?: AbortSignal,
) {
  let first: OrderPage | undefined;
  const rows = await collectTablePages(
    async (cursor) => {
      const page = await apiFetch<OrderPage>("/api/v1/orders/list", {
        query: { ...query, cursor, limit: 100 },
        signal,
      });
      first ??= page;
      if (page.summary.count !== first.summary.count)
        throw new Error("The order list changed. Try again.");
      return { rows: page.rows, next: page.next };
    },
    (row) => row.id,
    signal,
  );
  if (!first || rows.length !== first.summary.count)
    throw new Error("The order list changed. Try again.");
  return { ...first, rows, next: null };
}
