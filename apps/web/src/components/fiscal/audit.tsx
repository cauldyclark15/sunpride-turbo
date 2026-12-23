"use client";
import { useState } from "react";
import { apiFetch, useApi } from "../../lib/api";
import {
  readAuditArchive,
  type AuditPage,
  type AuditRow,
} from "./audit-archive";
import { SetupRecords } from "../list-page/setup-records";

const displayFacts = (value: unknown) =>
  value && typeof value === "object"
    ? Object.fromEntries(
        Object.entries(value).filter(
          ([key]) =>
            key !== "id" && !key.endsWith("_id") && !key.endsWith("subject"),
        ),
      )
    : value;

/** The same complete authorized scan feeds the table and its Excel/CSV downloads. */
export function FiscalAudit({ allowed }: { allowed: boolean }) {
  const read = async (signal?: AbortSignal) =>
    readAuditArchive(
      (q) =>
        apiFetch<AuditPage>("/api/v1/fiscal/audit?" + q.toString(), { signal }),
      new URLSearchParams(),
    );
  const result = useApi<AuditRow[]>(
    allowed ? ["fiscal", "audit-table"] : null,
    async ({ signal }) => (await read(signal)).rows,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  if (!allowed) return null;
  async function archive() {
    setBusy(true);
    try {
      const fresh = await read();
      const content = JSON.stringify(fresh.rows);
      const hash = Array.from(
        new Uint8Array(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(content),
          ),
        ),
        (b) => b.toString(16).padStart(2, "0"),
      ).join("");
      const url = URL.createObjectURL(
        new Blob(
          [
            JSON.stringify(
              {
                schemaVersion: 1,
                createdAt: new Date().toISOString(),
                ...fresh,
                rowCount: fresh.rows.length,
                sha256: hash,
                hashContent: "JSON.stringify(rows), UTF-8",
              },
              null,
              2,
            ),
          ],
          { type: "application/json" },
        ),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = "Sunpride-audit-archive.json";
      a.click();
      URL.revokeObjectURL(url);
      setMessage(`Saved ${fresh.rows.length} events. No entries were deleted.`);
    } catch {
      setMessage("Could not save the archive. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="grid gap-4 rounded-xl border border-border bg-surface p-5">
      <h2 className="font-semibold">Audit search & archive</h2>
      <p className="text-sm text-muted">
        National financial audit. Original facts remain unchanged. A saved
        archive is not an off-site backup.
      </p>
      <SetupRecords
        id="fiscal-audit"
        noun="Audit events"
        rows={result.error ? null : (result.data ?? null)}
        rowKey={(r) => r.id}
        error={result.error?.userMessage}
        onRetry={() => void result.refetch()}
        load={async (signal) => (await read(signal)).rows}
        facts={[
          ["Record type", (r) => r.table_name.replaceAll("_", " "), true],
          [
            "Change",
            (r) =>
              (
                ({
                  INSERT: "Created",
                  UPDATE: "Changed",
                  DELETE: "Removed",
                }) as Record<string, string>
              )[r.action] ?? r.action,
            true,
          ],
          ["Changed by", (r) => r.actor_name ?? "System or former user", true],
          ["Recorded", (r) => r.created_at, "date"],
          ["Next step", () => "Review original facts"],
        ]}
      >
        {(r) => (
          <pre className="overflow-auto whitespace-pre-wrap">
            {JSON.stringify(
              {
                before: displayFacts(r.before_facts),
                after: displayFacts(r.after_facts),
              },
              null,
              2,
            )}
          </pre>
        )}
      </SetupRecords>
      <button
        type="button"
        className="min-h-11 w-fit rounded-lg border border-border px-3 py-2 text-sm"
        disabled={busy || !!result.error || !result.data}
        onClick={() => void archive()}
      >
        Save protected archive
      </button>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
