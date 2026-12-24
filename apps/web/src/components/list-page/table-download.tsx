"use client";
import { actionErrorMessage } from "../../lib/api/errors";
import { useEffect, useRef, useState } from "react";
import { reportCsv, type ReportColumn } from "../../lib/report-csv";

/** A plain reason the person can act on; shown as written. */
export class DownloadRefusal extends Error {}

export type TableDownload<T> = {
  /** Re-read through the existing authorized endpoint. All keeps the page's report period/tab. */
  load: (scope: "all" | "filtered", signal: AbortSignal) => Promise<T[]>;
  filtered: boolean;
  scope: string;
  note?: string;
};

export async function tableWorkbook<T>(columns: ReportColumn<T>[], rows: T[]) {
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Records", {
    views: [{ state: "frozen", xSplit: 1, ySplit: 1 }],
  });
  const grid = [
    columns.map((c) => c.label),
    ...rows.map((r) => columns.map((c) => String(c.text(r) ?? ""))),
  ];
  if (grid.some((r) => r.some((v) => v.length > 32767)))
    throw new Error("A detail is too long for Excel. Choose CSV instead.");
  sheet.addRows(grid);
  for (const [i, c] of columns.entries()) {
    const column = sheet.getColumn(i + 1);
    column.width = Math.min(45, Math.max(18, c.label.length + 4));
    column.numFmt = "@";
    column.alignment = { vertical: "top", wrapText: true };
  }
  sheet.getRow(1).font = { bold: true };
  if (columns.length)
    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: grid.length, column: columns.length },
    };
  return book.xlsx.writeBuffer();
}

export function TableDownloadButton<T>({
  config,
  columns,
  chosen,
  rowKey,
  name,
  disabled,
}: {
  config: TableDownload<T>;
  columns: ReportColumn<T>[];
  chosen: T[];
  rowKey: (row: T) => string;
  name: string;
  disabled?: boolean;
}) {
  const [state, setState] = useState<{
    open: boolean;
    busy: boolean;
    error: string;
    message: string;
    all: T[];
    filtered: T[];
  }>({
    open: false,
    busy: false,
    error: "",
    message: "",
    all: [],
    filtered: [],
  });
  const [scope, setScope] = useState("all");
  const request = useRef<AbortController | null>(null);
  const identity = `${config.scope}|${chosen.map(rowKey).join("|")}`;
  useEffect(() => {
    request.current?.abort();
    request.current = null;
    setState((old) => ({
      ...old,
      open: false,
      busy: false,
      all: [],
      filtered: [],
    }));
    return () => request.current?.abort();
  }, [identity, disabled]);
  async function open() {
    if (state.open) {
      setState((old) => ({ ...old, open: false }));
      return;
    }
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setState((old) => ({
      ...old,
      open: true,
      busy: true,
      error: "",
      message: "",
    }));
    setScope(chosen.length ? "selected" : config.filtered ? "filtered" : "all");
    try {
      const all = await config.load("all", controller.signal);
      const filtered = config.filtered
        ? await config.load("filtered", controller.signal)
        : all;
      controller.signal.throwIfAborted();
      setState({
        open: true,
        busy: false,
        error: "",
        message: "",
        all,
        filtered,
      });
    } catch (error) {
      if (!controller.signal.aborted)
        setState((old) => ({
          ...old,
          busy: false,
          error:
            error instanceof DownloadRefusal
              ? `${error.message} No file was downloaded.`
              : actionErrorMessage(
                  error,
                  "Could not prepare the download. Close Download and try again. No file was downloaded.",
                ),
        }));
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  async function download(format: "csv" | "xlsx") {
    if (request.current || state.busy) return;
    const controller = new AbortController();
    request.current = controller;
    setState((old) => ({ ...old, busy: true, error: "" }));
    try {
      // Reauthorize at the actual download, including previously selected rows.
      const fresh = await config.load(
        scope === "filtered" ? "filtered" : "all",
        controller.signal,
      );
      const selected = new Set(chosen.map(rowKey));
      const rows =
        scope === "selected"
          ? fresh.filter((r) => selected.has(rowKey(r)))
          : fresh;
      const expected =
        scope === "selected"
          ? chosen.length
          : scope === "filtered"
            ? state.filtered.length
            : state.all.length;
      if (rows.length !== expected)
        throw new Error("The list changed. Close Download and try again.");
      const bytes =
        format === "csv"
          ? reportCsv(columns, rows)
          : await tableWorkbook(columns, rows);
      controller.signal.throwIfAborted();
      const blob = new Blob([bytes as BlobPart], {
        type:
          format === "csv"
            ? "text/csv;charset=utf-8"
            : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = `${name}-${scope}.${format}`;
        a.click();
      } finally {
        URL.revokeObjectURL(url);
      }
      setState((old) => ({
        ...old,
        busy: false,
        message: `Downloaded ${rows.length.toLocaleString("en-PH")} records.`,
      }));
    } catch (e) {
      if (!controller.signal.aborted)
        setState((old) => ({
          ...old,
          busy: false,
          error: `${actionErrorMessage(e, e instanceof Error ? e.message : "Download failed. Try again.")} No file was downloaded.`,
        }));
    } finally {
      if (request.current === controller) request.current = null;
    }
  }
  return (
    <div className="relative shrink-0">
      <button
        type="button"
        className="h-12 w-full rounded-xl border border-border px-5 font-medium disabled:opacity-40"
        data-export-name={name}
        disabled={disabled}
        aria-expanded={state.open}
        onClick={() => void open()}
      >
        Download
      </button>
      {state.open && (
        <section
          aria-label="Download records"
          aria-busy={state.busy}
          className="absolute right-0 z-40 mt-2 grid max-h-[65vh] w-80 max-w-[calc(100vw-2rem)] gap-3 overflow-y-auto rounded-xl border border-border bg-surface p-4 shadow-lg"
        >
          <p className="text-sm text-muted">
            {config.note ?? "Includes every page you are allowed to see."}
          </p>
          {state.busy && <p role="status">Preparing download… Please wait.</p>}
          {!state.busy && !state.error && (
            <>
              <fieldset className="grid gap-2">
                <legend className="sr-only">Records to download</legend>
                {[
                  { key: "all", label: "All records", count: state.all.length },
                  ...(config.filtered
                    ? [
                        {
                          key: "filtered",
                          label: "Only filtered",
                          count: state.filtered.length,
                        },
                      ]
                    : []),
                  ...(chosen.length
                    ? [
                        {
                          key: "selected",
                          label: "Only selected",
                          count: chosen.length,
                        },
                      ]
                    : []),
                ].map((option) => (
                  <label
                    key={option.key}
                    className="flex min-h-11 items-center gap-2"
                  >
                    <input
                      type="radio"
                      name={`${name}-download-scope`}
                      value={option.key}
                      checked={scope === option.key}
                      onChange={() => setScope(option.key)}
                    />
                    {option.label} ({option.count.toLocaleString("en-PH")})
                  </label>
                ))}
              </fieldset>
              <div className="flex gap-2">
                {(["xlsx", "csv"] as const).map((format) => (
                  <button
                    key={format}
                    type="button"
                    className="h-11 rounded-lg border border-border px-4 font-medium"
                    onClick={() => void download(format)}
                  >
                    {format === "xlsx" ? "Excel" : "CSV"}
                  </button>
                ))}
              </div>
            </>
          )}
          {state.error && (
            <p role="alert" className="text-sm text-danger">
              {state.error}
            </p>
          )}
          {state.message && (
            <p role="status" className="text-sm">
              {state.message}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
