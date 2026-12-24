"use client";
import { formatDate, formatDateTime, formatStatus } from "../../lib/format";

import { useState } from "react";
import { Button } from "@heroui/react";
import { Card, FormField, WorkspaceIcon } from "@sunpride/ui";
import { DataTable } from "../list-page/data-table";
import { readTableResult } from "../list-page/read-table";
import { apiFetch, mutate, useApi, useLive } from "../../lib/api";
import { usePermissions } from "../../lib/auth";

type Event = {
  id: string;
  label?: string;
  kind: string;
  direction: string;
  status: string;
  attempts: number;
  owner: string | null;
  openedAt: number;
  error: string | null;
  escalated: boolean;
  documentNumber: string | null;
};
export type Queue = {
  asOf: number;
  sample?: boolean;
  rows: Event[];
  next: string | null;
  counts: {
    failed: number;
    stuck: number;
    today: number;
    prior: number;
    oldest: number | null;
  };
};
type Trace = {
  event: Event;
  history: {
    action: string;
    actor: string | null;
    at: number;
    facts: { reason?: string; documentNumber?: string };
  }[];
  conflicts: { reason: string }[];
};
const labels: Record<string, string> = {
  dead_letter: "Needs a decision",
  failed: "Retry scheduled",
  pending: "Waiting to send",
  processing: "Sending",
  completed: "Accepted by SAP",
};
export function queueAge(at: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - at) / 60000));
  return minutes < 60
    ? `${minutes} min`
    : minutes < 1440
      ? `${Math.floor(minutes / 60)} hr`
      : `${Math.floor(minutes / 1440)} days`;
}

/** F-005 owner question: which documents have not reached SAP, and who will resolve them? */
export function IntegrationQueue({
  data,
  now = data.asOf,
  onSelect,
  load,
}: {
  data: Queue;
  now?: number;
  onSelect: (id: string) => void;
  load?: (signal: AbortSignal) => Promise<Queue["rows"]>;
}) {
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted">
        {data.sample ? (
          <span className="mr-2 rounded border border-border px-2 py-1 text-xs">
            Sample SAP
          </span>
        ) : null}
        Try again after checking the source document.
      </p>
      <div className="grid gap-3 sm:grid-cols-4">
        {[
          ["Failed posts", data.counts.failed, "Target: none"],
          [
            "Waiting too long",
            data.counts.stuck,
            "Target: none over 5 minutes",
          ],
          [
            "Processed, last 24 hours",
            data.counts.today,
            `${data.counts.prior} in the previous 24 hours`,
          ],
          [
            "Oldest waiting",
            data.counts.oldest === null
              ? "None"
              : queueAge(data.counts.oldest, now),
            data.counts.oldest === null
              ? "No documents waiting"
              : "Open the record and assign an owner",
          ],
        ].map(([label, value, note]) => (
          <section
            key={label}
            className="rounded-lg border border-border bg-surface p-4"
          >
            <p className="text-xs text-muted">{label}</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
            <p className="mt-2 text-xs text-muted">{note}</p>
          </section>
        ))}
      </div>
      <DataTable
        id="integration-queue"
        noun="document"
        rows={data.rows}
        load={load}
        onRow={(row) => onSelect(row.id)}
        columns={[
          {
            key: "document",
            label: "Document",
            primary: true,
            filter: true,
            render: (row) => row.label ?? row.kind,
          },
          {
            key: "number",
            label: "Number or note",
            render: (row) =>
              row.documentNumber ??
              row.error ??
              (row.direction === "inbound" ? "Master records" : "To send"),
          },
          {
            key: "state",
            label: "State",
            filter: true,
            render: (row) =>
              row.direction === "inbound" && row.status === "completed"
                ? "Replicated from SAP"
                : (labels[row.status] ?? "Needs review"),
          },
          {
            key: "escalated",
            label: "Escalated",
            filter: true,
            render: (row) => (row.escalated ? "Escalated" : "No"),
          },
          {
            key: "owner",
            label: "Owner",
            filter: true,
            render: (row) => row.owner ?? "Unassigned",
          },
          {
            key: "age",
            label: "Age",
            sortValue: (row) => now - row.openedAt,
            render: (row) => queueAge(row.openedAt, now),
          },
        ]}
      />
      {data.rows.length === 0 ? (
        <p className="p-6 text-sm text-muted">
          No records here. Choose All records.
        </p>
      ) : null}
    </div>
  );
}

export function IntegrationWorkspace() {
  const { can } = usePermissions();
  const [filter, setFilter] = useState("attention");
  const [masterKind, setMasterKind] = useState("material");
  const [selected, setSelected] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [owner, setOwner] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const query = { status: filter };
  // Every page, so search, counts and downloads cover the whole queue.
  const readQueue = (signal: AbortSignal) =>
    readTableResult<Queue, Queue["rows"][number]>(
      "/api/v1/integration/events",
      query,
      (page) => page,
      (row) => row.id,
      signal,
    );
  const queue = useApi<Queue>(
    can("integration.read") ? ["integration", "queue", query] : null,
    ({ signal }) => readQueue(signal),
  );
  const owners = useApi<{ rows: { id: string; name: string }[] }>(
    can("integration.manage") ? ["integration", "owners"] : null,
    "/api/v1/integration/owners",
  );
  const trace = useApi<Trace>(
    selected ? ["integration", "trace", selected] : null,
    ({ signal }) =>
      apiFetch("/api/v1/integration/trace", {
        query: { id: selected },
        signal,
      }),
  );
  const mappings = useApi<{
    rows: {
      name: string;
      kind: string;
      plant: string | null;
      storageLocation: string | null;
      status: string;
    }[];
  }>(
    can("integration.read") ? ["integration", "mappings"] : null,
    "/api/v1/integration/mappings",
  );
  const replicas = useApi<{
    truncated: boolean;
    rows: {
      name: string;
      source: string;
      version: number;
      effectiveFrom: number;
      effectiveTo: number | null;
      receivedAt: number;
      deleted: boolean;
      data: Record<string, unknown>;
    }[];
  }>(
    can("integration.read") ? ["integration", "replicas", masterKind] : null,
    ({ signal }) =>
      apiFetch("/api/v1/integration/replicas", {
        query: { kind: masterKind },
        signal,
      }),
  );
  useLive(["integration"], [["integration"]]);
  async function action(kind: string) {
    if (!selected || reason.trim().length < 3) {
      setNotice("Enter a reason for the resolution history.");
      return;
    }
    if (
      kind === "retry" &&
      !window.confirm(
        "Replay the original document with its existing SAP effect reference?",
      )
    )
      return;
    setBusy(true);
    setNotice("");
    try {
      await mutate(
        `/api/v1/integration/${kind}`,
        {
          id: selected,
          reason: reason.trim(),
          ...(kind === "assign" ? { ownerProfileId: owner || null } : {}),
        },
        { invalidate: [["integration"]] },
      );
      setNotice(
        kind === "retry"
          ? "Queued for retry. The original document reference is unchanged."
          : "Resolution saved.",
      );
      setReason("");
    } catch (e) {
      setNotice(
        e instanceof Error
          ? "userMessage" in e
            ? String(e.userMessage)
            : e.message
          : "The change was not saved",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <FormField label="Records">
          <select
            className="min-w-48 rounded border border-border bg-surface py-2 pl-3 pr-8"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
            }}
          >
            <option value="attention">Needs attention</option>
            <option value="dead_letter">Needs a decision</option>
            <option value="all">All records</option>
            <option value="completed">Accepted by SAP</option>
          </select>
        </FormField>
        <Button
          variant="outline"
          onPress={() => {
            void queue.refetch();
          }}
        >
          Refresh
        </Button>
      </div>
      {queue.error ? (
        <p role="alert" className="text-sm text-danger">
          {queue.error.userMessage}
        </p>
      ) : queue.data ? (
        <IntegrationQueue
          data={queue.data}
          load={async (signal) => (await readQueue(signal)).rows}
          onSelect={(id) => {
            setSelected(id);
            setNotice("");
            setReason("");
          }}
        />
      ) : (
        <p className="text-sm text-muted">Loading records…</p>
      )}
      {selected ? (
        <Card
          label="Document trace and resolution"
          icon={<WorkspaceIcon name="operations" />}
        >
          {trace.error ? (
            <p role="alert">{trace.error.userMessage}</p>
          ) : trace.data ? (
            <div className="grid gap-4">
              <p className="text-sm">
                {labels[trace.data.event.status]} · {trace.data.event.attempts}{" "}
                delivery{" "}
                {trace.data.event.attempts === 1 ? "attempt" : "attempts"}
                {trace.data.event.documentNumber
                  ? ` · SAP document: ${trace.data.event.documentNumber}`
                  : ""}
              </p>
              {trace.data.conflicts.map((c, i) => (
                <p key={i} role="alert" className="text-sm">
                  Quarantined: {c.reason}. The original document was not
                  overwritten.
                </p>
              ))}
              <ol className="grid gap-2 text-sm">
                {trace.data.history.map((h, i) => (
                  <li key={i}>
                    <span className="font-medium capitalize">
                      {h.action.replaceAll("_", " ")}
                    </span>{" "}
                    · {formatDateTime(h.at)} · {h.actor ?? "Integration worker"}
                    {h.facts.reason ? ` — ${h.facts.reason}` : ""}
                    {h.facts.documentNumber
                      ? ` — ${h.facts.documentNumber}`
                      : ""}
                  </li>
                ))}
              </ol>
              {can("integration.manage") ? (
                <div className="grid gap-3 border-t border-border pt-4">
                  <FormField label="Resolution reason">
                    <input
                      value={reason}
                      maxLength={500}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="What was corrected or who will act?"
                    />
                  </FormField>
                  <FormField label="Responsible operator">
                    <select
                      className="min-w-48 rounded border border-border bg-surface py-2 pl-3 pr-8"
                      value={owner}
                      onChange={(e) => setOwner(e.target.value)}
                    >
                      <option value="">Unassigned</option>
                      {owners.data?.rows.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </FormField>
                  <div className="flex flex-wrap gap-2">
                    {trace.data.event.status !== "completed" ? (
                      <Button
                        isDisabled={busy}
                        onPress={() => {
                          void action("retry");
                        }}
                      >
                        Retry original document
                      </Button>
                    ) : null}
                    <Button
                      variant="outline"
                      isDisabled={busy}
                      onPress={() => {
                        void action("assign");
                      }}
                    >
                      Reassign
                    </Button>
                    <Button
                      variant="outline"
                      isDisabled={busy}
                      onPress={() => {
                        void action("escalate");
                      }}
                    >
                      Escalate
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-muted">
                  An administrator can retry, reassign or escalate this record.
                </p>
              )}
            </div>
          ) : (
            <p>Loading trace…</p>
          )}
        </Card>
      ) : null}
      <details className="rounded-lg border border-border bg-surface p-4">
        <summary className="cursor-pointer text-sm font-medium">
          SAP master replicas and depot / van mappings
        </summary>
        <div className="mt-4 grid gap-4">
          <p className="text-sm text-muted">
            Read-only records · Correct details in SAP
          </p>
          {mappings.error ? (
            <p role="alert">{mappings.error.userMessage}</p>
          ) : (
            <DataTable
              id="sap-mappings"
              noun="location"
              rows={(mappings.data?.rows ?? []).map((r, i) => ({
                ...r,
                id: `${r.kind}-${r.name}-${i}`,
              }))}
              columns={[
                {
                  key: "name",
                  label: "Location",
                  primary: true,
                  render: (r) => r.name,
                },
                {
                  key: "type",
                  label: "Type",
                  filter: true,
                  render: (r) => formatStatus(r.kind),
                },
                {
                  key: "plant",
                  label: "SAP plant",
                  filter: true,
                  render: (r) => r.plant ?? "Unknown",
                },
                {
                  key: "storage",
                  label: "Storage location",
                  render: (r) => r.storageLocation ?? "Unknown",
                },
                {
                  key: "action",
                  label: "Action",
                  filter: true,
                  render: (r) => formatStatus(r.status),
                },
              ]}
            />
          )}
          <FormField label="SAP master family">
            <select
              className="min-w-48 rounded border border-border bg-surface py-2 pl-3 pr-8"
              value={masterKind}
              onChange={(e) => setMasterKind(e.target.value)}
            >
              <option value="material">Materials and packs</option>
              <option value="condition">Prices, conditions and tax</option>
              <option value="customer">Customers</option>
              <option value="ar">AR open items</option>
              <option value="location">Plants and storage locations</option>
              <option value="stock">Stock value snapshots</option>
            </select>
          </FormField>
          {replicas.error ? (
            <p role="alert">{replicas.error.userMessage}</p>
          ) : (
            <div>
              <DataTable
                id="sap-source-records"
                truncated={replicas.data?.truncated}
                noun="record"
                rows={(replicas.data?.rows ?? []).map((r, i) => ({
                  ...r,
                  id: `${r.source}-${r.name}-${r.version}-${i}`,
                }))}
                columns={[
                  {
                    key: "name",
                    label: "Record",
                    primary: true,
                    render: (r) => r.name,
                  },
                  {
                    key: "status",
                    label: "Status",
                    filter: true,
                    render: (r) => (r.deleted ? "Retired" : "Active"),
                  },
                  {
                    key: "source",
                    label: "Source",
                    filter: true,
                    render: (r) => r.source,
                  },
                  {
                    key: "version",
                    label: "Revision",
                    render: (r) => r.version,
                  },
                  {
                    key: "effective",
                    label: "Effective from",
                    sortValue: (r) => r.effectiveFrom,
                    render: (r) => formatDate(r.effectiveFrom),
                  },
                  {
                    key: "received",
                    label: "Received",
                    sortValue: (r) => r.receivedAt,
                    render: (r) => formatDate(r.receivedAt),
                  },
                  {
                    key: "facts",
                    label: "SAP facts",
                    render: (r) =>
                      masterKind === "material"
                        ? `${r.data.storageCondition}; ${r.data.shelfLifeDays} days shelf life`
                        : masterKind === "condition"
                          ? `₱${(Number(r.data.unitPriceCentavos) / 100).toFixed(2)} / ${r.data.uom}; ${r.data.taxCode}; ${r.data.customerCode ?? r.data.channelKey ?? "Base price"}`
                          : masterKind === "stock"
                            ? `₱${(Number(r.data.valueCentavos) / 100).toFixed(2)} at ${r.data.locationCode}`
                            : masterKind === "ar"
                              ? `₱${(Number(r.data.amountCentavos) / 100).toFixed(2)}; due ${formatDate(Number(r.data.dueAt))}`
                              : "SAP-owned master",
                  },
                ]}
              />
              {replicas.data?.truncated ? (
                <p className="mt-2 text-xs text-muted">
                  Showing the first 50 source records; more records are retained
                  in the replica.
                </p>
              ) : null}
            </div>
          )}
        </div>
      </details>
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
