"use client";
import { Button } from "@heroui/react";
import { apiFetch } from "../../../lib/api";
import {
  RecordsTable,
  fact,
  type RecordColumn,
} from "../../list-page/records-table";
import type { DayBoard, BoardRow } from "./vanday-model";
import { formatPeso } from "../peso";
import { attentionFor } from "./vanday-model";
export function VanDayRecords({
  board,
  onAction,
  pendingTrip,
  unitId,
}: {
  board: DayBoard;
  onAction: (row: BoardRow) => void;
  pendingTrip?: string | null;
  unitId?: string;
}) {
  const columns: RecordColumn<BoardRow>[] = [
    fact("van", "Van", (r) => r.vehicleCode, { primary: true }),
    fact("plate", "Plate", (r) => r.plateNumber),
    fact("seller", "Salesman", (r) => r.sellerName ?? "Not assigned", {
      filter: "select",
    }),
    fact("route", "Route", (r) => r.routeName, { filter: "select" }),
    fact("trip", "Trip number", (r) => r.tripNumber ?? "Not planned"),
    fact("stage", "Status", (r) => r.trip.label, { filter: "select" }),
    fact("load", "Load status", (r) => r.load.label, { filter: "select" }),
    fact("products", "Products", (r) => r.load.products),
    fact("cases", "Cases", (r) => r.load.cases),
    fact("pieces", "Pieces", (r) => r.load.pieces),
    fact("loadNumber", "Load number", (r) => r.load.number ?? "Not planned"),
    fact("expected", "Expected cash", (r) => r.cash.expectedCentavos, {
      text: (r) => formatPeso(r.cash.expectedCentavos),
      render: (r) => formatPeso(r.cash.expectedCentavos),
    }),
    fact("remitted", "Handed in", (r) => r.cash.remittedCentavos, {
      text: (r) =>
        r.cash.remittedCentavos == null
          ? "Not received"
          : formatPeso(r.cash.remittedCentavos),
      render: (r) =>
        r.cash.remittedCentavos == null
          ? "Not received"
          : formatPeso(r.cash.remittedCentavos),
    }),
    fact("settlement", "Settlement", (r) => r.settlement.label, {
      filter: "select",
    }),
    fact("next", "Next step", (r) => r.primary.label, { filter: "select" }),
    fact(
      "attention",
      "Needs attention",
      (r) => attentionFor(r).join("; ") || "None",
    ),
  ];
  return (
    <RecordsTable
      id="van-day"
      noun={{ one: "van", many: "vans" }}
      rows={board.rows}
      columns={columns}
      rowKey={(r) => r.tripId ?? r.vehicleId}
      scope={board.date + (unitId ?? "")}
      rowHref={(r) =>
        r.tripId
          ? `/van-trips?date=${board.date}&trip=${encodeURIComponent(r.tripId)}`
          : `/operations/van-day/roster?date=${board.date}`
      }
      load={async (signal) =>
        (
          await apiFetch<DayBoard>("/api/v1/van/day-board", {
            query: { date: board.date, unitId },
            signal,
          })
        ).rows
      }
      rowEnd={(r) =>
        r.primary.kind === "view_trip" ? null : (
          <Button
            className="min-h-12"
            isDisabled={!r.primary.enabled}
            isPending={pendingTrip === (r.tripId ?? r.vehicleId)}
            onPress={() => onAction(r)}
          >
            {r.primary.label}
          </Button>
        )
      }
    />
  );
}
