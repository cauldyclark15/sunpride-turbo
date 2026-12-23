"use client";
import { RecordTable, fact } from "../list-page/record-table";
import { readTableResult } from "../list-page/read-table";
import { formatDate } from "../../lib/format";
import { money } from "../orders/model";
import { manilaToday } from "../../lib/outside-calls";

export type Condition = {
  id: string;
  vatBasis: string;
  combination: "customer" | "price_list" | "general" | "plant";
  salesOrgCode: string;
  distributionChannelCode: string;
  outletId: string | null;
  customerCode?: string;
  customerName?: string;
  priceListCode: string | null;
  plantCode: string | null;
  productId: string;
  productCode?: string;
  productName?: string;
  uom: string;
  unitPriceCentavos: number;
  source: string;
  effectiveFrom: number;
  effectiveTo: number | null;
};
const level = (r: Condition) =>
  ({
    customer: "Customer",
    price_list: "Price list",
    general: "Material",
    plant: "Plant",
  })[r.combination];
const state = (r: Condition) => {
  const at = Date.parse(`${manilaToday()}T00:00:00+08:00`);
  return r.effectiveFrom > at
    ? "Scheduled"
    : r.effectiveTo != null && r.effectiveTo <= at
      ? "Inactive"
      : "Active";
};
export function readConditions<
  P extends { rows: Condition[]; next: string | null },
>(signal?: AbortSignal) {
  return readTableResult<P, Condition>(
    "/api/v1/pricing/conditions",
    {},
    (p) => p,
    (r) => r.id,
    signal,
  );
}
export const conditionColumns = [
  {
    ...fact<Condition>("product", "Product", (r) => r.productName ?? "Not set"),
    primary: true,
  },
  fact<Condition>("code", "Product code", (r) => r.productCode ?? "Not set"),
  fact<Condition>("level", "Level", level),
  fact<Condition>("customer", "Customer", (r) => r.customerName ?? "—"),
  fact<Condition>(
    "customerCode",
    "Customer code",
    (r) => r.customerCode ?? "—",
  ),
  fact<Condition>("list", "Price list", (r) => r.priceListCode ?? "—"),
  fact<Condition>("plant", "Plant", (r) => r.plantCode ?? "—"),
  fact<Condition>("org", "Sales organization", (r) => r.salesOrgCode),
  fact<Condition>("channel", "Channel", (r) => r.distributionChannelCode),
  fact<Condition>("unit", "Unit", (r) => r.uom),
  fact<Condition>(
    "price",
    "Price",
    (r) => money(r.unitPriceCentavos),
    (r) => r.unitPriceCentavos,
  ),
  fact<Condition>("vat", "VAT basis", (r) =>
    r.vatBasis === "exclusive" ? "Before VAT" : "VAT inclusive",
  ),
  fact<Condition>(
    "from",
    "Start date",
    (r) => formatDate(r.effectiveFrom),
    (r) => r.effectiveFrom,
  ),
  fact<Condition>(
    "to",
    "End date",
    (r) => (r.effectiveTo == null ? "No end date" : formatDate(r.effectiveTo)),
    (r) => r.effectiveTo,
  ),
  fact<Condition>("status", "Status", state),
  fact<Condition>("source", "Source", (r) =>
    r.source === "sample" ? "Sample data" : r.source,
  ),
  fact<Condition>("next", "Next step", (r) =>
    state(r) === "Inactive" ? "Review history" : "Review price",
  ),
];
export function ConditionTable({
  rows,
  canEdit,
  onEdit,
  onAdd,
}: {
  rows: Condition[];
  canEdit: boolean;
  onEdit: (r: Condition) => void;
  onAdd: () => void;
}) {
  return (
    <RecordTable
      id="conditions"
      noun={{ one: "price condition", many: "price conditions" }}
      rows={rows}
      columns={conditionColumns}
      rowKey={(r) => r.id}
      load={async (signal) => (await readConditions(signal)).rows}
      onAdd={canEdit ? onAdd : undefined}
      actions={
        canEdit
          ? (r) => (
              <button
                type="button"
                className="min-h-11 rounded-lg border border-border px-4 text-sm"
                onClick={() => onEdit(r)}
              >
                Edit
              </button>
            )
          : undefined
      }
      filters={[
        { key: "status", label: "Status", value: state },
        { key: "level", label: "Level", value: level },
        {
          key: "org",
          label: "Sales organization",
          value: (r) => r.salesOrgCode,
        },
        {
          key: "channel",
          label: "Channel",
          value: (r) => r.distributionChannelCode,
        },
        {
          key: "customer",
          label: "Customer",
          value: (r) => r.customerName ?? "—",
        },
        {
          key: "list",
          label: "Price list",
          value: (r) => r.priceListCode ?? "—",
        },
        { key: "plant", label: "Plant", value: (r) => r.plantCode ?? "—" },
        { key: "unit", label: "Unit", value: (r) => r.uom },
        { key: "vat", label: "VAT basis", value: (r) => r.vatBasis },
        {
          key: "at",
          label: "Active on date",
          type: "date",
          value: () => "",
          match: (r, value) => {
            const at = Date.parse(`${value}T00:00:00+08:00`);
            return (
              r.effectiveFrom <= at &&
              (r.effectiveTo == null || r.effectiveTo > at)
            );
          },
        },
      ]}
    />
  );
}
