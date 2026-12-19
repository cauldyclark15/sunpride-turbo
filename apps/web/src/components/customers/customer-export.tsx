"use client";

import { useEffect, useRef, useState } from "react";
import { csvText } from "../master-data/export";
import {
  collectCustomers,
  customerExportGrid,
  customerExportXlsx,
  type CustomerExportColumn,
  type CustomerExportQuery,
} from "./export";

export function CustomerExport({
  query,
  columns,
}: {
  query: CustomerExportQuery;
  columns: CustomerExportColumn[];
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function download(format: "xlsx" | "csv") {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const rows = await collectCustomers(query, controller.signal);
      const grid = customerExportGrid(columns, rows);
      const blob =
        format === "csv"
          ? new Blob([csvText(grid)], { type: "text/csv;charset=utf-8" })
          : new Blob([(await customerExportXlsx(grid)) as BlobPart], {
              type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            });
      controller.signal.throwIfAborted();
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = `customers.${format}`;
        link.click();
      } finally {
        URL.revokeObjectURL(url);
      }
      setMessage(
        `Downloaded ${rows.length.toLocaleString("en-PH")} ${rows.length === 1 ? "customer" : "customers"}.`,
      );
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(
          `${cause instanceof Error ? ("userMessage" in cause ? String(cause.userMessage) : cause.message) : "Download failed. Try again."} No file was downloaded.`,
        );
    } finally {
      request.current = null;
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-2" aria-label="Export customers" aria-busy={busy}>
      <div className="flex flex-wrap items-center gap-2">
        {(["xlsx", "csv"] as const).map((format) => (
          <button
            key={format}
            type="button"
            className="inline-flex h-10 items-center rounded-lg border border-border px-3 text-[13px] font-medium text-foreground hover:bg-default-soft disabled:opacity-50"
            disabled={busy}
            onClick={() => download(format)}
          >
            Export {format === "xlsx" ? "Excel" : "CSV"}
          </button>
        ))}
        <span className="text-[13px] text-muted">
          Includes all pages matching the current search and filters.
        </span>
      </div>
      <p role="status" className="text-[13px] text-muted">
        {busy ? "Preparing customer list…" : message}
      </p>
      {error ? (
        <p role="alert" className="text-[13px] text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
