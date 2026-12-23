"use client";
import { useState } from "react";
import { SetupRecords } from "../list-page/setup-records";
import { readPartner } from "./table-columns";
import type {
  Command,
  Reconciliation,
  Secondary as SecondaryData,
  Workspace,
} from "./types";
import {
  ActionForm,
  Field,
  fieldClass,
  fileInput,
  manilaToday,
  money,
  Panel,
  State,
  usePartnerQuery,
  value,
  words,
} from "./kit";
import { useSession } from "../../lib/auth/session";

export function Secondary({
  workspace,
  command,
  canWrite,
}: {
  workspace: Workspace;
  command: Command;
  canWrite: boolean;
}) {
  const id = workspace.distributor.id,
    query = usePartnerQuery<SecondaryData>(id, "secondary?complete=true");
  const [mapKind, setMapKind] = useState("outlet");
  const options =
    mapKind === "outlet"
      ? workspace.outlets.map((x) => ({ id: x.id, label: x.name }))
      : mapKind === "location"
        ? workspace.locations.map((x) => ({ id: x.id, label: x.name }))
        : workspace.catalog.map((x) => ({ id: x.productId, label: x.name }));
  return (
    <>
      <p className="text-sm text-muted">
        Retailer invoices and returns are recorded at line level, using shared
        stores. Files and API connections use the same mappings and
        deduplication rules.
      </p>
      {canWrite ? (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <ActionForm
            title="Upload distributor invoices"
            submitLabel="Stage this file"
            detail="Use the template. Keep the same file reference when retrying."
            onSubmit={async (f) => {
              const file = fileInput(f),
                sourceKey = value(f, "source");
              if (file.size > 700000)
                throw new Error("Use a file below 700 KB.");
              const coverage =
                f.get("complete") === "on"
                  ? {
                      complete: true,
                      from: value(f, "from"),
                      to: value(f, "to"),
                    }
                  : {};
              const content = await file.text();
              if (file.name.toLowerCase().endsWith(".csv"))
                await command("secondary/stage", {
                  adapter: "csv",
                  sourceKey,
                  csv: content,
                  ...coverage,
                });
              else {
                const parsed = JSON.parse(content) as {
                  rows?: unknown[];
                  invoices?: unknown[];
                };
                await command(
                  "secondary/stage",
                  parsed.invoices
                    ? {
                        adapter: "invoice_json",
                        sourceKey,
                        invoices: parsed.invoices,
                        ...coverage,
                      }
                    : {
                        adapter: "canonical",
                        sourceKey,
                        rows: parsed.rows,
                        ...coverage,
                      },
                );
              }
            }}
          >
            <Field label="Source file reference">
              <input
                name="source"
                required
                className={fieldClass}
                placeholder="Your system's unique export reference"
              />
            </Field>
            <Field label="Invoice file">
              <input
                name="file"
                required
                type="file"
                accept=".csv,.json"
                className={fieldClass}
              />
            </Field>
            <a
              className="text-sm underline"
              href="/samples/distributors/secondary-sales.csv"
              download
            >
              Download sample invoice CSV
            </a>
            <a
              className="text-sm underline"
              href="/samples/distributors/secondary-invoices.json"
              download
            >
              Download sample file
            </a>
            <label className="text-sm">
              <input type="checkbox" name="complete" /> This export includes
              every invoice and return for the period below
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Complete period starts">
                <input
                  name="from"
                  type="date"
                  defaultValue={manilaToday()}
                  className={fieldClass}
                />
              </Field>
              <Field label="Complete period ends">
                <input
                  name="to"
                  type="date"
                  defaultValue={manilaToday()}
                  className={fieldClass}
                />
              </Field>
            </div>
          </ActionForm>
          <ActionForm
            title="Map an external code"
            submitLabel="Save mapping"
            detail="Map only to this distributor's assigned catalog, shared outlets or locations. Source rows remain unchanged."
            onSubmit={async (f) => {
              await command("maps", {
                kind: mapKind,
                externalCode: value(f, "code"),
                entityId: value(f, "entity"),
              });
            }}
          >
            <Field label="Code type">
              <select
                className={fieldClass}
                value={mapKind}
                onChange={(e) => setMapKind(e.target.value)}
              >
                <option value="outlet">Retailer</option>
                <option value="product">Product</option>
                <option value="location">Warehouse or van</option>
              </select>
            </Field>
            <Field label="Your system's code">
              <input name="code" required className={fieldClass} />
            </Field>
            <Field label="Map to">
              <select name="entity" required className={fieldClass}>
                {options.map((o) => (
                  <option value={o.id} key={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
          </ActionForm>
        </div>
      ) : null}
      <State query={query}>
        {(s) => (
          <>
            <Panel title="Files to review">
              <SetupRecords
                id="partner-import-runs"
                noun="Invoice files"
                rows={s.runs}
                rowKey={(r) => r.id}
                scope={id}
                load={async (signal) =>
                  (
                    await readPartner<SecondaryData>(
                      id,
                      "secondary?complete=true",
                      signal,
                    )
                  ).runs
                }
                facts={[
                  ["Source", (r) => r.source_key],
                  ["Format", (r) => words(r.adapter), true],
                  ["Posted", (r) => r.posted],
                  ["Lines", (r) => r.lines],
                  ["Needs mapping", (r) => r.mapping],
                  ["Rejected", (r) => r.rejected],
                  [
                    "Next step",
                    () =>
                      canWrite
                        ? "Process or retry file"
                        : "Ask a data operator",
                  ],
                ]}
                actions={(r) =>
                  canWrite ? (
                    <ActionForm
                      title="Validate and post"
                      submitLabel="Process or retry"
                      onSubmit={() =>
                        command("secondary/process", { runId: r.id })
                      }
                    >
                      <p className="text-xs text-muted">
                        Review rows needing corrections below.
                      </p>
                    </ActionForm>
                  ) : null
                }
              />
              <SetupRecords
                id="partner-import-queue"
                noun="Lines to review"
                rows={s.queue}
                rowKey={(r) => r.id}
                scope={id}
                load={async (signal) =>
                  (
                    await readPartner<SecondaryData>(
                      id,
                      "secondary?complete=true",
                      signal,
                    )
                  ).queue
                }
                facts={[
                  ["Invoice", (r) => String(r.raw.invoiceNumber ?? "Invoice")],
                  ["Line", (r) => String(r.raw.lineKey ?? r.ordinal + 1)],
                  ["Status", (r) => words(r.status), true],
                  ["Reason", (r) => r.reason ?? "Ready for validation"],
                  ["Next step", () => "Remap or upload a corrected revision"],
                ]}
              />
            </Panel>
            <Panel title="Secondary invoice lines">
              <SetupRecords
                id="partner-secondary-lines"
                noun="Secondary invoice lines"
                rows={s.rows}
                rowKey={(r) => r.id}
                scope={id}
                load={async (signal) =>
                  (
                    await readPartner<SecondaryData>(
                      id,
                      "secondary?complete=true",
                      signal,
                    )
                  ).rows
                }
                facts={[
                  ["Invoice", (r) => r.invoice_number],
                  ["Line", (r) => r.line_key],
                  ["Revision", (r) => r.revision],
                  ["Date", (r) => r.sale_date, "date"],
                  ["Retailer", (r) => r.outlet_name, true],
                  ["Product", (r) => r.product_name, true],
                  ["Pieces", (r) => r.quantity_base],
                  [
                    "Amount",
                    (r) => money(r.amount_centavos),
                    false,
                    (r) => r.amount_centavos,
                  ],
                  ["Stage", (r) => words(r.kind), true],
                  ["Next step", () => "Review accepted line"],
                ]}
              />
            </Panel>
          </>
        )}
      </State>
    </>
  );
}
export function Reconcile({
  workspace,
  command,
  canWrite,
}: {
  workspace: Workspace;
  command: Command;
  canWrite: boolean;
}) {
  const [from, setFrom] = useState(manilaToday()),
    [to, setTo] = useState(manilaToday());
  const { profile } = useSession();
  const query = usePartnerQuery<Reconciliation>(
    workspace.distributor.id,
    `reconciliation?from=${from}&to=${to}`,
  );
  return (
    <>
      <Panel
        title="Does primary stock reconcile to retailer offtake?"
        detail="End-of-day opening stock + net primary shipments, transfers and adjustments − net secondary sales = closing stock. Missing snapshots stay unknown."
      >
        <div className="grid max-w-xl gap-4 sm:grid-cols-2">
          <Field label="Period starts">
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className={fieldClass}
            />
          </Field>
          <Field label="Period ends">
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className={fieldClass}
            />
          </Field>
        </div>
      </Panel>
      <State query={query}>
        {(r) => (
          <Panel
            title="Reconciliation exceptions first"
            detail={`Tolerance: ${r.toleranceBase} pieces. Opening ${r.openingPresent ? "received" : "missing"}; closing ${r.closingPresent ? "received" : "missing"}.`}
          >
            <SetupRecords
              id="partner-reconciliation"
              noun="Stock reconciliation"
              rows={[...r.rows].sort(
                (a, b) =>
                  Number(a.status === "balanced") -
                  Number(b.status === "balanced"),
              )}
              rowKey={(row) => row.productId}
              scope={`${workspace.distributor.id}:${from}:${to}`}
              load={async (signal) =>
                (
                  await readPartner<Reconciliation>(
                    workspace.distributor.id,
                    `reconciliation?from=${from}&to=${to}`,
                    signal,
                  )
                ).rows
              }
              facts={[
                ["Product", (row) => row.name],
                [
                  "Opening",
                  (row) => row.openingBase ?? "Unknown",
                  false,
                  (row) => row.openingBase,
                ],
                ["Primary net", (row) => row.primaryBase],
                ["Secondary net", (row) => row.secondaryBase],
                [
                  "Closing",
                  (row) => row.closingBase ?? "Unknown",
                  false,
                  (row) => row.closingBase,
                ],
                [
                  "Variance, pieces",
                  (row) => row.varianceBase ?? "Unknown",
                  false,
                  (row) => row.varianceBase,
                ],
                ["Status", (row) => words(row.status), true],
                ["Review note", (row) => row.review?.explanation],
                ["Assigned to", (row) => row.review?.ownerName, true],
                [
                  "Review facts",
                  (row) =>
                    row.review?.stale
                      ? "Sources changed; review again"
                      : row.review
                        ? "Reviewed"
                        : "Not reviewed",
                  true,
                ],
                ["Next step", (row) => row.nextAction],
              ]}
              actions={(row) =>
                canWrite && row.status !== "incomplete" ? (
                  <ActionForm
                    title="Explain and assign"
                    submitLabel="Save review"
                    onSubmit={async (f) => {
                      await command("reconciliation/review", {
                        from,
                        to,
                        productId: row.productId,
                        contentHash: row.contentHash,
                        explanation: value(f, "explanation"),
                        assignedTo: profile?.id,
                        status: value(f, "status"),
                      });
                    }}
                  >
                    <Field label="Explanation">
                      <input
                        name="explanation"
                        required
                        className={fieldClass}
                      />
                    </Field>
                    <Field label="Review decision">
                      <select name="status" className={fieldClass}>
                        <option value="explained">
                          Explained · assigned to me
                        </option>
                        <option value="accepted">
                          Accepted · reviewed by me
                        </option>
                        <option value="disputed">
                          Disputed · follow up by me
                        </option>
                      </select>
                    </Field>
                  </ActionForm>
                ) : null
              }
            />
          </Panel>
        )}
      </State>
    </>
  );
}
