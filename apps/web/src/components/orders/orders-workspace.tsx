"use client";
import { formatDateTime } from "../../lib/format";

import { ListPage } from "../list-page/list-page";
import {
  useTableLocation,
  setTableLocation,
} from "../list-page/table-location";
import { orderColumns, readOrderTable } from "./table";
import { Button } from "@heroui/react";
import Link from "next/link";
import { FormField } from "@sunpride/ui";
import { NumberOverview, ShortRow, categoryCounts } from "../page-visuals";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { apiFetch, mutate, useApi, useLive } from "../../lib/api";
import { formatDate, formatDateRange } from "../cockpit/format";
import { usePermissions } from "../../lib/auth";
import { manilaToday } from "../../lib/outside-calls";
import {
  creditExposureLines,
  creditLabel,
  money,
  stage,
  type OrderDetail,
  type OrderPage,
} from "./model";

type TargetContext = {
  kpis: { key: string; value: number | null; target?: number | null }[];
};
type Options = Record<
  "people" | "customers" | "channels" | "territories",
  { value: string; label: string }[]
>;
type FieldReview = {
  rows: {
    id: string;
    storeName: string;
    salespersonName: string;
    serviceDate: string;
    status: string;
    reason: string;
  }[];
  total: number;
  truncated: boolean;
};
type Filters = {
  from: string;
  to: string;
  status: string;
  salesperson: string;
  customer: string;
  channel: string;
  territory: string;
  q: string;
  view: string;
};
const ORDER_FILTER_LABELS: Record<string, string> = {
  from: "From",
  to: "To",
  status: "Status",
  salesperson: "Salesperson",
  customer: "Customer",
  channel: "Channel",
  territory: "Territory",
  view: "View",
};
const initial = (): Filters => ({
  from: `${manilaToday().slice(0, 7)}-01`,
  to: manilaToday(),
  status: "",
  salesperson: "",
  customer: "",
  channel: "",
  territory: "",
  q: "",
  view: "",
});
/** CROSS r6: a shared /orders?status=…&view=… link applies its filters on load (unknown keys ignored). */
export function filtersFromSearch(search: string): Filters {
  const base = initial();
  const params = new URLSearchParams(search);
  for (const key of Object.keys(base) as (keyof Filters)[]) {
    const value = params.get(key);
    if (value !== null && value.trim()) base[key] = value.trim();
  }
  return base;
}
/** WEB-106: "1 captured phone order …" / "2 captured phone orders …". */
export const fieldReviewHeading = (n: number) =>
  `${n} captured phone order${n === 1 ? "" : "s"} waiting for commercial review`;

export const SAVED_VIEWS = [
  "Waiting for my approval",
  "Today",
  "Over credit",
  "Rejected this week",
] as const;
export function savedView(name: string): Partial<Filters> {
  const today = manilaToday();
  const monday = new Date(`${today}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  if (name === "Waiting for my approval")
    return { view: "waiting", status: "pending_approval" };
  if (name === "Today") return { view: "", from: today, to: today, status: "" };
  if (name === "Over credit") return { view: "over", status: "" };
  return {
    view: "rejected",
    status: "rejected",
    from: monday.toISOString().slice(0, 10),
    to: today,
  };
}
function queryFor(filters: Filters, cursor?: string) {
  return Object.fromEntries(
    Object.entries({ ...filters, cursor }).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === "string" && entry[1].length > 0,
    ),
  );
}

/** Which orders need a decision, and what is keeping booked sales from moving? */
export function OrdersWorkspace({
  initialOrderId = null,
}: { initialOrderId?: string | null } = {}) {
  const { can } = usePermissions();
  const location = useTableLocation();
  const filters = filtersFromSearch(
    location.toString() ||
      (typeof window === "undefined" ? "" : window.location.search),
  );
  const pageNumber = Math.max(1, Number(location.get("page")) || 1);
  const [selected, setSelected] = useState<string | null>(initialOrderId);
  const closeDrawer = useCallback(() => setSelected(null), []);
  const params = queryFor(filters);
  const list = useApi<OrderPage>(
    can("report.read") ? ["orders", "list", params] : null,
    ({ signal }) => readOrderTable(params, signal),
  );
  const wholeSalesView =
    !filters.status &&
    !filters.salesperson &&
    !filters.customer &&
    !filters.territory &&
    !filters.q &&
    !filters.view;
  const targetQuery = {
    from: filters.from,
    to: filters.to,
    channel: filters.channel || undefined,
    groupBy: "channel",
  };
  const targetContext = useApi<TargetContext>(
    can("report.read") && wholeSalesView
      ? ["orders", "target-context", targetQuery]
      : null,
    ({ signal }) =>
      apiFetch("/api/v1/analytics/sales", { query: targetQuery, signal }),
  );
  const options = useApi<Options>(
    can("report.read") ? ["orders", "filter-options"] : null,
    "/api/v1/orders/filter-options",
  );
  const review = useApi<FieldReview>(
    can("report.read") ? ["orders", "field-review"] : null,
    "/api/v1/orders/field-review",
  );
  const retryKeys = useRef(new Map<string, string>());
  const [retryError, setRetryError] = useState("");
  const [retryBusy, setRetryBusy] = useState<string | null>(null);
  async function retryField(id: string) {
    if (retryBusy) return;
    const key = retryKeys.current.get(id) ?? crypto.randomUUID();
    retryKeys.current.set(id, key);
    setRetryBusy(id);
    setRetryError("");
    try {
      await mutate(
        "/api/v1/orders/field-review/retry",
        { id, idempotencyKey: key },
        { invalidate: [["orders"]] },
      );
      retryKeys.current.delete(id);
    } catch (e) {
      setRetryError(
        e instanceof Error
          ? "userMessage" in e
            ? String(e.userMessage)
            : e.message
          : "Retry was not queued",
      );
    } finally {
      setRetryBusy(null);
    }
  }
  useLive(["orders", "analytics"], [["orders"]]);
  if (!can("report.read")) return null;
  const data = list.error ? undefined : list.data;
  const summary = data?.summary;
  const target = !targetContext.error
    ? (targetContext.data?.kpis.find((k) => k.key === "target")?.value ??
      targetContext.data?.kpis.find((k) => k.key === "sales")?.target ??
      null)
    : null;
  function apply(next: Filters) {
    setTableLocation({
      ...Object.fromEntries(
        Object.entries(next).map(([key, value]) => [key, value || null]),
      ),
      page: null,
    });
    setSelected(null);
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const next = { ...filters, view: "" };
    for (const key of Object.keys(filters) as (keyof Filters)[])
      if (form.has(key)) next[key] = String(form.get(key) ?? "");
    apply(next);
  }
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5 text-foreground [&_input]:text-foreground [&_select]:text-foreground">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Orders</h2>
          {can("admin.manage") ? (
            <Link
              href="/admin?section=record-data&records=orders"
              className="text-sm underline"
            >
              Mark orders as live or test data
            </Link>
          ) : null}
        </div>
        <Link className="text-sm underline" href="/outside-calls">
          Encode an outside-call PO
        </Link>
      </header>
      {!list.error && (
        <NumberOverview
          label="Order numbers"
          tiles={[
            {
              label: "Booked value",
              value: summary ? money(summary.totalCentavos) : "—",
              detail:
                summary?.totalCentavos != null && summary.priorCentavos != null
                  ? `${money(summary.totalCentavos - summary.priorCentavos)} vs prior`
                  : "Prior comparison unavailable",
            },
            {
              label: "Orders",
              value: summary?.count.toLocaleString("en-PH") ?? "—",
              detail: "Selected period & filters",
            },
            {
              label: "Waiting for approval",
              value: summary?.waiting.toLocaleString("en-PH") ?? "—",
            },
            {
              label: "Missing prices",
              value: summary?.unpriced.toLocaleString("en-PH") ?? "—",
            },
          ]}
          chart={{
            label: `Status · matching orders (${summary?.count ?? "—"})`,
            data: categoryCounts(data?.rows ?? [], (r) => stage(r.status)),
          }}
        />
      )}
      {(review.error || options.error || retryError) && (
        <p role="alert">
          {retryError || review.error?.message || options.error?.message}
        </p>
      )}
      {!review.error && !!review.data?.total && (
        <section
          aria-label="Field order review"
          className="rounded-xl border border-border p-4"
        >
          <h3 className="font-medium">
            {review.data.total} phone orders to review
          </h3>
          <ul className="mt-2 grid gap-2">
            {review.data.rows.map((r) => (
              <li key={r.id}>
                <ShortRow
                  name={r.storeName}
                  meta={r.salespersonName}
                  amount="Unknown"
                  status="Review"
                >
                  <div>
                    <p>
                      {r.storeName} · {r.salespersonName} ·{" "}
                      {formatDate(r.serviceDate)}
                    </p>
                    <p className="text-xs text-muted">{r.reason}</p>
                  </div>
                  {r.status === "review" && can("order.encode") && (
                    <Button
                      variant="outline"
                      size="sm"
                      isDisabled={!!retryBusy}
                      onPress={() => void retryField(r.id)}
                    >
                      Retry after setup
                    </Button>
                  )}
                </ShortRow>
              </li>
            ))}
          </ul>
          {review.data.truncated && (
            <p className="text-sm text-muted">
              Review these 100; more orders may remain.
            </p>
          )}
        </section>
      )}
      <div aria-label="Saved order views" className="flex flex-wrap gap-2">
        {SAVED_VIEWS.map((name) => (
          <Button
            key={name}
            variant="outline"
            size="sm"
            onPress={() => apply({ ...initial(), ...savedView(name) })}
          >
            {name}
          </Button>
        ))}
      </div>
      <ListPage
        noun={{ one: "order", many: "orders" }}
        rows={data?.rows ?? null}
        total={data?.summary.count ?? null}
        paginate
        page={pageNumber}
        onPage={(n) => setTableLocation({ page: n > 1 ? String(n) : null })}
        q={filters.q}
        onSearch={(q) => apply({ ...filters, q })}
        searchPlaceholder="Name or order"
        columns={orderColumns}
        rowKey={(r) => r.id}
        onRow={(r) => setSelected(r.id)}
        loading={!data && !list.error}
        error={
          list.error ? list.error.userMessage || list.error.message : undefined
        }
        onRetry={() => void list.refetch()}
        selectionScope={JSON.stringify(filters)}
        activeFilters={Object.entries(filters)
          .filter(
            ([key, value]) =>
              key !== "q" &&
              !!value &&
              ((key !== "from" && key !== "to") || value !== initial()[key]),
          )
          .map(([key, value]) => ({
            key,
            label: `${ORDER_FILTER_LABELS[key] ?? key}: ${key === "from" || key === "to" ? formatDate(value) : key === "status" ? stage(value) : (options.data?.[({ salesperson: "people", customer: "customers", channel: "channels", territory: "territories" } as const)[key as "salesperson"]]?.find((o) => o.value === value)?.label ?? value)}`,
            clear: () =>
              apply({
                ...filters,
                [key]: key === "from" || key === "to" ? initial()[key] : "",
              }),
          }))}
        onClearFilters={() => apply(initial())}
        onClearAll={() => apply(initial())}
        download={{
          scope: JSON.stringify(filters),
          filtered: Object.entries(filters).some(
            ([key, value]) => !["from", "to"].includes(key) && !!value,
          ),
          note: "All records includes every permitted order in the chosen period.",
          load: async (scope, signal) =>
            (
              await readOrderTable(
                scope === "all"
                  ? { from: filters.from, to: filters.to }
                  : queryFor(filters),
                signal,
              )
            ).rows,
        }}
        exportName="orders"
        filterPanel={{
          active: Object.values(filters).filter(Boolean).length,
          node: (
            <form
              data-telemetry-id="orders_1"
              onSubmit={submit}
              className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4"
              aria-label="Order filters"
              key={JSON.stringify(filters)}
            >
              <FormField label="From">
                <input type="date" name="from" defaultValue={filters.from} />
              </FormField>
              <FormField label="To">
                <input type="date" name="to" defaultValue={filters.to} />
              </FormField>
              <FormField label="Status">
                <select name="status" defaultValue={filters.status}>
                  <option value="">All</option>
                  {[
                    "draft",
                    "submitted",
                    "pending_approval",
                    "approved",
                    "posted",
                    "fulfilled",
                    "rejected",
                    "voided",
                    "sent_to_sap",
                    "review_required",
                  ].map((s) => (
                    <option key={s} value={s}>
                      {stage(s)}
                    </option>
                  ))}
                </select>
              </FormField>
              {(
                [
                  ["channel", "Channel", "channels"],
                  ["salesperson", "Salesperson", "people"],
                  ["customer", "Customer", "customers"],
                  ["territory", "Territory", "territories"],
                ] as const
              ).map(([key, label, source]) => (
                <FormField key={key} label={label}>
                  <select name={key} defaultValue={filters[key]}>
                    <option value="">All</option>
                    {options.data?.[source].map((x) => (
                      <option key={x.value} value={x.value}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                </FormField>
              ))}
              <Button type="submit">Apply filters</Button>
            </form>
          ),
        }}
      >
        {/* Period comparisons and trend stay above the shared table. */}
        {!list.error ? (
          <details
            aria-label="Order summary"
            className="rounded-xl border border-border p-4"
          >
            <summary className="cursor-pointer text-[13px] font-medium">
              Targets & booked trend
            </summary>
            <p className="my-3 text-[13px] text-muted">
              Captured orders are not invoiced revenue.
            </p>
            <div
              className="grid gap-3 sm:grid-cols-4"
              aria-label="Order control summary"
            >
              <div className="rounded-xl border border-border p-4">
                <p className="text-sm text-muted">Booked value</p>
                <strong>
                  {summary ? money(summary.totalCentavos) : "Loading…"}
                </strong>
                <p className="text-xs text-muted">
                  Prior period:{" "}
                  {summary ? money(summary.priorCentavos) : "Loading…"}
                </p>
                <p className="text-xs text-muted">
                  {!wholeSalesView
                    ? "Targets apply to the unfiltered sales view."
                    : `Target: ${money(target)}`}
                </p>
                {wholeSalesView &&
                  target !== null &&
                  target > 0 &&
                  summary?.totalCentavos != null && (
                    <p className="text-xs text-muted">
                      {((summary.totalCentavos / target) * 100).toFixed(1)}% of
                      period target
                    </p>
                  )}
                <Link href="/sales-targets" className="text-xs underline">
                  {target === null ? "Set target" : "Review target"}
                </Link>
              </div>
              <div className="rounded-xl border border-border p-4">
                <p className="text-sm text-muted">Waiting for approval</p>
                <strong>{summary?.waiting ?? "—"}</strong>
                <p className="text-xs text-muted">Open an order to decide</p>
              </div>
              <div className="rounded-xl border border-border p-4">
                <p className="text-sm text-muted">Over credit</p>
                <strong>{summary?.overCredit ?? "—"}</strong>
                <p className="text-xs text-muted">
                  Review exposure and explain the decision
                </p>
              </div>
              <div className="rounded-xl border border-border p-4">
                <p className="text-sm text-muted">Missing prices</p>
                <strong>{summary?.unpriced ?? "—"}</strong>
                <Link href="/pricing" className="ml-2 text-xs underline">
                  Fix channel prices
                </Link>
              </div>
            </div>
            {data && (
              <div className="rounded-xl border border-border p-4">
                <h3 className="text-sm font-medium">
                  Booked trend ·{" "}
                  {formatDateRange(data.period.from, data.period.to)}
                </h3>
                {data.trend.length ? (
                  <ol
                    aria-label="Daily booked value"
                    className="mt-3 flex items-end gap-2 overflow-x-auto"
                  >
                    {data.trend.map((d) => (
                      <li key={d.date} className="min-w-20 flex-1 text-xs">
                        <div
                          className="bg-foreground/15"
                          style={{
                            height: `${d.totalCentavos == null ? 2 : Math.max(2, (d.totalCentavos / Math.max(1, ...data.trend.map((x) => x.totalCentavos ?? 0))) * 70)}px`,
                          }}
                        />
                        <p>{formatDate(d.date)}</p>
                        <p>{money(d.totalCentavos)}</p>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-sm text-muted">
                    No orders in this period.
                  </p>
                )}
              </div>
            )}
          </details>
        ) : null}
      </ListPage>
      {selected && <OrderDrawer id={selected} onClose={closeDrawer} />}
    </div>
  );
}

/** Escape, focus trap, visible close and focus restoration are part of the drawer contract. */
export function drawerKeys(
  event: Pick<KeyboardEvent, "key" | "shiftKey" | "preventDefault">,
  root: HTMLElement,
  close: () => void,
) {
  if (event.key === "Escape") {
    event.preventDefault();
    close();
    return;
  }
  if (event.key !== "Tab") return;
  const controls = Array.from(
    root.querySelectorAll<HTMLElement>(
      "button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex='0']",
    ),
  );
  const first = controls[0],
    last = controls.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}
export function OrderDrawer({
  id,
  onClose,
}: {
  id: string;
  onClose: () => void;
}) {
  const root = useRef<HTMLElement>(null);
  const result = useApi<OrderDetail>(["orders", "detail", id], ({ signal }) =>
    apiFetch("/api/v1/orders/detail", { query: { id }, signal }),
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [financialNote, setFinancialNote] = useState<{
    id: string;
    message: string;
  } | null>(null);
  const intent = useRef<{ hash: string; key: string } | null>(null);
  useEffect(() => {
    const prior = document.activeElement as HTMLElement | null;
    root.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const keydown = (e: KeyboardEvent) =>
      root.current && drawerKeys(e, root.current, onClose);
    document.addEventListener("keydown", keydown);
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", keydown);
      document.body.style.overflow = oldOverflow;
      prior?.focus();
    };
  }, [onClose]);
  async function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const action = String(form.get("decision"));
    const reason = String(form.get("reason") ?? "").trim();
    if (!reason) {
      setError("Add a reason for the decision.");
      return;
    }
    const hash = JSON.stringify([id, action, reason]);
    if (intent.current?.hash !== hash)
      intent.current = { hash, key: crypto.randomUUID() };
    setBusy(true);
    setError("");
    try {
      await mutate(
        `/api/v1/orders/${action}`,
        { id, reason, idempotencyKey: intent.current.key },
        { invalidate: [["orders"]] },
      );
      await result.refetch();
    } catch (e) {
      setError(
        e instanceof Error
          ? "userMessage" in e
            ? String(e.userMessage)
            : e.message
          : "Decision was not saved",
      );
    } finally {
      setBusy(false);
    }
  }
  const d = result.error ? undefined : result.data;
  return (
    <div className="fixed inset-0 z-50 bg-black/30">
      <aside
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-label="Order detail"
        className="ml-auto h-full w-full max-w-2xl overflow-y-auto border-l border-border bg-surface p-6 shadow-xl"
      >
        <div className="flex items-start justify-between">
          <h2 className="text-lg font-semibold">
            {d?.orderNumber ?? "Order detail"}
          </h2>
          <Button
            variant="outline"
            onPress={onClose}
            aria-label="Close order detail"
          >
            Close
          </Button>
        </div>
        {result.error ? (
          <p role="alert">{result.error.userMessage}</p>
        ) : !d ? (
          <p>Loading detail…</p>
        ) : (
          <div className="mt-5 grid gap-5">
            <section>
              <p>
                {d.customerName} · {d.salespersonName}
              </p>
              <p className="text-sm text-muted">
                {formatDate(d.serviceDate)} · {stage(d.status)} · {d.source}
              </p>
              <p className="text-sm text-muted">
                {d.customerCode} · {d.territoryName ?? "Area needs setup"} ·{" "}
                {d.channel ?? "Channel needs setup"}
              </p>
              <p className="mt-3 text-2xl font-semibold">
                {money(d.totalCentavos)}
                {d.pricing?.requiresVatCalculation ? (
                  <span className="block text-sm font-normal">
                    Priced before VAT was added · create a corrected order
                  </span>
                ) : null}
              </p>
            </section>
            <section
              aria-label="Credit review"
              className="rounded-xl border border-border p-4"
            >
              <h3>{creditLabel(d.credit.status)}</h3>
              <p className="text-sm">{creditExposureLines(d).join(" · ")}</p>
              <p className="text-xs text-muted">{d.credit.definition}</p>
            </section>
            <section>
              <h3 className="font-medium">Order lines</h3>
              <table className="mt-2 w-full text-sm">
                <thead>
                  <tr>
                    <th className="text-left">Product</th>
                    <th>Quantity</th>
                    <th>Price</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {d.lines.map((l, i) => (
                    <tr
                      key={`${l.productCode}:${i}`}
                      className="border-b border-border"
                    >
                      <td className="py-3">
                        {l.description}
                        <p className="text-xs text-muted">{l.productCode}</p>
                      </td>
                      <td className="text-center">
                        {l.quantity} {l.uom}
                      </td>
                      <td className="text-right">
                        {money(l.unitPriceCentavos)}
                        {d.pricing?.lines[i]?.sourceLabel ? (
                          <p className="text-xs text-muted">
                            {d.pricing.lines[i]?.sourceLabel}
                          </p>
                        ) : null}
                      </td>
                      <td className="text-right">
                        {money(l.lineTotalCentavos)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section>
              <h3 className="font-medium">Pricing source</h3>
              {d.pricing ? (
                <>
                  <p className="text-sm text-muted">
                    Order details as received.
                  </p>
                  <ul className="text-sm">
                    {d.pricing.lines.map((l, i) => (
                      <li key={i}>
                        {l.productCode} ·{" "}
                        {l.sourceLabel ??
                          (l.source === "sample"
                            ? "Sample approved price"
                            : l.source === "office"
                              ? "Office channel price"
                              : l.source === "promotion"
                                ? "Promotion free goods"
                                : "Missing or ambiguous price")}
                        {l.priceListName
                          ? ` · ${l.priceListName} (${l.priceListCode})`
                          : ""}
                      </li>
                    ))}
                  </ul>
                  <h4 className="mt-3 text-sm font-medium">
                    Promotions applied
                  </h4>
                  {d.pricing.promotionsApplied.length ? (
                    d.pricing.promotionsApplied.map((p) => (
                      <p key={p.id} className="text-sm">
                        {p.name} · Discount {money(p.discountCentavos)}
                        {p.freeGoods.length
                          ? ` · ${p.freeGoods.map((g) => `${g.quantity} ${g.uom} ${g.productName ?? "goods"} free`).join(", ")}`
                          : ""}
                      </p>
                    ))
                  ) : (
                    <p className="text-sm text-muted">No promotion applied.</p>
                  )}
                </>
              ) : (
                <p className="text-sm text-muted">
                  Historical pricing source unavailable.
                </p>
              )}
            </section>
            <section>
              <h3 className="font-medium">History</h3>
              <ol className="mt-2 grid gap-3">
                {d.history.map((h) => (
                  <li
                    key={h.id}
                    className="border-l border-border pl-3 text-sm"
                  >
                    <p>
                      {stage(h.to)} · {h.name}
                    </p>
                    <p className="text-xs text-muted">{formatDateTime(h.at)}</p>
                    {h.reason && <p>{h.reason}</p>}
                  </li>
                ))}
              </ol>
            </section>
            {d.canDecide && d.status === "pending_approval" && (
              <section className="space-y-2 rounded-xl border border-border p-4">
                <h3>Price and discount authority</h3>
                <p className="text-sm text-muted">
                  Above your limit? Send to Finance.
                </p>
                <Button
                  variant="outline"
                  isDisabled={busy}
                  onPress={async () => {
                    setBusy(true);
                    setError("");
                    try {
                      const response = await mutate<{
                        requiresSecond: boolean;
                      }>(
                        "/api/v1/fiscal/commercial/request",
                        { orderId: id },
                        { invalidate: [["fiscal"]] },
                      );
                      setFinancialNote({
                        id,
                        message: response.requiresSecond
                          ? "Sent for independent Finance review. Return here after its decision."
                          : "Within the configured self limit; normal independent order approval still applies.",
                      });
                    } catch (e) {
                      setError(
                        e instanceof Error
                          ? e.message
                          : "Financial review was not requested",
                      );
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Request financial review
                </Button>
                {financialNote?.id === id && (
                  <p role="status">{financialNote.message}</p>
                )}
              </section>
            )}
            {d.canDecide && (
              <form
                data-telemetry-id="orders_decide"
                onSubmit={decide}
                className="grid gap-3 rounded-xl border border-border p-4"
              >
                <FormField label="Decision">
                  <select name="decision">
                    <option value="approve">Approve</option>
                    <option value="reject">Reject</option>
                  </select>
                </FormField>
                <FormField label="Reason">
                  <textarea name="reason" required maxLength={500} />
                </FormField>
                <Button type="submit" isDisabled={busy}>
                  {busy ? "Saving…" : "Save decision"}
                </Button>
                {error && <p role="alert">{error}</p>}
              </form>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
