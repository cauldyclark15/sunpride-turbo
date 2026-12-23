"use client";
import { apiFetch } from "../../lib/api";
import { formatDate, formatStatus } from "../../lib/format";
import { formatPhp } from "../cockpit/format";
import { RecordTable, fact, dateFilters } from "../list-page/record-table";
import type { Office, Read } from "./retail-workspace";

type Props = {
  data: Office;
  from: string;
  to: string;
  busy: boolean;
  reason: string;
  transit: string;
  send: (path: string, body: Record<string, unknown>) => Promise<void>;
};
const button =
  "min-h-11 rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50";
const php = (value: string | undefined) =>
  value == null ? "Unknown" : formatPhp(Number(value), { cents: true });
const read = (data: Office, from: string, to: string, signal: AbortSignal) =>
  apiFetch<Office>("/api/v1/storepos/operations", {
    signal,
    query: { registerId: data.register.id, from, to },
  });
export function StoreReviewTables({
  data,
  from,
  to,
  busy,
  reason,
  send,
}: Props) {
  return (
    <div className="grid gap-5">
      <RecordTable<Office["reversals"][number]>
        id="store-reversals"
        scope={data.register.id}
        noun={{ one: "request", many: "requests" }}
        rows={data.reversals}
        rowKey={(r) => r.id}
        load={async (signal) => (await read(data, from, to, signal)).reversals}
        columns={[
          {
            ...fact<Office["reversals"][number]>(
              "number",
              "Receipt",
              (r) => r.number,
            ),
            primary: true,
          },
          fact("kind", "Type", (r) => (r.kind === "void" ? "Void" : "Refund")),
          fact("status", "Status", (r) =>
            r.status === "pending"
              ? "Waiting for a decision"
              : formatStatus(r.status),
          ),
          fact("reason", "Reason", (r) => r.reason),
          fact("store", "Store", () => data.register.store),
          fact("register", "Register", () => data.register.name),
          fact("next", "Next step", (r) =>
            r.status !== "pending"
              ? "View decision"
              : r.canDecide
                ? "Review request"
                : (r.decideNote ??
                  "A store manager, sales manager or approver decides this."),
          ),
        ]}
        filters={[
          {
            key: "status",
            label: "Status",
            value: (r) =>
              r.status === "pending"
                ? "Waiting for a decision"
                : formatStatus(r.status),
          },
          {
            key: "kind",
            label: "Type",
            value: (r) => (r.kind === "void" ? "Void" : "Refund"),
          },
        ]}
        actions={(r) =>
          r.canDecide && r.status === "pending" ? (
            <>
              <button
                className={button}
                disabled={busy}
                onClick={() =>
                  void send("reversals/decide", {
                    id: r.id,
                    decision: "approved",
                  })
                }
              >
                Approve {r.kind}
              </button>
              <button
                className={button}
                disabled={busy}
                onClick={() =>
                  void send("reversals/decide", {
                    id: r.id,
                    decision: "rejected",
                  })
                }
              >
                Reject
              </button>
            </>
          ) : null
        }
      />
      <RecordTable<Office["deposits"][number]>
        id="store-deposits"
        scope={data.register.id}
        noun={{ one: "deposit", many: "deposits" }}
        rows={data.deposits}
        rowKey={(r) => r.id}
        load={async (signal) => (await read(data, from, to, signal)).deposits}
        columns={[
          {
            ...fact<Office["deposits"][number]>(
              "reference",
              "Reference",
              (r) => r.reference,
            ),
            primary: true,
          },
          fact("bank", "Bank", (r) => r.bank),
          fact(
            "amount",
            "Amount",
            (r) => php(r.amount),
            (r) => Number(r.amount),
          ),
          fact("status", "Status", (r) =>
            r.status === "matched"
              ? "Matches Z-read amount · not bank confirmation"
              : formatStatus(r.status),
          ),
          fact("store", "Store", () => data.register.store),
          ...(data.deposits.some((r) => r.canDecide)
            ? [
                fact<Office["deposits"][number]>(
                  "expected",
                  "Expected",
                  (r) => (r.canDecide ? php(r.expected) : "Not available"),
                  (r) =>
                    r.canDecide && r.expected != null
                      ? Number(r.expected)
                      : null,
                ),
                fact<Office["deposits"][number]>(
                  "difference",
                  "Difference",
                  (r) => (r.canDecide ? php(r.difference) : "Not available"),
                  (r) =>
                    r.canDecide && r.difference != null
                      ? Number(r.difference)
                      : null,
                ),
              ]
            : []),
          fact("next", "Next step", (r) =>
            r.status === "needs_review" ? "Review deposit" : "View deposit",
          ),
        ]}
        filters={[
          {
            key: "status",
            label: "Status",
            value: (r) => formatStatus(r.status),
          },
          { key: "bank", label: "Bank", value: (r) => r.bank },
        ]}
        actions={(r) => (
          <>
            {r.canViewPhoto ? (
              <a
                className={button}
                href={`/api/v1/storepos/deposits/${encodeURIComponent(r.id)}/photo`}
                target="_blank"
                rel="noopener noreferrer"
              >
                View deposit slip
              </a>
            ) : null}
            {r.canDecide && r.status === "needs_review" ? (
              <>
                <button
                  className={button}
                  disabled={busy || !reason.trim()}
                  onClick={() =>
                    void send("deposits/decide", {
                      id: r.id,
                      decision: "accepted",
                      reason,
                    })
                  }
                >
                  Accept deposit difference
                </button>
                <button
                  className={button}
                  disabled={busy || !reason.trim()}
                  onClick={() =>
                    void send("deposits/decide", {
                      id: r.id,
                      decision: "investigate",
                      reason,
                    })
                  }
                >
                  Investigate
                </button>
              </>
            ) : null}
          </>
        )}
      />
    </div>
  );
}
export function StoreReadTable({
  data,
  from,
  to,
  exportJournal,
}: {
  data: Office;
  from: string;
  to: string;
  exportJournal: (read: Read) => void;
}) {
  return (
    <RecordTable<Read>
      id="store-read-journals"
      scope={`${data.register.id}:${from}:${to}`}
      noun={{ one: "reading", many: "readings" }}
      rows={data.reads}
      rowKey={(r) => r.id}
      load={async (signal) => (await read(data, from, to, signal)).reads}
      columns={[
        {
          ...fact<Read>(
            "number",
            "Reading",
            (r) => `${r.kind.toUpperCase()} read ${r.sequence}`,
          ),
          primary: true,
        },
        fact(
          "date",
          "Date",
          (r) => formatDate(r.snapshot.date),
          (r) => r.snapshot.date,
        ),
        fact("kind", "Type", (r) => `${r.kind.toUpperCase()} read`),
        fact("store", "Store", () => data.register.store),
        fact("register", "Register", () => data.register.name),
        fact(
          "sales",
          "Sales",
          (r) => php(r.snapshot.salesCentavos),
          (r) => Number(r.snapshot.salesCentavos),
        ),
        fact(
          "vat",
          "VAT",
          (r) => php(r.snapshot.vat.vatMinor),
          (r) => Number(r.snapshot.vat.vatMinor),
        ),
        fact(
          "journal",
          "Journal entries",
          (r) => String(r.snapshot.journal.length),
          (r) => r.snapshot.journal.length,
        ),
      ]}
      filters={[
        {
          key: "kind",
          label: "Type",
          value: (r) => `${r.kind.toUpperCase()} read`,
        },
        ...dateFilters<Read>((r) => r.snapshot.date),
      ]}
      detail={(r) => (
        <dl className="grid gap-2">
          {r.snapshot.tenders.map((t, i) => (
            <div key={i}>
              <dt>{t.label}</dt>
              <dd>{php(t.amount)}</dd>
            </div>
          ))}
        </dl>
      )}
      actions={(r) => (
        <button className={button} onClick={() => exportJournal(r)}>
          Export journal for Excel
        </button>
      )}
    />
  );
}
export function StoreReplenishmentTable({
  data,
  from,
  to,
  busy,
  transit,
  send,
}: Props) {
  return (
    <RecordTable<Office["replenishments"][number]>
      id="store-replenishments"
      scope={data.register.id}
      noun={{ one: "suggestion", many: "suggestions" }}
      rows={data.replenishments}
      rowKey={(r) => r.id}
      load={async (signal) =>
        (await read(data, from, to, signal)).replenishments
      }
      columns={[
        {
          ...fact<Office["replenishments"][number]>(
            "name",
            "Product",
            (r) => r.name,
          ),
          primary: true,
        },
        fact(
          "quantity",
          "Quantity",
          (r) => r.quantity,
          (r) => Number(r.quantity),
        ),
        fact("unit", "Unit", () => "Base units"),
        fact("status", "Status", (r) => formatStatus(r.status)),
        fact("store", "Store", () => data.register.store),
        fact("next", "Next step", (r) =>
          r.status !== "pending"
            ? "View decision"
            : r.transfer_id
              ? "Review transfer"
              : "Prepare warehouse transfer",
        ),
      ]}
      filters={[
        {
          key: "status",
          label: "Status",
          value: (r) => formatStatus(r.status),
        },
      ]}
      actions={(r) =>
        r.status === "pending" ? (
          <>
            {!r.transfer_id && data.canPrepare ? (
              <button
                className={button}
                disabled={busy || !transit}
                onClick={() =>
                  void send("replenishments/prepare", {
                    id: r.id,
                    inTransitLocationId: transit,
                  })
                }
              >
                Prepare warehouse transfer
              </button>
            ) : null}
            {r.transfer_id && data.canApprove && r.canDecide ? (
              <button
                className={button}
                disabled={busy}
                onClick={() =>
                  void send("replenishments/decide", {
                    id: r.id,
                    decision: "approved",
                  })
                }
              >
                Approve transfer
              </button>
            ) : null}
            {data.canApprove && r.canDecide ? (
              <button
                className={button}
                disabled={busy}
                onClick={() =>
                  void send("replenishments/decide", {
                    id: r.id,
                    decision: "rejected",
                  })
                }
              >
                Reject suggestion
              </button>
            ) : null}
          </>
        ) : null
      }
    />
  );
}
