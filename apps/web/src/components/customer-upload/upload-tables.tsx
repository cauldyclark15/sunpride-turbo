"use client";

import { RecordTable, fact, dateFilters } from "../list-page/record-table";
import { formatDateTime } from "../../lib/format";
import { apiFetch } from "../../lib/api";
import { readTableResult } from "../list-page/read-table";
import {
  CUSTOMER_COLUMNS,
  CUSTOMER_UPLOAD_API,
  STATUS_LABEL,
  columnLabel,
  errorIndex,
  type UploadError,
  type UploadRow,
  type RunRow,
  type RunSummary,
} from "../../lib/customer-upload";

export const readCustomerUploadHistory = (signal?: AbortSignal) =>
  readTableResult<{ rows: RunSummary[]; next: string | null }, RunSummary>(
    `${CUSTOMER_UPLOAD_API}/runs`,
    {},
    (p) => p,
    (r) => r.id,
    signal,
  );
export const readCustomerUploadRows = async (
  id: string,
  signal?: AbortSignal,
) =>
  (
    await apiFetch<{ rows: RunRow[] }>(`${CUSTOMER_UPLOAD_API}/runs/${id}`, {
      signal,
    })
  ).rows;

export function UploadErrorTable({
  errors,
  id = "customer-errors",
  load,
}: {
  errors: UploadError[];
  id?: string;
  load?: (signal: AbortSignal) => Promise<UploadError[]>;
}) {
  if (!errors.length) return null;
  type Row = UploadError & { index: number };
  return (
    <RecordTable<Row>
      id={id}
      noun={{ one: "problem", many: "problems" }}
      rows={errors.map((r, index) => ({ ...r, index }))}
      rowKey={(r) => String(r.index)}
      load={async (signal) =>
        (load ? await load(signal) : errors).map((r, index) => ({
          ...r,
          index,
        }))
      }
      columns={[
        {
          ...fact<Row>(
            "row",
            "Row",
            (r) => (r.rowNumber > 1 ? String(r.rowNumber) : "File"),
            (r) => r.rowNumber,
          ),
          primary: true,
        },
        fact("field", "Field", (r) => r.label ?? columnLabel(r.column)),
        fact("value", "Entered value", (r) => r.value ?? ""),
        fact("status", "Status", () => "Please fix"),
        fact("next", "What to fix", (r) => r.message),
      ]}
      filters={[
        {
          key: "field",
          label: "Field",
          value: (r) => r.label ?? columnLabel(r.column),
        },
      ]}
      downloadColumns={[
        { label: "Row", text: (r) => r.rowNumber },
        { label: "Field", text: (r) => r.label ?? columnLabel(r.column) },
        { label: "Entered value", text: (r) => r.value },
        { label: "What to fix", text: (r) => r.message },
        { label: "Code", text: (r) => r.code },
      ]}
    />
  );
}

export function UploadPreviewTable({
  rows,
  errors,
  actions,
  errorsOnly,
  onErrorsOnly,
}: {
  rows: UploadRow[];
  errors: UploadError[];
  actions?: Map<number, "new" | "update">;
  errorsOnly: boolean;
  onErrorsOnly?: (value: boolean) => void;
}) {
  const index = errorIndex(errors);
  const shown = rows.filter((r) => !errorsOnly || index.has(r.rowNumber));
  const bad = new Set(errors.map((e) => e.column));
  const columns = errorsOnly
    ? CUSTOMER_COLUMNS.filter(
        (c) => c.id === "code" || c.id === "customerName" || bad.has(c.id),
      )
    : CUSTOMER_COLUMNS;
  const messages = (r: UploadRow) =>
    [...(index.get(r.rowNumber)?.values() ?? [])].flat();
  return (
    <RecordTable<UploadRow>
      id="customer-preview"
      noun={{ one: "row", many: "rows" }}
      rows={shown}
      rowKey={(r) => String(r.rowNumber)}
      load={async (_signal, scope) => (scope === "all" ? rows : shown)}
      columns={[
        {
          ...fact<UploadRow>(
            "row",
            "Row",
            (r) => String(r.rowNumber),
            (r) => r.rowNumber,
          ),
          primary: true,
        },
        fact("result", "Result", (r) =>
          messages(r).length
            ? `${messages(r).length} problem${messages(r).length === 1 ? "" : "s"}`
            : actions?.get(r.rowNumber) === "update"
              ? "Update"
              : "New",
        ),
        ...columns.map((c) => ({
          ...fact<UploadRow>(
            c.id,
            columnLabel(c.id),
            (r) => r.values[c.id] ?? "",
          ),
          render: (r: UploadRow) => {
            const issues = index.get(r.rowNumber)?.get(c.id);
            return (
              <span
                data-column={c.id}
                data-error={issues?.[0]?.code}
                title={issues?.map((e) => e.message).join("\n")}
                className={issues?.length ? "font-medium text-danger" : ""}
              >
                {r.values[c.id] || (issues?.length ? "(blank)" : "")}
              </span>
            );
          },
        })),
        fact(
          "next",
          "What to fix",
          (r) =>
            messages(r)
              .map((e) => `${e.label ?? columnLabel(e.column)}: ${e.message}`)
              .join("; ") || "Ready to import",
        ),
      ]}
      filters={[
        {
          key: "result",
          label: "Result",
          value: (r) =>
            messages(r).length
              ? "Please fix"
              : actions?.get(r.rowNumber) === "update"
                ? "Update"
                : "New",
        },
      ]}
      filterPanel={
        onErrorsOnly
          ? {
              active: Number(errorsOnly),
              node: (
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={errorsOnly}
                    onChange={(e) => onErrorsOnly(e.target.checked)}
                  />
                  Show only rows with problems
                </label>
              ),
            }
          : undefined
      }
      externalFilters={
        errorsOnly && onErrorsOnly
          ? [
              {
                key: "errors",
                label: "Rows with problems",
                clear: () => onErrorsOnly(false),
              },
            ]
          : []
      }
      onClearExternal={() => onErrorsOnly?.(false)}
    />
  );
}

export function UploadHistoryTable({
  rows,
  onOpen,
  load = async () => rows,
  error,
  onRetry,
}: {
  rows: RunSummary[];
  onOpen: (id: string) => void;
  load?: (signal: AbortSignal) => Promise<RunSummary[]>;
  error?: string;
  onRetry?: () => void;
}) {
  return (
    <RecordTable<RunSummary>
      id="customer-upload-history"
      noun={{ one: "upload", many: "uploads" }}
      rows={error ? null : rows}
      rowKey={(r) => r.id}
      onRow={(r) => onOpen(r.id)}
      load={load}
      error={error}
      onRetry={onRetry}
      columns={[
        {
          ...fact<RunSummary>("file", "File", (r) => r.fileName),
          primary: true,
        },
        fact(
          "date",
          "Uploaded on",
          (r) => formatDateTime(r.createdAt),
          (r) => r.createdAt,
        ),
        fact("person", "Uploaded by", (r) => r.actorName ?? "Not set"),
        fact("status", "Status", (r) => STATUS_LABEL[r.status]),
        ...(
          [
            ["rowCount", "Rows"],
            ["created", "New"],
            ["updated", "Updated"],
            ["failed", "Failed"],
          ] as const
        ).map(([key, label]) =>
          fact<RunSummary>(
            key,
            label,
            (r) => String(r[key]),
            (r) => r[key],
          ),
        ),
        fact("next", "Next step", (r) =>
          r.failed ? "Fix rejected rows" : "Review uploaded records",
        ),
      ]}
      filters={[
        {
          key: "status",
          label: "Status",
          value: (r) => STATUS_LABEL[r.status],
        },
        {
          key: "person",
          label: "Uploaded by",
          value: (r) => r.actorName ?? "Not set",
        },
        ...dateFilters<RunSummary>((r) => r.createdAt),
      ]}
    />
  );
}

export function UploadResultTable({
  run,
  rows,
}: {
  run: RunSummary;
  rows: RunRow[] | null;
}) {
  const extras = [
    ...new Set(
      (rows ?? []).flatMap((r) =>
        Object.keys(r.values).filter((key) =>
          key.startsWith("customFields.cf_"),
        ),
      ),
    ),
  ];
  return (
    <RecordTable<RunRow>
      id="customer-upload-result"
      scope={run.id}
      noun={{ one: "row", many: "rows" }}
      rows={rows}
      rowKey={(r) => String(r.rowNumber)}
      load={(signal) => readCustomerUploadRows(run.id, signal)}
      columns={[
        {
          ...fact<RunRow>(
            "row",
            "Row",
            (r) => String(r.rowNumber),
            (r) => r.rowNumber,
          ),
          primary: true,
        },
        ...CUSTOMER_COLUMNS.map((c) =>
          fact<RunRow>(c.id, columnLabel(c.id), (r) => r.values[c.id] ?? ""),
        ),
        ...extras.map((key) =>
          fact<RunRow>(
            key,
            `Additional information [${key.slice(13)}]`,
            (r) => r.values[key] ?? "",
          ),
        ),
        fact(
          "status",
          "Status",
          (r) =>
            ({ pending: "Pending", succeeded: "Saved", failed: "Please fix" })[
              r.status
            ],
        ),
        fact("action", "Action", (r) =>
          r.action === "update"
            ? "Update"
            : r.action === "new"
              ? "New"
              : "None",
        ),
        fact(
          "next",
          "What to fix",
          (r) =>
            r.errors
              .map((e) => `${e.label ?? columnLabel(e.column)}: ${e.message}`)
              .join("; ") ||
            (r.status === "pending"
              ? "Wait for processing"
              : "Review saved customer"),
        ),
      ]}
      filters={[
        {
          key: "status",
          label: "Status",
          value: (r) =>
            ({ pending: "Pending", succeeded: "Saved", failed: "Please fix" })[
              r.status
            ],
        },
        {
          key: "action",
          label: "Action",
          value: (r) =>
            r.action === "update"
              ? "Update"
              : r.action === "new"
                ? "New"
                : "None",
        },
      ]}
    />
  );
}
