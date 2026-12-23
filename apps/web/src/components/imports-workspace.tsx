"use client";
import { formatDateTime, formatMonth, formatStatus } from "../lib/format";

import { Button } from "@heroui/react";
import { Card } from "@sunpride/ui";
import { useRef, useState } from "react";
import { apiFetch, mutate, useApi, useLive } from "../lib/api";
import { usePermissions, useSession } from "../lib/auth";
import { parseImportFile, type ParsedCsv } from "../lib/csv";
import {
  downloadCsv,
  OPERATIONAL_HEADERS,
  type ImportError,
} from "../lib/import-csv-export";
import {
  businessPayload,
  businessImportKey,
  chunkRows,
  countSessionChunks,
  PRODUCT_MASTER_HEADERS,
  OPENING_STOCK_HEADERS,
  PRICE_HEADERS,
  TARGET_HEADERS,
} from "../lib/import-templates";
import { MCP_HEADERS, type McpFormat } from "../lib/mcp-import-format";
import {
  MIGRATION_HEADERS,
  isMigration,
  type MigrationKind,
} from "./spec-masters/migration-model";
import { MigrationReview } from "./spec-masters/migration-review";
import { CustomerUpload } from "./customer-upload/customer-upload";
import { CUSTOMER_HEADERS } from "../lib/customer-upload";
import { manilaToday } from "../lib/outside-calls";
import { RecordTable, fact, dateFilters } from "./list-page/record-table";
import { readTableResult } from "./list-page/read-table";

type Kind =
  | "products"
  | "prices"
  | "opening_stock"
  | "cycle_count"
  | "stock_adjustment"
  | "mcp"
  | "targets"
  | "store_upload"
  | MigrationKind;
const TASKS: { kind: Kind; label: string; description: string }[] = [
  {
    kind: "store_upload",
    label: "Customers",
    description: "Add or update customer details.",
  },
  {
    kind: "customers",
    label: "Old customers",
    description: "Review customers from earlier records.",
  },
  {
    kind: "outlet_universe",
    label: "Old stores",
    description: "Check stores and their customer accounts.",
  },
  {
    kind: "route_master",
    label: "Old routes",
    description: "Review routes and visit days.",
  },
  {
    kind: "open_ar",
    label: "Unpaid invoices",
    description: "Review invoices; no payments are recorded.",
  },
  {
    kind: "products",
    label: "Products",
    description: "Names, units and barcodes.",
  },
  {
    kind: "prices",
    label: "Prices",
    description: "Dated prices for the sales team.",
  },
  {
    kind: "opening_stock",
    label: "Opening stock",
    description: "Starting stock at each location.",
  },
  {
    kind: "cycle_count",
    label: "Stock count",
    description: "Check counted quantities.",
  },
  {
    kind: "stock_adjustment",
    label: "Adjustments",
    description: "Stock corrections for approval.",
  },
  {
    kind: "mcp",
    label: "Route plans",
    description: "Planned stores and visit dates.",
  },
  {
    kind: "targets",
    label: "Sales targets",
    description: "Monthly sales goals.",
  },
];
type Preview = {
  accepted: number;
  errors: ImportError[];
  commitAvailable?: boolean;
  notice?: string;
  lines?: { rowNumber: number; countedBase: number; status: string }[];
};
type Receipt = {
  accepted: number;
  failed: number;
  duplicate: boolean;
  errors: ImportError[];
};
type Run = {
  id: string;
  kind: Kind;
  status: string;
  rowCount: number;
  accepted: number;
  failed: number;
  createdAt: number;
  errors: ImportError[];
};
const headersFor = (kind: Kind, format: McpFormat): string[] =>
  kind === "products"
    ? PRODUCT_MASTER_HEADERS
    : kind === "opening_stock"
      ? OPENING_STOCK_HEADERS
      : kind === "prices"
        ? PRICE_HEADERS
        : kind === "targets"
          ? TARGET_HEADERS
          : kind === "mcp"
            ? MCP_HEADERS[format].split(",")
            : isMigration(kind)
              ? MIGRATION_HEADERS[kind].split(",")
              : kind === "store_upload"
                ? [...CUSTOMER_HEADERS]
                : OPERATIONAL_HEADERS[kind].split(",");

export function readImportHistory(kind: Kind, signal?: AbortSignal) {
  return readTableResult<{ rows: Run[]; next: string | null }, Run>(
    "/api/v1/imports/runs",
    { kind },
    (p) => p,
    (r) => r.id,
    signal,
  );
}
function Errors({
  errors,
  kind,
  load,
}: {
  errors: ImportError[];
  kind: Kind;
  load?: (signal: AbortSignal) => Promise<ImportError[]>;
}) {
  if (!errors.length) return null;
  return (
    <section className="grid gap-3" aria-label="Rows to fix">
      <h3 className="text-sm font-medium">Rejected rows</h3>
      <RecordTable<ImportError & { index: number }>
        id={`upload-errors-${kind}`}
        noun={{ one: "error", many: "errors" }}
        rows={errors.map((e, index) => ({ ...e, index }))}
        rowKey={(r) => String(r.index)}
        downloadColumns={[
          { label: "Row", text: (r) => r.rowNumber },
          { label: "Field", text: (r) => r.column ?? "" },
          { label: "Code", text: (r) => r.code },
          { label: "What to fix", text: (r) => r.message },
        ]}
        columns={[
          {
            ...fact<ImportError & { index: number }>(
              "row",
              "Row",
              (r) => String(r.rowNumber),
              (r) => r.rowNumber,
            ),
            primary: true,
          },
          fact(
            "field",
            "Field",
            (r) => r.column?.replaceAll("_", " ") ?? "File",
          ),
          fact("status", "Status", () => "Please fix"),
          fact("next", "What to fix", (r) => r.message),
        ]}
        filters={[
          {
            key: "field",
            label: "Field",
            value: (r) => r.column?.replaceAll("_", " ") ?? "File",
          },
        ]}
        load={async (signal) =>
          (load ? await load(signal) : errors).map((e, index) => ({
            ...e,
            index,
          }))
        }
      />
    </section>
  );
}

function ImportSteps({ checkOnly = false }: { checkOnly?: boolean }) {
  return (
    <ol
      aria-label="Import steps"
      className="flex flex-wrap gap-4 rounded-xl border border-border px-4 py-3 text-sm"
    >
      <li>1. Fill the template</li>
      <li>2. Check the file</li>
      {!checkOnly && <li>3. Save the rows</li>}
    </ol>
  );
}

function Loader({ kind, unavailable }: { kind: Kind; unavailable: boolean }) {
  const [format, setFormat] = useState<McpFormat>("mcp_visits");
  const [planId, setPlanId] = useState("");
  const [fields, setFields] = useState({
    month: manilaToday().slice(0, 7),
    priceListCode: "",
    channelKey: "",
    effectiveFrom: manilaToday(),
  });
  const [sourceReference, setSource] = useState("");
  const [file, setFile] = useState<
    (ParsedCsv & { fileHash: string; name: string }) | null
  >(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [outcome, setOutcome] = useState("");
  const epoch = useRef(0);
  const plans = useApi<{
    rows: { id: string; assignee: string; month: string; version: number }[];
    truncated: boolean;
  }>(kind === "mcp" ? ["imports", "plans"] : null, "/api/v1/imports/plans");
  const business = kind === "prices" || kind === "targets";
  const needsSource = kind === "opening_stock" || isMigration(kind);
  const missingSource = needsSource && !sourceReference.trim();
  const readHistory = (signal?: AbortSignal) => readImportHistory(kind, signal);
  const history = useApi<{ rows: Run[]; next: string | null }>(
    business ? null : ["imports", "runs", kind, "table"],
    ({ signal }) => readHistory(signal),
  );
  useLive(["imports"], [["imports"]]);
  const headers = headersFor(kind, format);
  const task = TASKS.find((t) => t.kind === kind)!;
  const checkOnly = unavailable || preview?.commitAvailable === false;
  const inventoryTask =
    kind === "cycle_count"
      ? { label: "Stock counts", href: "/inventory?tab=counts" }
      : kind === "stock_adjustment"
        ? { label: "Adjustments", href: "/inventory?tab=controls" }
        : { label: "Overview", href: "/inventory" };
  const reset = () => {
    epoch.current++;
    setFile(null);
    setPreview(null);
    setMessage("");
    setOutcome("");
  };
  const invalidate = () => {
    epoch.current++;
    setPreview(null);
    setMessage("");
    setOutcome("");
  };
  const request = (rows: ParsedCsv["rows"]) => ({
    rows,
    header: file!.header,
    sourceReference,
    planId: kind === "mcp" ? planId : undefined,
    format: kind === "mcp" ? format : undefined,
  });
  async function upload(picked: File) {
    reset();
    const current = epoch.current;
    setBusy(true);
    try {
      const parsed = await parseImportFile(picked, headers);
      if (current === epoch.current) setFile({ ...parsed, name: picked.name });
    } catch (e) {
      if (current === epoch.current)
        setMessage(
          e instanceof Error
            ? "userMessage" in e
              ? String(e.userMessage)
              : e.message
            : "File unreadable. Choose another file.",
        );
    } finally {
      if (current === epoch.current) setBusy(false);
    }
  }
  async function check() {
    if (!file || file.errors.length || busy) return;
    const current = ++epoch.current;
    setBusy(true);
    setPreview(null);
    setMessage("");
    setOutcome("");
    try {
      if (business) {
        const result = businessPayload(kind, file.rows, fields);
        setPreview({
          accepted: result.errors.length ? 0 : file.rows.length,
          errors: result.errors,
        });
      } else {
        const groups =
          kind === "cycle_count" ? countSessionChunks(file.rows) : [file.rows];
        const results: Preview[] = [];
        for (const rows of groups)
          results.push(
            await apiFetch<Preview>(`/api/v1/imports/${kind}/preview`, {
              method: "POST",
              body: request(rows),
            }),
          );
        if (current === epoch.current)
          setPreview({
            accepted: results.reduce((n, r) => n + r.accepted, 0),
            errors: results.flatMap((r) => r.errors),
            lines: results.flatMap((r) => r.lines ?? []),
            commitAvailable: results.every((r) => r.commitAvailable !== false),
            notice: results.find((r) => r.notice)?.notice,
          });
      }
    } catch (e) {
      if (current === epoch.current)
        setMessage(
          e instanceof Error
            ? e.message
            : "Validation failed. Nothing was loaded.",
        );
    } finally {
      if (current === epoch.current) setBusy(false);
    }
  }
  async function commit() {
    if (
      !file ||
      !preview ||
      preview.errors.length ||
      !preview.accepted ||
      checkOnly ||
      missingSource ||
      busy
    )
      return;
    setBusy(true);
    setMessage("");
    setOutcome("");
    const current = ++epoch.current;
    let saved = 0;
    try {
      if (business) {
        const payload = businessPayload(kind, file.rows, fields);
        if (payload.errors.length) {
          setPreview({ accepted: 0, errors: payload.errors });
          return;
        }
        const response = await mutate<{
          ok?: boolean;
          errors?: { row: number; message: string }[];
        }>(
          kind === "targets"
            ? "/api/v1/targets/import"
            : "/api/v1/pricing/price-lists/import",
          payload.body,
          {
            idempotencyKey: await businessImportKey(
              kind,
              file.fileHash,
              fields,
            ),
            invalidate: [["analytics"], ["pricing"]],
          },
        );
        const errors = (response.errors ?? []).map((e) => ({
          rowNumber: e.row,
          code: "invalid_format",
          message: e.message,
        }));
        if (
          errors.length ||
          response.ok === false ||
          (kind === "prices" && response.ok !== true)
        ) {
          setPreview({ accepted: 0, errors });
          setMessage(
            "The server did not accept this file. Review the rows and try again.",
          );
          return;
        }
        saved = file.rows.length;
      } else {
        const chunks =
          kind === "cycle_count"
            ? countSessionChunks(file.rows)
            : chunkRows(file.rows);
        for (let i = 0; i < chunks.length; i++) {
          const runKey =
            kind === "mcp" ? `${planId}:${file.fileHash}` : file.fileHash;
          const idempotencyKey = `${kind}:${runKey}:${i}`;
          const result = await mutate<Receipt>(
            `/api/v1/imports/${kind}/commit`,
            {
              ...request(chunks[i]!),
              runKey,
              chunkIndex: i,
              idempotencyKey,
              fileHash: file.fileHash,
              rowCount: file.rows.length,
            },
            { idempotencyKey, invalidate: [["imports"]] },
          );
          if (result.errors.length || result.failed) {
            setPreview({ accepted: 0, errors: result.errors });
            throw new Error(
              `Stopped after ${saved} rows were confirmed. This chunk was not loaded; fix its errors before retrying.`,
            );
          }
          saved += result.accepted;
        }
      }
      if (current === epoch.current) {
        setOutcome(
          business
            ? `${saved} rows loaded.`
            : isMigration(kind)
              ? `${saved} rows staged only. Review the cutover queue below before applying a master or AR replica.`
              : `${saved} ${saved === 1 ? "row" : "rows"} saved. Uploading the same file again will not add a second copy.`,
        );
        setPreview(null);
      }
    } catch (e) {
      if (current === epoch.current)
        setMessage(
          e instanceof Error
            ? e.message
            : `Connection interrupted after ${saved} confirmed rows. Retry the same file to check its receipts.`,
        );
    } finally {
      if (current === epoch.current) setBusy(false);
    }
  }
  const errors = [...(file?.errors ?? []), ...(preview?.errors ?? [])];
  return (
    <div className="grid gap-5">
      {checkOnly && (
        <section
          aria-label="File checking only"
          className="grid gap-3 rounded-xl border border-border p-4"
        >
          <p className="font-medium">
            {kind === "stock_adjustment" ? "Stock adjustment" : task.label}{" "}
            files cannot be saved here.
          </p>
          <p className="text-sm">
            You can check a file below without changing stock. To record
            quantities and send them for approval, enter them in Inventory.
          </p>
          <a
            className="min-h-11 w-fit rounded-lg border border-border px-4 py-3 text-sm underline"
            href={inventoryTask.href}
          >
            Open Inventory &gt; {inventoryTask.label}
          </a>
        </section>
      )}
      <ImportSteps checkOnly={checkOnly} />
      <Card label={kind === "mcp" ? "Route sheets" : task.label}>
        <div className="grid gap-4">
          <p className="text-sm">Fill a template, then check your file.</p>
          <Button
            variant="outline"
            onPress={() =>
              downloadCsv(
                `${kind.replaceAll("_", "-")}.csv`,
                `${headers.join(",")}\r\n`,
              )
            }
          >
            Template
          </Button>
          {kind === "mcp" && (
            <>
              <label>
                Draft plan
                <select
                  aria-label="Draft plan"
                  value={planId}
                  disabled={busy}
                  onChange={(e) => {
                    setPlanId(e.target.value);
                    invalidate();
                  }}
                >
                  <option value="">Choose a draft plan</option>
                  {plans.data?.rows.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.assignee} · {formatMonth(p.month)} · copy {p.version}
                    </option>
                  ))}
                </select>
              </label>
              {plans.error && <p role="alert">{plans.error.userMessage}</p>}
              {plans.data?.truncated && (
                <p>First 100 plans · More in Coverage plans</p>
              )}
              <label>
                Sheet type
                <select
                  aria-label="Sheet type"
                  value={format}
                  disabled={busy}
                  onChange={(e) => {
                    setFormat(e.target.value as McpFormat);
                    reset();
                  }}
                >
                  <option value="mcp_visits">Dated visits</option>
                  <option value="route_sheet">Route defaults</option>
                </select>
              </label>
            </>
          )}
          {needsSource && (
            <label className="grid gap-2">
              Source reference
              <input
                aria-label="Source reference"
                aria-required="true"
                aria-describedby="import-source-help"
                maxLength={isMigration(kind) ? 200 : undefined}
                value={sourceReference}
                disabled={busy}
                onChange={(e) => {
                  setSource(e.target.value);
                  invalidate();
                }}
              />
              <span id="import-source-help" className="text-sm text-muted">
                {kind === "opening_stock"
                  ? "Use the same source reference as in your file."
                  : "Enter the name or reference of the list these rows came from."}
              </span>
            </label>
          )}
          {kind === "targets" && (
            <label>
              Target month
              <input
                aria-label="Target month"
                type="month"
                value={fields.month}
                disabled={busy}
                onChange={(e) => {
                  setFields({ ...fields, month: e.target.value });
                  invalidate();
                }}
              />
            </label>
          )}
          {kind === "prices" && (
            <>
              <label>
                Price-list code
                <input
                  aria-label="Price-list code"
                  value={fields.priceListCode}
                  disabled={busy}
                  onChange={(e) => {
                    setFields({ ...fields, priceListCode: e.target.value });
                    invalidate();
                  }}
                />
              </label>
              <label>
                Channel
                <input
                  aria-label="Channel"
                  value={fields.channelKey}
                  disabled={busy}
                  onChange={(e) => {
                    setFields({ ...fields, channelKey: e.target.value });
                    invalidate();
                  }}
                />
              </label>
              <label>
                Effective date (Manila)
                <input
                  aria-label="Effective date (Manila)"
                  type="date"
                  value={fields.effectiveFrom}
                  disabled={busy}
                  onChange={(e) => {
                    setFields({ ...fields, effectiveFrom: e.target.value });
                    invalidate();
                  }}
                />
              </label>
            </>
          )}
          {business && (
            <p className="text-sm text-muted">
              Keep codes as text. Amounts use centavos (100 = ₱1).
            </p>
          )}
          <label className="grid gap-2">
            Upload file
            <input
              aria-label="CSV or Excel file"
              type="file"
              accept=".csv,.xlsx"
              disabled={busy}
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                if (chosen) void upload(chosen);
                e.target.value = "";
              }}
            />
          </label>
          {file && (
            <p>
              {file.name} · {file.rows.length}{" "}
              {file.rows.length === 1 ? "row" : "rows"}
            </p>
          )}
          {message && <p role="alert">{message}</p>}
          {outcome && <p role="status">{outcome}</p>}
          {preview && (
            <>
              <p>
                {preview.accepted} valid · {preview.errors.length} errors
              </p>
              {!checkOnly && preview.notice && (
                <p role="status">{preview.notice}</p>
              )}
              {kind === "cycle_count" &&
                preview.lines?.map((line) => (
                  <p key={line.rowNumber}>
                    Row {line.rowNumber} · Counted {line.countedBase} base units
                    · {line.status}
                  </p>
                ))}
            </>
          )}
          <Errors errors={errors} kind={kind} />
          {outcome ? (
            <p className="text-sm text-muted">
              {isMigration(kind)
                ? "Next: review the rows below before applying them."
                : "Finished. Add another file or return to All imports."}
            </p>
          ) : preview ? (
            <p className="text-sm text-muted">
              {errors.length
                ? "Fix the listed rows, then choose the file again."
                : checkOnly
                  ? "File check complete. Nothing was changed. Open Inventory to record these quantities."
                  : missingSource
                    ? "Enter a source reference above, then preview the file again."
                    : "The file is checked. Save the rows below."}
            </p>
          ) : (
            <p className="text-sm text-muted">
              {file
                ? checkOnly
                  ? "Next: preview the file to check for errors. Nothing will be saved."
                  : missingSource
                    ? "Next: enter a source reference above, then preview the file."
                    : "Next: preview the file before saving."
                : "Next: choose your completed file."}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant={preview || outcome ? "outline" : "primary"}
              isDisabled={
                !file ||
                !!file.errors.length ||
                busy ||
                (kind === "mcp" && !planId)
              }
              onPress={() => void check()}
            >
              Preview file
            </Button>
            {!checkOnly && (
              <Button
                variant={preview ? "primary" : "outline"}
                isDisabled={
                  !preview?.accepted || !!errors.length || missingSource || busy
                }
                onPress={() => void commit()}
              >
                {kind === "mcp" ? "Merge rows" : "Load rows"}
              </Button>
            )}
            <Button variant="ghost" isDisabled={busy} onPress={reset}>
              {outcome ? "Add another file" : "Cancel"}
            </Button>
          </div>
        </div>
      </Card>
      {!business && (
        <Card label="Run history">
          <div className="grid gap-3">
            <RecordTable<Run>
              id="upload-history"
              scope={kind}
              noun={{ one: "upload", many: "uploads" }}
              rows={history.error ? null : (history.data?.rows ?? null)}
              rowKey={(r) => r.id}
              load={async (signal) => (await readHistory(signal)).rows}
              error={history.error?.userMessage}
              onRetry={() => void history.refetch()}
              columns={[
                {
                  ...fact<Run>(
                    "date",
                    "Uploaded on",
                    (r) => formatDateTime(r.createdAt),
                    (r) => r.createdAt,
                  ),
                  primary: true,
                },
                fact("type", "Type", (r) => r.kind.replaceAll("_", " ")),
                fact("status", "Status", (r) => formatStatus(r.status)),
                fact(
                  "rows",
                  "Rows",
                  (r) => String(r.rowCount),
                  (r) => r.rowCount,
                ),
                fact(
                  "accepted",
                  "Accepted",
                  (r) => String(r.accepted),
                  (r) => r.accepted,
                ),
                fact(
                  "failed",
                  "Failed",
                  (r) => String(r.failed),
                  (r) => r.failed,
                ),
                fact("next", "Next step", (r) =>
                  r.failed ? "Fix rejected rows" : "Review uploaded records",
                ),
              ]}
              filters={[
                {
                  key: "status",
                  label: "Status",
                  value: (r) => formatStatus(r.status),
                },
                ...dateFilters<Run>((r) => r.createdAt),
              ]}
              detail={(run) => (
                <Errors
                  errors={run.errors}
                  kind={kind}
                  load={async (signal) => {
                    const current = (await readHistory(signal)).rows.find(
                      (r) => r.id === run.id,
                    );
                    if (!current)
                      throw new Error(
                        "This upload is no longer available. Refresh the list.",
                      );
                    return current.errors;
                  }}
                />
              )}
            />
          </div>
        </Card>
      )}
      {business && (
        <a
          className="text-sm underline"
          href={kind === "targets" ? "/sales" : "/master-data"}
        >
          {kind === "targets"
            ? "Review sales against targets"
            : "Review product and pricing setup"}
        </a>
      )}
    </div>
  );
}

export function ImportsWorkspace(_props: { setupMessage: string }) {
  void _props;
  const { can } = usePermissions();
  const { profile, me } = useSession();
  const [selected, setSelected] = useState<Kind | null>(null);
  const options = useApi<{ kinds: Kind[]; unavailable: Kind[] }>(
    profile?.active ? ["imports", "options"] : null,
    "/api/v1/imports/options",
  );
  const available = TASKS.filter((t) =>
    t.kind === "targets"
      ? can("target.manage")
      : t.kind === "prices" || t.kind === "store_upload"
        ? can("masterdata.manage")
        : options.data?.kinds.includes(t.kind),
  );
  const active = available.some((t) => t.kind === selected) ? selected : null;
  return (
    <div className="grid gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-medium">
          {active
            ? TASKS.find((task) => task.kind === active)?.label
            : "What do you want to load?"}
        </h2>
        {active ? (
          <button
            type="button"
            aria-label="Choose another file type"
            className="min-h-11 rounded-lg border border-border px-4 text-sm"
            onClick={() => setSelected(null)}
          >
            ← All imports
          </button>
        ) : null}
      </header>
      {options.error && <p role="alert">{options.error.userMessage}</p>}
      {!active ? (
        <p className="text-sm text-muted">
          Choose what to add, download the template, then check your file.
        </p>
      ) : null}
      <div
        className={
          active ? "hidden" : "grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
        }
      >
        {available.map((task) => (
          <button
            key={task.kind}
            type="button"
            aria-label={task.label}
            aria-pressed={active === task.kind}
            onClick={() => setSelected(task.kind)}
            className={`rounded-xl border p-4 text-left transition-colors ${active === task.kind ? "border-foreground bg-default" : "border-separator hover:bg-default"}`}
          >
            <span className="block font-medium">{task.label}</span>
            <span className="mt-2 block text-sm text-muted">
              {task.description}
            </span>
            {options.data?.unavailable.includes(task.kind) && (
              <span className="mt-2 block text-xs text-muted">
                Check only · Cannot save yet
              </span>
            )}
          </button>
        ))}
      </div>
      {active === "store_upload" && <ImportSteps />}
      {active === "store_upload" && <CustomerUpload />}
      {active && active !== "store_upload" && (
        <Loader
          key={`${profile?.id}:${me?.scope?.fingerprint}:${active}`}
          kind={active}
          unavailable={options.data?.unavailable.includes(active) ?? false}
        />
      )}
      {active && isMigration(active) && <MigrationReview />}
      {!active && <p className="text-sm text-muted">Choose a task above.</p>}
    </div>
  );
}
