"use client";
import { Button } from "@heroui/react";
import { apiFetch, useApi } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { RecordTable, fact } from "../../list-page/record-table";
import { VisualSummary } from "../visual-summary";

export type QueueTransfer = {
  id: string;
  number: string;
  type: string;
  status: string;
  from: string;
  to: string;
  toLocationId: string;
  driverName: string | null;
  vehiclePlate: string | null;
  dispatchedAt: string | null;
  lineCount: number;
  dispatchedBase: number;
  receivedBase: number;
  waitingForDecision: boolean;
};
export type QueueLoadIn = {
  observationId: string;
  tripId: string;
  tripNumber: string;
  truck: string;
  countedAt: string;
  status: "waiting_for_clerk";
};
export type ReceiveQueueData = {
  expectedDeliveries: {
    id: string;
    supplier: string;
    reference: string | null;
  }[];
  expectedDeliveriesNote?: string;
  inboundTransfers: QueueTransfer[];
  vanLoadIns: (QueueTransfer | QueueLoadIn)[];
  locations: { id: string; code: string; name: string; type: string }[];
};
const isCount = (x: QueueTransfer | QueueLoadIn): x is QueueLoadIn =>
  "observationId" in x;
type ReceivingRow = {
  id: string;
  number: string;
  from: string;
  to: string;
  driver: string;
  vehicle: string;
  status: string;
  items: number | null;
  sent: number | null;
  received: number | null;
  date: string | null;
  next: string;
  original: QueueTransfer | QueueLoadIn;
};
function rows(source: (QueueTransfer | QueueLoadIn)[]): ReceivingRow[] {
  return source.map((r) =>
    isCount(r)
      ? {
          id: r.observationId,
          number: r.tripNumber,
          from: r.truck,
          to: "Warehouse",
          driver: "Not set",
          vehicle: r.truck,
          status: "To receive",
          items: null,
          sent: null,
          received: null,
          date: r.countedAt,
          next: "Receive truck stock",
          original: r,
        }
      : {
          id: r.id,
          number: r.number,
          from: r.from,
          to: r.to,
          driver: r.driverName ?? "Not set",
          vehicle: r.vehiclePlate ?? "Not set",
          status: r.waitingForDecision ? "Difference" : "In transit",
          items: r.lineCount,
          sent: r.dispatchedBase,
          received: r.receivedBase,
          date: r.dispatchedAt,
          next: r.waitingForDecision ? "See difference" : "Receive",
          original: r,
        },
  );
}
export const receivingColumns = [
  { ...fact<ReceivingRow>("number", "Number", (r) => r.number), primary: true },
  ...(
    [
      ["from", "From"],
      ["to", "To"],
      ["driver", "Driver"],
      ["vehicle", "Vehicle"],
      ["status", "Status"],
      ["next", "Next step"],
    ] as const
  ).map(([key, label]) => fact<ReceivingRow>(key, label, (r) => r[key])),
  fact<ReceivingRow>(
    "items",
    "Items",
    (r) => (r.items == null ? "Unknown" : String(r.items)),
    (r) => r.items,
  ),
  fact<ReceivingRow>(
    "sent",
    "Sent quantity",
    (r) => (r.sent == null ? "Unknown" : String(r.sent)),
    (r) => r.sent,
  ),
  fact<ReceivingRow>(
    "received",
    "Received quantity",
    (r) => (r.received == null ? "Unknown" : String(r.received)),
    (r) => r.received,
  ),
  fact<ReceivingRow>(
    "date",
    "Date",
    (r) => (r.date ? formatDate(r.date) : "Not set"),
    (r) => r.date,
  ),
];
export function ReceiveQueueView({
  data,
  onOpenTransfer,
  onOpenLoadIn,
  onUnplanned,
  load = async () => data,
}: {
  data: ReceiveQueueData;
  onOpenTransfer: (id: string) => void;
  onOpenLoadIn?: (tripId: string, observationId: string) => void;
  onUnplanned: () => void;
  load?: (signal: AbortSignal) => Promise<ReceiveQueueData>;
}) {
  const open = (r: ReceivingRow, details: () => void) =>
    isCount(r.original)
      ? onOpenLoadIn
        ? onOpenLoadIn(r.original.tripId, r.original.observationId)
        : details()
      : onOpenTransfer(r.original.id);
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap justify-between gap-3">
        <h2 className="text-xl font-semibold">Receive</h2>
        <Button onPress={onUnplanned} className="min-h-12">
          Add delivery
        </Button>
      </div>
      <VisualSummary
        tiles={[
          {
            label: "Expected deliveries",
            value: String(data.expectedDeliveries.length),
          },
          {
            label: "Inbound transfers",
            value: String(data.inboundTransfers.length),
          },
          { label: "Van load-ins", value: String(data.vanLoadIns.length) },
          {
            label: "Need a decision",
            value: String(
              data.inboundTransfers.filter((r) => r.waitingForDecision).length,
            ),
          },
        ]}
        label="To receive · documents"
        data={[
          { label: "Deliveries", value: data.expectedDeliveries.length },
          { label: "Transfers", value: data.inboundTransfers.length },
          { label: "Van load-ins", value: data.vanLoadIns.length },
        ]}
      />
      <section className="grid gap-3">
        <h3>Expected deliveries</h3>
        <RecordTable<ReceiveQueueData["expectedDeliveries"][number]>
          id="expected-deliveries"
          noun={{ one: "delivery", many: "deliveries" }}
          rows={data.expectedDeliveries}
          rowKey={(r) => r.id}
          columns={[
            {
              ...fact<ReceiveQueueData["expectedDeliveries"][number]>(
                "supplier",
                "Supplier",
                (r) => r.supplier,
              ),
              primary: true,
            },
            fact("reference", "Reference", (r) => r.reference ?? "Not set"),
            fact("status", "Status", () => "Expected"),
            fact("next", "Next step", () => "Await arrival"),
          ]}
          load={async (signal) => (await load(signal)).expectedDeliveries}
        />
        {!data.expectedDeliveries.length && (
          <p>
            {data.expectedDeliveriesNote ??
              "No deliveries are expected. Use Add delivery."}
          </p>
        )}
      </section>
      {(["inboundTransfers", "vanLoadIns"] as const).map((key) => (
        <section key={key} className="grid gap-3">
          <h3>
            {key === "inboundTransfers" ? "Inbound transfers" : "Van load-ins"}
          </h3>
          <RecordTable<ReceivingRow>
            id={`receive-${key}`}
            noun={{ one: "delivery", many: "deliveries" }}
            rows={rows(data[key])}
            columns={receivingColumns}
            rowKey={(r) => r.id}
            onRow={open}
            actions={(r, details) =>
              isCount(r.original) && !onOpenLoadIn ? null : (
                <button
                  type="button"
                  className="min-h-11 rounded-lg border border-border px-4"
                  onClick={() => open(r, details)}
                >
                  {r.next}
                </button>
              )
            }
            load={async (signal) => rows((await load(signal))[key])}
            filters={[
              { key: "status", label: "Status", value: (r) => r.status },
              { key: "from", label: "From", value: (r) => r.from },
              { key: "to", label: "To", value: (r) => r.to },
              { key: "driver", label: "Driver", value: (r) => r.driver },
            ]}
          />
        </section>
      ))}
    </div>
  );
}
export function ReceiveQueue(props: {
  onOpenTransfer: (id: string) => void;
  onOpenLoadIn?: (tripId: string, observationId: string) => void;
  onUnplanned: () => void;
}) {
  const read = (signal?: AbortSignal) =>
    apiFetch<ReceiveQueueData>("/api/v1/inventory/receive/queue", { signal });
  const queue = useApi<ReceiveQueueData>(
    ["inventory", "receive", "queue"],
    ({ signal }) => read(signal),
  );
  if (!queue.data || queue.error)
    return (
      <RecordTable<ReceivingRow>
        id="receive"
        noun={{ one: "delivery", many: "deliveries" }}
        rows={null}
        columns={receivingColumns}
        rowKey={(r) => r.id}
        load={async (signal) => rows((await read(signal)).inboundTransfers)}
        error={queue.error?.userMessage}
        onRetry={() => void queue.refetch()}
      />
    );
  return <ReceiveQueueView data={queue.data} load={read} {...props} />;
}
