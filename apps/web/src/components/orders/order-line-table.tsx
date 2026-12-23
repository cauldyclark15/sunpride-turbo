"use client";
import { useEffect, useRef, useState } from "react";
import { apiFetch } from "../../lib/api";
import { RecordTable, fact } from "../list-page/record-table";
import { money, stage, type OrderDetail } from "./model";

type Line = OrderDetail["lines"][number] & {
  index: number;
  orderNumber: string;
  orderStatus: string;
  priceSource: string;
  priceList: string;
  priceListCode: string;
  taxBasis: string;
};
export function orderLineSource(order: OrderDetail, index: number) {
  const price = order.pricing?.lines[index];
  return (
    price?.sourceLabel ??
    (price?.source === "sample"
      ? "Sample approved price"
      : price?.source === "office"
        ? "Office channel price"
        : price?.source === "promotion"
          ? "Promotion free goods"
          : "Missing or ambiguous price")
  );
}
const project = (order: OrderDetail): Line[] =>
  order.lines.map((line, index) => ({
    ...line,
    index,
    orderNumber: order.orderNumber,
    orderStatus: stage(order.status),
    priceSource: orderLineSource(order, index),
    priceList: order.pricing?.lines[index]?.priceListName ?? "Not set",
    priceListCode: order.pricing?.lines[index]?.priceListCode ?? "Not set",
    taxBasis:
      order.pricing?.lines[index]?.vatBasis === "inclusive"
        ? "VAT included"
        : order.pricing?.lines[index]?.vatBasis === "exclusive"
          ? "Before VAT"
          : "Not recorded",
  }));
const columns = [
  { ...fact<Line>("name", "Product", (r) => r.description), primary: true },
  fact<Line>("code", "Code", (r) => r.productCode),
  fact<Line>("order", "Order", (r) => r.orderNumber),
  fact<Line>(
    "quantity",
    "Quantity",
    (r) => String(r.quantity),
    (r) => r.quantity,
  ),
  fact<Line>("unit", "Unit", (r) => r.uom),
  fact<Line>(
    "price",
    "Price",
    (r) => money(r.unitPriceCentavos),
    (r) => r.unitPriceCentavos,
  ),
  fact<Line>(
    "total",
    "Total",
    (r) => money(r.lineTotalCentavos),
    (r) => r.lineTotalCentavos,
  ),
  fact<Line>("source", "Price source", (r) => r.priceSource),
  fact<Line>("list", "Price list", (r) => r.priceList),
  fact<Line>("listCode", "Price list code", (r) => r.priceListCode),
  fact<Line>("vat", "VAT basis", (r) => r.taxBasis),
  fact<Line>("status", "Order status", (r) => r.orderStatus),
  fact<Line>("next", "Next step", (r) =>
    r.unitPriceCentavos == null ? "Set prices" : "Review line",
  ),
];

/** Inline line detail avoids putting a second modal over the order's existing modal. */
export function OrderLineTable({ order }: { order: OrderDetail }) {
  const [selected, setSelected] = useState<number | null>(null);
  const detail = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const rows = project(order),
    current = rows.find((r) => r.index === selected);
  useEffect(() => {
    if (selected !== null) {
      detail.current?.scrollIntoView({ block: "start" });
      detail.current?.focus({ preventScroll: true });
    }
  }, [selected]);
  return (
    <div className="grid min-w-0 gap-4">
      <RecordTable<Line>
        id="order-lines"
        scope={order.id}
        noun={{ one: "line", many: "lines" }}
        rows={rows}
        rowKey={(r) => `${r.index}:${r.productCode}`}
        columns={columns}
        onRow={(r) => {
          opener.current = document.activeElement as HTMLElement | null;
          setSelected(r.index);
        }}
        load={async (signal) =>
          project(
            await apiFetch<OrderDetail>("/api/v1/orders/detail", {
              query: { id: order.id },
              signal,
            }),
          )
        }
        filters={[
          { key: "unit", label: "Unit", value: (r) => r.uom },
          { key: "source", label: "Price source", value: (r) => r.priceSource },
          { key: "vat", label: "VAT basis", value: (r) => r.taxBasis },
        ]}
      />
      {current ? (
        <section
          ref={detail}
          tabIndex={-1}
          aria-label="Order line details"
          className="grid gap-3 rounded-xl border border-border p-4"
        >
          <div className="flex items-center justify-between gap-3">
            <h4 className="font-medium">{current.description}</h4>
            <button
              type="button"
              className="min-h-11 rounded-lg border border-border px-4"
              onClick={() => {
                setSelected(null);
                opener.current?.focus();
              }}
            >
              Close line
            </button>
          </div>
          <dl className="grid gap-3 sm:grid-cols-2">
            {columns.map((c) => (
              <div key={c.key} className="min-w-0 break-words">
                <dt className="text-sm text-muted">{c.label}</dt>
                <dd>{c.text!(current)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
    </div>
  );
}
