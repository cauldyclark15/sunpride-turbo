"use client";

import { useState } from "react";
import { mutate, useApi } from "@/lib/api";
import { RecordTable, dateFilters } from "../../list-page/record-table";
import { Drawer } from "../../cockpit/kit/drawer";
import { readReceipts, receiptColumns, privilegeWords } from "./receipt-table";
import { ReceiptPreview } from "./receipt-preview";
import type { JournalEntry, ReceiptModel, ReceiptRow } from "./receipt-types";

export const REPRINT_REASONS = [
  "Customer asked for a copy",
  "Printer jammed",
  "Paper ran out",
  "Print was faint or cut off",
  "Other",
] as const;

const when = (iso: string) =>
  new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Manila",
  }).format(new Date(iso));

/** What the e-journal says happened, in plain words. */
export function journalWords(e: JournalEntry): string {
  switch (e.entry_kind) {
    case "printed":
      return "Printed";
    case "reprinted":
      return `Reprinted (copy ${e.copy_number})`;
    case "voided":
      return "Voided";
    default:
      return "Spoiled";
  }
}

/** Queue first: newest receipts, search by number or buyer. */
export function ReceiptList({
  rows,
  selectedId,
  onSelect,
  query,
  load = readReceipts,
  loading = false,
  error,
  onRetry,
}: {
  rows: ReceiptRow[];
  selectedId: string | null;
  onSelect: (row: ReceiptRow) => void;
  query: string;
  onQuery: (q: string) => void;
  load?: (signal: AbortSignal) => Promise<ReceiptRow[]>;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
}) {
  return (
    <section aria-label="Receipts" className="grid content-start gap-3">
      <RecordTable<ReceiptRow>
        id="receipts"
        noun={{ one: "receipt", many: "receipts" }}
        rows={loading || error ? null : rows}
        columns={receiptColumns.map((c) =>
          c.key === "number"
            ? {
                ...c,
                render: (r) => (
                  <span aria-current={r.id === selectedId}>
                    {r.documentNumber}
                  </span>
                ),
              }
            : c,
        )}
        rowKey={(r) => r.id}
        onRow={onSelect}
        load={load}
        loading={loading}
        error={error}
        onRetry={onRetry}
        initialParams={new URLSearchParams({ receipts_q: query })}
        filters={[
          {
            key: "status",
            label: "Status",
            value: (r) => (r.voided ? "Voided" : "Valid"),
          },
          {
            key: "discount",
            label: "Discount",
            value: (r) => privilegeWords(r.privilegeType),
          },
          {
            key: "person",
            label: "Seller",
            value: (r) => r.sellerName ?? "Not set",
          },
          { key: "area", label: "Area", value: (r) => r.areaName ?? "Not set" },
          ...dateFilters<ReceiptRow>((r) => r.issuedAt),
        ]}
      />
    </section>
  );
}

/** One primary action: Reprint. Every reprint needs a reason and is written to the e-journal. */
export function ReprintPanel({
  model,
  journal,
  busy,
  message,
  onReprint,
  choices = [...REPRINT_REASONS],
}: {
  model: ReceiptModel;
  journal: JournalEntry[];
  busy: boolean;
  message: string;
  onReprint: (reason: string) => void;
  choices?: string[];
}) {
  const [choice, setChoice] = useState<string>("");
  const selectedChoice = choices.includes(choice)
    ? choice
    : (choices[0] ?? "Other");
  const [note, setNote] = useState("");
  const other = selectedChoice === "Other";
  const reason = other ? note.trim() : selectedChoice;
  const blocked = model.status === "voided";
  return (
    <section
      aria-label="Reprint"
      className="grid gap-3 rounded-2xl bg-white p-4"
    >
      <h2 className="text-lg font-bold">Reprint this receipt</h2>
      {blocked ? (
        <p className="rounded-lg bg-danger-soft p-2">
          This receipt was voided. A voided receipt can be shown but not
          reprinted as valid.
        </p>
      ) : null}
      <label className="grid gap-1">
        <span className="text-xs font-medium uppercase text-muted">
          Why are you printing it again?
        </span>
        <select
          value={selectedChoice}
          onChange={(e) => setChoice(e.target.value)}
          className="min-h-12 rounded-[10px] border border-field-border bg-field-background px-3 text-base"
        >
          {[...new Set([...choices, "Other"])].map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </label>
      {other ? (
        <label className="grid gap-1">
          <span className="text-xs font-medium uppercase text-muted">
            Write the reason
          </span>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="min-h-12 rounded-[10px] border border-field-border bg-field-background px-3 text-base"
          />
        </label>
      ) : null}
      {other && !reason ? (
        <p role="alert" className="text-danger">
          Write the reason first.
        </p>
      ) : null}
      <button
        type="button"
        disabled={busy || blocked || !reason}
        onClick={() => onReprint(reason)}
        className="min-h-14 rounded-2xl bg-[#EF5706] px-6 text-lg font-bold text-white disabled:opacity-50"
      >
        {busy ? "Printing…" : "Reprint copy"}
      </button>
      {message ? <p role="status">{message}</p> : null}
      <div>
        <h3 className="text-xs font-medium uppercase text-muted">
          E-journal for this receipt
        </h3>
        {journal.length === 0 ? (
          <p className="text-muted">Nothing printed or reprinted yet.</p>
        ) : (
          <ol className="grid gap-1">
            {journal.map((e) => (
              <li key={e.seq} className="flex flex-wrap gap-2">
                <span className="font-medium">{journalWords(e)}</span>
                <span className="text-muted">{when(e.occurred_at)}</span>
                {e.actor_name ? <span>{e.actor_name}</span> : null}
                {e.reason ? (
                  <span className="text-muted">— {e.reason}</span>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

type PrintResponse = { model: ReceiptModel; journal: JournalEntry[] };
type ReprintResponse = PrintResponse & { eventId: string };

/** Receipts: find a receipt, see it exactly as printed, reprint with a reason. Exported, not mounted (NAV lane mounts it). */
export function ReceiptsScreen({
  onPrint = () => window.print(),
}: {
  onPrint?: (model: ReceiptModel) => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ReceiptRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const list = useApi<{ receipts: ReceiptRow[]; hasMore: boolean }>(
    ["fiscal", "receipts", "table"],
    async ({ signal }) => ({
      receipts: await readReceipts(signal),
      hasMore: false,
    }),
  );
  const reasonChoices = useApi<{ rows: { code: string; name: string }[] }>(
    ["masters", "reprint-choices"],
    "/api/v1/masters/reprint-choices",
  );
  const detail = useApi<PrintResponse>(
    selected ? ["fiscal", "receipt", selected.id] : null,
    selected ? `/api/v1/fiscal/receipts/${selected.id}/print-model` : "",
  );
  async function reprint(reason: string) {
    if (!selected) return;
    setBusy(true);
    setMessage("");
    try {
      const done = await mutate<ReprintResponse>(
        `/api/v1/fiscal/receipts/${selected.id}/reprint`,
        { reason },
        {
          invalidate: [
            ["fiscal", "receipt", selected.id],
            ["fiscal", "receipts"],
          ],
        },
      );
      setMessage(`${done.model.copy.label} saved in the e-journal.`);
      onPrint(done.model);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not reprint. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid min-w-0 gap-4 p-4">
      <ReceiptList
        rows={list.data?.receipts ?? []}
        selectedId={selected?.id ?? null}
        onSelect={setSelected}
        query={query}
        onQuery={setQuery}
        loading={!list.data && !list.error}
        error={list.error?.userMessage}
        onRetry={() => void list.refetch()}
      />
      <Drawer
        open={!!selected && !list.error}
        title={selected?.documentNumber ?? "Receipt"}
        onClose={() => setSelected(null)}
        wide
      >
        {!selected ? (
          <p className="rounded-2xl bg-white p-6 text-muted">
            Pick a receipt on the left to see it as printed.
          </p>
        ) : detail.error ? (
          <p role="alert">
            Could not open this receipt. {detail.error.userMessage}
          </p>
        ) : !detail.data ? (
          <p>Opening receipt…</p>
        ) : (
          <>
            <ReceiptPreview model={detail.data.model} />
            <ReprintPanel
              model={detail.data.model}
              journal={detail.data.journal}
              busy={busy}
              message={message}
              onReprint={reprint}
              choices={reasonChoices.data?.rows.map((r) => r.name) ?? []}
            />
          </>
        )}
      </Drawer>
    </div>
  );
}
