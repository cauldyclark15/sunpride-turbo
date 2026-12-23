"use client";
import { PageHeader, Notice } from "@sunpride/ui";
import { apiFetch, useApi, useLive } from "../../../lib/api";
import {
  formatDateTime,
  formatPeriod,
  formatStatus,
} from "../../../lib/format";
import { RecordTable, fact } from "../../list-page/record-table";
import { collectTablePages } from "../../list-page/table-model";
import {
  setTableLocation,
  useTableLocation,
} from "../../list-page/table-location";
import { formatPeso } from "../peso";
import type { StockCard as StockCardData, StockCardRow } from "./types";

export async function readStockCard(
  query: Record<string, string>,
  signal?: AbortSignal,
) {
  let first: StockCardData | undefined;
  const rows = await collectTablePages(
    async (cursor) => {
      const page = await apiFetch<StockCardData>(
        "/api/v1/inventory/stock-card",
        { query: { ...query, cursor }, signal },
      );
      first ??= page;
      if (first.rowCount !== page.rowCount)
        throw new Error("The stock card changed. Try again.");
      return { rows: page.rows, next: page.nextCursor };
    },
    (r) => r.movementId,
    signal,
  );
  if (!first || rows.length !== first.rowCount)
    throw new Error("The stock card changed. Try again.");
  return { ...first, rows, nextCursor: null };
}

/** Running balances are supplied by the authority before sorting or paging. */
export function StockCard({
  productId,
  locationId,
  documentHref,
  initialFrom,
  initialTo,
}: {
  productId: string;
  locationId: string;
  documentHref?: (link: { type: string; id: string }) => string | null;
  initialFrom?: string;
  initialTo?: string;
}) {
  const location = useTableLocation();
  const from = location.get("cardFrom") ?? initialFrom ?? "";
  const to = location.get("cardTo") ?? initialTo ?? "";
  const query = {
    productId,
    locationId,
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };
  const data = useApi<StockCardData>(
    ["inventory", "stock-card", query],
    ({ signal }) => readStockCard(query, signal),
  );
  useLive(["inventory"], [["inventory", "stock-card"]]);
  const c = data.error ? undefined : data.data;
  return (
    <div className="grid min-w-0 gap-4" data-screen="stock-card">
      <PageHeader
        title={c ? `Stock card: ${c.product.name}` : "Stock card"}
        description={
          c
            ? `${c.location.name} · ${formatPeriod(c.from, c.to)}`
            : "Every movement of this product at this place."
        }
      />
      {c && !c.reconcilesToday ? (
        <Notice
          tone="danger"
          title="This card does not match today's stock. Tell the office before you count or adjust."
        />
      ) : null}
      <RecordTable<StockCardRow>
        id="stock-card"
        noun={{ one: "movement", many: "movements" }}
        rows={c?.rows ?? null}
        rowKey={(r) => r.movementId}
        rowHref={(r) => documentHref?.(r.link) ?? null}
        scope={JSON.stringify(query)}
        load={async (signal) => (await readStockCard(query, signal)).rows}
        columns={[
          {
            ...fact<StockCardRow>(
              "document",
              "Document",
              (r) => r.documentNumber,
            ),
            primary: true,
          },
          fact(
            "when",
            "When",
            (r) => formatDateTime(r.at),
            (r) => r.at,
          ),
          fact("kind", "Movement", (r) => r.label),
          fact("type", "Document type", (r) => r.documentLabel),
          fact("status", "Status", (r) => (r.reversed ? "Reversed" : "Posted")),
          fact(
            "in",
            "In",
            (r) => r.in?.display ?? "—",
            (r) => r.in?.base,
          ),
          fact(
            "out",
            "Out",
            (r) => r.out?.display ?? "—",
            (r) => r.out?.base,
          ),
          fact(
            "balance",
            "Balance",
            (r) => r.balance.display,
            (r) => r.balance.base,
          ),
          fact(
            "value",
            "Value",
            (r) => formatPeso(r.valueBalanceCentavos),
            (r) => r.valueBalanceCentavos,
          ),
          fact("note", "Note", (r) => r.note ?? "—"),
          fact(
            "statuses",
            "Status changes",
            (r) =>
              r.statusMoves
                .map(
                  (s) =>
                    `${s.delta > 0 ? "+" : ""}${s.delta} ${formatStatus(s.status)}`,
                )
                .join(", ") || "—",
          ),
        ]}
        filters={[
          { key: "kind", label: "Movement", value: (r) => r.label },
          {
            key: "status",
            label: "Status",
            value: (r) => (r.reversed ? "Reversed" : "Posted"),
          },
        ]}
        detail={(r) => {
          const href = documentHref?.(r.link);
          return href ? (
            <a href={href} className="underline">
              View document
            </a>
          ) : (
            <p>
              Use this document number when asking the office about the
              movement.
            </p>
          );
        }}
        filterPanel={{
          active: 0,
          node: (
            <>
              <label className="grid gap-1 text-sm">
                From
                <input
                  type="date"
                  value={from || c?.from || ""}
                  onChange={(e) =>
                    setTableLocation({
                      cardFrom: e.target.value || null,
                      "stock-card_page": null,
                    })
                  }
                />
              </label>
              <label className="grid gap-1 text-sm">
                To
                <input
                  type="date"
                  value={to || c?.to || ""}
                  onChange={(e) =>
                    setTableLocation({
                      cardTo: e.target.value || null,
                      "stock-card_page": null,
                    })
                  }
                />
              </label>
            </>
          ),
        }}
        error={data.error?.userMessage}
        onRetry={() => void data.refetch()}
        totals={
          c ? (
            <dl className="grid gap-2 sm:grid-cols-4">
              <div>
                <dt>Opening balance</dt>
                <dd>
                  {c.opening.quantity.display} ·{" "}
                  {formatPeso(c.opening.valueCentavos)}
                </dd>
              </div>
              <div>
                <dt>In</dt>
                <dd>{c.totals.in.display}</dd>
              </div>
              <div>
                <dt>Out</dt>
                <dd>{c.totals.out.display}</dd>
              </div>
              <div>
                <dt>Closing balance</dt>
                <dd>
                  {c.closing.quantity.display} ·{" "}
                  {formatPeso(c.closing.valueCentavos)}
                </dd>
              </div>
            </dl>
          ) : undefined
        }
      />
    </div>
  );
}
