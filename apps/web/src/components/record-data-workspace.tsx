"use client";

import { useState } from "react";
import { apiFetch, useApi, useLive } from "../lib/api";
import { ListPage } from "./list-page/list-page";
import {
  DataKindCheckbox,
  DataKindSelect,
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
  const [type, setType] = useState<string>(() =>
    RECORD_DATA_TYPES.some(([id]) => id === requested) ? requested : "outlets",
  );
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
          onChange={(e) => setType(e.target.value)}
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
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [page, setPage] = useState(1);
  const query = { type, q, dataKind: kind, offset: (page - 1) * 50 };
  const result = useApi<{ rows: Row[]; total: number }>(
    ["record-data", query],
    (ctx) =>
      apiFetch("/api/v1/masters/record-data", { query, signal: ctx.signal }),
  );
  useLive("masters", [["record-data"]]);
  const actions = useDataKindActions(type);
  return (
    <div className="grid gap-3" aria-busy={actions.pending}>
      <DataKindSelect
        value={kind}
        onChange={(value) => {
          setKind(value);
          setPage(1);
        }}
      />
      {actions.message ? (
        <p role="status" className="text-sm">
          {actions.message}
        </p>
      ) : null}
      {result.error ? (
        <div role="alert">
          {result.error.userMessage}{" "}
          <button
            className="h-11 px-4 underline"
            onClick={() => void result.refetch()}
          >
            Try again
          </button>
        </div>
      ) : null}
      <ListPage<Row>
        noun={{ one: "record", many: "records" }}
        rows={result.data?.rows ?? null}
        total={result.data?.total ?? null}
        page={page}
        onPage={setPage}
        filter={kind || null}
        onFilter={(value) => {
          setKind(value ?? "");
          setPage(1);
        }}
        q={q}
        onSearch={(value) => {
          setQ(value);
          setPage(1);
        }}
        searchPlaceholder="Search records by name or code"
        loading={result.isLoading}
        rowKey={(row) => row.id}
        columns={[
          {
            key: "name",
            label: "Record",
            primary: true,
            render: (r) => r.name,
            text: (r) => r.name,
          },
          {
            key: "code",
            label: "Code or reference",
            render: (r) => r.code,
            text: (r) => r.code ?? "",
          },
          {
            key: "data",
            label: "Data label",
            actions: true,
            render: (r) => (
              <DataKindCheckbox
                kind={r.data_kind}
                name={r.name}
                disabled={actions.pending}
                onChange={(next) => void actions.mark([r.id], next)}
              />
            ),
            text: (r) => dataKindLabel(r.data_kind),
          },
          {
            key: "by",
            label: "Marked by",
            render: (r) =>
              r.marked_by ??
              (r.data_kind === "unmarked"
                ? "Not reviewed"
                : "Suggested for new record"),
          },
        ]}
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
      {page > 1 && result.data?.rows.length === 0 ? (
        <button
          className="h-12 w-fit rounded-xl border border-border px-5"
          onClick={() => setPage(1)}
        >
          Back to first page
        </button>
      ) : null}
    </div>
  );
}
