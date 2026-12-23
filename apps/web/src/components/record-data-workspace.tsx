"use client";

import { useApi, useLive } from "../lib/api";
import { SetupTable, setupColumn } from "./list-page/setup-table";
import { readOffsetRows } from "./list-page/setup-reader";
import { setTableLocation } from "./list-page/table-location";
import {
  DataKindCheckbox,
  dataKindLabel,
  useDataKindActions,
  type DataKind,
} from "./record-data-label";
import { useSetupParam } from "./master-data/location";

export const RECORD_DATA_TYPES = [
  ["outlets", "Customers"],
  ["customers", "Accounting customers"],
  ["store_customers", "Retail customers"],
  ["products", "Products"],
  ["price_lists", "Price lists"],
  ["price_list_lines", "Prices"],
  ["price_conditions", "Price conditions"],
  ["profiles", "People"],
  ["orders", "Orders"],
  ["van_sales", "Van sales"],
  ["van_returns", "Van returns"],
  ["van_payments", "Van payments"],
  ["store_sales", "Store sales"],
  ["field_collections", "Collections"],
  ["inventory_movements", "Stock movements"],
  ["field_cash_remittances", "Cash remittances"],
  ["van_cash_remittances", "Van cash hand-ins"],
] as const;
type Row = {
  id: string;
  name: string;
  code: string | null;
  data_kind: DataKind;
  marked_by: string | null;
  marked_at: string | null;
};

export function RecordDataWorkspace() {
  const requested = useSetupParam("records");
  const type = RECORD_DATA_TYPES.some(([id]) => id === requested)
    ? requested
    : "outlets";
  return (
    <section className="grid gap-4">
      <div>
        <h2 className="text-lg font-semibold">Live & test data</h2>
        <p className="text-sm text-muted">
          Which records are real, and which are only for practice? Select
          records below and mark them.
        </p>
        <p className="mt-2 text-sm text-muted">
          Existing records stay Not marked until you choose. New records start
          as live. Labels do not delete, move or hide records from daily work,
          or change amounts. Linked records keep their own labels.
        </p>
      </div>
      <label className="grid max-w-sm gap-1 text-sm">
        Records
        <select
          className="h-12 rounded-xl border border-border px-3"
          value={type}
          onChange={(e) => setTableLocation({ records: e.target.value })}
        >
          {RECORD_DATA_TYPES.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <RecordDataList key={type} type={type} />
    </section>
  );
}
function RecordDataList({ type }: { type: string }) {
  const load = (signal?: AbortSignal) =>
    readOffsetRows<Row>(
      "/api/v1/masters/record-data",
      { type },
      50,
      (r) => r.id,
      signal,
    );
  const result = useApi<{ rows: Row[]; total: number }>(
    ["record-data", { type }],
    async ({ signal }) => {
      const rows = await load(signal);
      return { rows, total: rows.length };
    },
  );
  useLive("masters", [["record-data"]]);
  const actions = useDataKindActions(type);
  return (
    <div className="grid gap-3" aria-busy={actions.pending}>
      {actions.message && <p role="status">{actions.message}</p>}
      <SetupTable<Row>
        id={`records-${type}`}
        noun={{ one: "record", many: "records" }}
        rows={result.data?.rows ?? null}
        rowKey={(r) => r.id}
        load={load}
        error={result.error?.userMessage}
        onRetry={() => void result.refetch()}
        columns={[
          setupColumn("name", "Record", (r) => r.name, { primary: true }),
          setupColumn("code", "Code or reference", (r) => r.code),
          setupColumn("data", "Data label", (r) => dataKindLabel(r.data_kind), {
            filter: true,
          }),
          setupColumn(
            "by",
            "Marked by",
            (r) =>
              r.marked_by ??
              (r.data_kind === "unmarked"
                ? "Not reviewed"
                : "Suggested for new record"),
            { filter: true },
          ),
          setupColumn("at", "Marked on", (r) => r.marked_at, {
            filter: "date",
          }),
          setupColumn("next", "Next step", (r) =>
            r.data_kind === "unmarked" ? "Choose live or test" : "Review label",
          ),
        ]}
        rowEnd={(r) => (
          <DataKindCheckbox
            kind={r.data_kind}
            name={r.name}
            disabled={actions.pending}
            onChange={(next) => void actions.mark([r.id], next)}
          />
        )}
        bulkActions={
          actions.pending
            ? []
            : [
                {
                  label: "Mark as live",
                  run: (rows) =>
                    actions.mark(
                      rows.map((r) => r.id),
                      "live",
                    ),
                },
                {
                  label: "Mark as test",
                  run: (rows) =>
                    actions.mark(
                      rows.map((r) => r.id),
                      "test",
                    ),
                },
              ]
        }
      />
    </div>
  );
}
