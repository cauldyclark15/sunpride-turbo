"use client";
import { apiFetch } from "../../lib/api";
import { RecordsTable } from "../list-page/records-table";
import { weekColumns, type WeekSummary } from "./table-columns";
import type { TruckWeekList } from "./weekly-truck-stock-model";
export function WeekTable({
  list,
  onRow,
  onAdd,
  id = "van-weeks",
}: {
  list: TruckWeekList;
  onRow: (row: WeekSummary) => void;
  onAdd?: () => void;
  id?: string;
}) {
  return (
    <RecordsTable
      id={id}
      noun={{ one: "van week", many: "van weeks" }}
      rows={list.rows}
      columns={weekColumns}
      rowKey={(w) => w.id}
      onRow={onRow}
      onAdd={onAdd}
      scope={list.weekStart}
      load={async (signal) =>
        (
          await apiFetch<TruckWeekList>("/api/v1/truck-weeks", {
            query: { weekStart: list.weekStart },
            signal,
          })
        ).rows
      }
    />
  );
}
