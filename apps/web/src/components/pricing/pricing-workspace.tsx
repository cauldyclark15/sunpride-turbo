"use client";

import { Button } from "@heroui/react";
import Link from "next/link";
import { Card, FormField, Pager, WorkspaceIcon } from "@sunpride/ui";
import { useRef, useState, type FormEvent } from "react";
import { apiFetch, mutate, useApi, useLive } from "../../lib/api";
import { channelLabel } from "../../lib/channel-label";
import { usePermissions } from "../../lib/auth";
import { canAccessWebModule } from "../../lib/module-access";
import { manilaToday } from "../../lib/outside-calls";
import { Drawer } from "../cockpit/kit/drawer";
import { useUrlState } from "../cockpit/use-url-state";
import { RecordTable, fact, dateFilters } from "../list-page/record-table";
import { readTableResult } from "../list-page/read-table";
import { formatDate } from "../../lib/format";
import { money } from "../orders/model";
import { PageTabs, rowButton, shortDate } from "./page-tabs";
import { PriceConditions } from "./price-conditions";

type PriceList = {
  id: string;
  code: string;
  name: string;
  channelKey: string | null;
  status: string;
  source: string;
  effectiveFrom: number;
  effectiveTo: number | null;
  lineCount: number;
};
type Matrix = {
  channels: string[];
  rows: {
    productId: string;
    productCode: string;
    productName: string;
    uom: string;
    prices: {
      channel: string;
      unitPriceCentavos: number | null;
      source: string | null;
    }[];
  }[];
  next: string | null;
  asOf: number;
};
type Promotion = {
  id: string;
  code: string;
  name: string;
  priceListId: string | null;
  rule: { kind: string; [key: string]: unknown };
  status: string;
  source: string;
  effectiveFrom: number;
  effectiveTo: number | null;
};
type Detail = PriceList & {
  lines: {
    id: string;
    productCode: string;
    productName: string;
    uom: string;
    unitPriceCentavos: number;
    effectiveFrom: number;
    effectiveTo: number | null;
  }[];
};
export function parsePriceRows(text: string) {
  const rows = text
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.split(",").map((s) => s.trim()));
  if (!rows.length || rows.length > 4000)
    throw new Error("Paste 1–4,000 product, unit and centavo rows.");
  // WEB-139: report every bad row (with its line number), not only the first.
  const bad: string[] = [];
  const parsed = rows.map((r, i) => {
    if (
      r.length !== 3 ||
      !r[0] ||
      !r[1] ||
      !/^\d+$/.test(r[2] ?? "") ||
      !Number.isSafeInteger(Number(r[2]))
    )
      bad.push(
        `Row ${i + 1}: enter product code, selling unit, whole centavos.`,
      );
    return { productCode: r[0]!, uom: r[1]!, unitPriceCentavos: Number(r[2]) };
  });
  if (bad.length) throw new Error(bad.join(" · "));
  return parsed;
}

/** Rows matching the search text and status chip, before paging. */
export function matchRows<
  T extends { code: string; name: string; status: string },
>(rows: T[], q: string, status: string | null, extra?: (r: T) => string) {
  const needle = q.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (!status || r.status === status) &&
      (!needle ||
        `${r.name} ${r.code} ${extra?.(r) ?? ""}`
          .toLowerCase()
          .includes(needle)),
  );
}

const TABS = [
  { id: "lists", label: "Price lists" },
  { id: "conditions", label: "Price conditions" },
  { id: "products", label: "Prices by product" },
  { id: "promotions", label: "Promotions" },
] as const;
type Tab = (typeof TABS)[number]["id"];
export function readPricingTab(params: URLSearchParams): Tab {
  const t = params.get("tab");
  return TABS.some((x) => x.id === t) ? (t as Tab) : "lists";
}

const fromDate = (value: FormDataEntryValue | null) =>
  new Date(`${String(value)}T00:00:00+08:00`).getTime();
const failure = (e: unknown) =>
  e instanceof Error
    ? "userMessage" in e
      ? String(e.userMessage)
      : e.message
    : "The change was not saved";
/** A new promotion is saved Active; linking a campaign budget is optional (SP-0231). */
export function newPromotionBody<T extends object>(fields: T) {
  return { ...fields, status: "active" as const };
}
export const NEW_PROMOTION_NOTICE =
  "Saved as Active. Linking it to a campaign budget is optional.";

const statusWord = (s: string) => (s === "active" ? "Active" : "Inactive");
const ruleWord = (kind: string) =>
  kind === "percent_off"
    ? "Percent off"
    : kind === "bundle"
      ? "Bundle price"
      : "Buy and get free";
const STATUS_FILTERS = [
  { id: "active", label: "Active" },
  { id: "inactive", label: "Inactive" },
];

/** Price lists, prices by product and promotions: plain lists with Add and Edit. */
export function PricingWorkspace() {
  const { can, role } = usePermissions();
  const { params, set, hrefWith } = useUrlState();
  const tab = readPricingTab(params);
  const openList = params.get("list") ?? "";
  const editing = params.get("edit") === "1";
  const openPromo = params.get("promotion") ?? "";
  const [adding, setAdding] = useState<null | "list" | "promotion">(null);
  const channel = "";
  const [search, setSearch] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const [kind, setKind] = useState("percent_off");
  const intent = useRef<{ hash: string; key: string } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lists = useApi<{ rows: PriceList[] }>(
    can("report.read") ? ["pricing", "lists"] : null,
    "/api/v1/pricing/price-lists",
  );
  const promotions = useApi<{ rows: Promotion[] }>(
    can("report.read") ? ["pricing", "promotions"] : null,
    "/api/v1/pricing/promotions",
  );
  const query =
    tab === "products"
      ? {}
      : {
          channel: channel || undefined,
          q: search || undefined,
          cursor: cursors.at(-1),
        };
  const readMatrix = (signal?: AbortSignal) =>
    readTableResult<Matrix, Matrix["rows"][number]>(
      "/api/v1/pricing/matrix",
      {},
      (p) => p,
      (r) => `${r.productId}:${r.uom}`,
      signal,
    );
  const matrix = useApi<Matrix>(
    can("report.read") ? ["pricing", "matrix", query] : null,
    ({ signal }) =>
      tab === "products"
        ? readMatrix(signal)
        : apiFetch("/api/v1/pricing/matrix", { query, signal }),
  );
  const detail = useApi<Detail>(
    openList ? ["pricing", "detail", openList] : null,
    ({ signal }) =>
      apiFetch("/api/v1/pricing/price-lists/detail", {
        query: { id: openList },
        signal,
      }),
  );
  // A real SAP connection owns prices; the sample connection permits office setup.
  const org = useApi<{ sapOwnsPrices?: boolean }>(
    can("report.read") ? ["setup", "org/permissions", {}] : null,
    "/api/v1/org/permissions",
  );
  useLive(["orders"], [["pricing"]]);
  if (!can("report.read")) return null;
  const canEdit = can("masterdata.manage");
  const sapOwnsPrices = org.data?.sapOwnsPrices === true;
  /** Price lists and their prices; promotions stay with [canEdit]. */
  const canEditPrices = canEdit && !sapOwnsPrices;
  const selectedList = lists.data?.rows.find((p) => p.id === openList);
  const canEditSelectedList = canEditPrices && selectedList?.source !== "sap";
  const selectedPromo = promotions.data?.rows.find((p) => p.id === openPromo);
  const tabHref = (id: string) =>
    hrefWith({
      tab: id === "lists" ? null : id,
      q: null,
      page: null,
      status: null,
      list: null,
      edit: null,
      promotion: null,
    });

  async function save(path: string, body: Record<string, unknown>) {
    if (busy) return false;
    const hash = JSON.stringify([path, body]);
    if (intent.current?.hash !== hash)
      intent.current = { hash, key: crypto.randomUUID() };
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await mutate<{
        ok: boolean;
        errors?: { row: number; message: string }[];
        list?: PriceList;
      }>(path, body, {
        invalidate: [["pricing"], ["orders"]],
        idempotencyKey: intent.current.key,
      });
      if (!result.ok) {
        setError(
          (result.errors ?? [])
            .map((r) => `Row ${r.row}: ${r.message}`)
            .join(" · "),
        );
        return false;
      }
      intent.current = null;
      setNotice("Saved. Orders already taken keep their prices.");
      return result;
    } catch (e) {
      setError(failure(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function addList(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const result = await save("/api/v1/pricing/price-lists/save", {
      code: String(f.get("code")),
      name: String(f.get("name")),
      channelKey: String(f.get("channelKey")) || null,
      effectiveFrom: fromDate(f.get("effectiveFrom")),
      status: "active",
    });
    if (result) {
      setAdding(null);
      if (result.list) set({ list: result.list.id, edit: null, page: null });
      setNotice("Price list saved. Add product prices below.");
    }
  }
  async function addPrice(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedList) return;
    const form = e.currentTarget;
    const data = new FormData(form);
    const product = matrix.data?.rows.find(
      (row) => `${row.productCode}:${row.uom}` === data.get("product"),
    );
    if (!product) return;
    const result = await save("/api/v1/pricing/price-lists/import", {
      priceListCode: selectedList.code,
      channelKey: selectedList.channelKey,
      effectiveFrom: fromDate(data.get("effectiveFrom")),
      rows: [
        {
          productCode: product.productCode,
          uom: product.uom,
          unitPriceCentavos: Math.round(Number(data.get("price")) * 100),
        },
      ],
    });
    if (result) {
      form.reset();
      setNotice(
        `Price saved for ${product.productName}. Add another price or return to Price lists.`,
      );
    }
  }
  async function editList(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedList) return;
    const f = new FormData(e.currentTarget);
    if (
      await save("/api/v1/pricing/price-lists/update", {
        ...selectedList,
        name: String(f.get("name")),
        status: String(f.get("status")),
      })
    )
      set({ edit: null });
  }
  async function removeList() {
    if (
      !selectedList ||
      !window.confirm(
        `Remove ${selectedList.name}? Orders already taken keep their prices.`,
      )
    )
      return;
    if (
      await save("/api/v1/pricing/price-lists/delete", { id: selectedList.id })
    )
      set({ list: null, edit: null });
  }
  function importPrices(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedList) return;
    const f = new FormData(e.currentTarget);
    try {
      void save("/api/v1/pricing/price-lists/import", {
        priceListCode: selectedList.code,
        channelKey: selectedList.channelKey,
        effectiveFrom: fromDate(f.get("effectiveFrom")),
        rows: parsePriceRows(String(f.get("rows"))),
      });
    } catch (e) {
      setError(failure(e));
    }
  }
  async function addPromotion(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const unit = (prefix: string) => {
      const p = matrix.data?.rows.find(
        (p) => p.productId === f.get(`${prefix}Product`),
      );
      return {
        productId: p?.productId,
        uom: p?.uom,
        quantity: Number(f.get(`${prefix}Quantity`)),
      };
    };
    const rule =
      kind === "percent_off"
        ? {
            kind,
            item: unit("first"),
            percentOffBasisPoints: Math.round(Number(f.get("percent")) * 100),
          }
        : kind === "buy_x_get_y"
          ? { kind, buy: unit("first"), free: unit("second") }
          : {
              kind,
              components: [unit("first"), unit("second")],
              bundlePriceMinor: Number(f.get("bundlePrice")),
            };
    if (
      await save(
        "/api/v1/pricing/promotions/save",
        newPromotionBody({
          code: String(f.get("code")),
          name: String(f.get("name")),
          priceListId: String(f.get("priceListId")) || null,
          effectiveFrom: fromDate(f.get("effectiveFrom")),
          rule,
        }),
      )
    ) {
      setAdding(null);
      setNotice(NEW_PROMOTION_NOTICE);
    }
  }
  async function editPromotion(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedPromo) return;
    const f = new FormData(e.currentTarget);
    if (
      await save("/api/v1/pricing/promotions/update", {
        ...selectedPromo,
        name: String(f.get("name")),
        status: String(f.get("status")),
      })
    )
      set({ promotion: null });
  }
  async function removePromotion() {
    if (
      !selectedPromo ||
      !window.confirm(`Remove ${selectedPromo.name} from new orders?`)
    )
      return;
    if (
      await save("/api/v1/pricing/promotions/delete", { id: selectedPromo.id })
    )
      set({ promotion: null });
  }
  const productField = (prefix: string, label: string) => (
    <>
      <FormField label={label}>
        <select name={`${prefix}Product`} required>
          <option value="">Choose product</option>
          {matrix.data?.rows.map((p) => (
            <option key={p.productId} value={p.productId}>
              {p.productName} ({p.productCode}, {p.uom})
            </option>
          ))}
        </select>
      </FormField>
      <FormField label={`${label} quantity`}>
        <input
          type="number"
          name={`${prefix}Quantity`}
          min="1"
          step="1"
          defaultValue="1"
          required
        />
      </FormField>
    </>
  );
  const listName = (id: string | null) =>
    id
      ? (lists.data?.rows.find((l) => l.id === id)?.name ?? "One list")
      : "Every list";

  const formActions = (onCancel: () => void) => (
    <div className="flex flex-wrap gap-2 sm:col-span-2">
      {error ? (
        <p role="alert" className="w-full text-sm">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" isDisabled={busy}>
        Save
      </Button>
      <Button type="button" variant="outline" onPress={onCancel}>
        Cancel
      </Button>
    </div>
  );

  return (
    <div className="grid gap-4">
      <PageTabs label="Prices" tabs={TABS} current={tab} href={tabHref} />
      {can("admin.manage") ? (
        <Link
          href="/admin?section=record-data&records=price_conditions"
          className="w-fit text-sm underline"
        >
          Mark prices as live or test data
        </Link>
      ) : null}
      {tab === "lists" && canAccessWebModule("imports", role) ? (
        <Link href="/imports" className={`${rowButton} justify-self-start`}>
          Open Imports
        </Link>
      ) : null}
      {(error ||
        lists.error ||
        matrix.error ||
        promotions.error ||
        detail.error) && (
        <p role="alert" className="rounded-xl border border-border p-4">
          {error ||
            lists.error?.message ||
            matrix.error?.message ||
            promotions.error?.message ||
            detail.error?.message}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {sapOwnsPrices && tab !== "promotions" ? (
        <p className="text-sm text-muted" data-testid="sap-owns-prices">
          Prices come from SAP. Add or change prices in SAP; they appear here
          after the next update.
        </p>
      ) : null}
      {tab === "lists" && !openList && canEditPrices ? (
        <p className="text-sm text-muted">
          Add a price list, then enter prices.
        </p>
      ) : null}
      {tab === "lists" && selectedList?.source === "sap" && !sapOwnsPrices ? (
        <p className="text-sm text-muted">
          This list comes from SAP and is read-only. To enter your own prices,
          return to Price lists and choose Add price list.
        </p>
      ) : null}

      {tab === "conditions" ? <PriceConditions /> : null}
      {tab === "lists" && openList ? (
        <section className="grid gap-4" aria-label="Price list">
          <Link
            href={hrefWith({ list: null, edit: null })}
            className="text-[13px] text-muted hover:text-foreground"
          >
            ← Price lists
          </Link>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">
                {selectedList?.name ?? "Price list"}
              </h2>
              {selectedList ? (
                <p className="text-sm text-muted">
                  {channelLabel(selectedList.channelKey, "Default channel")} ·{" "}
                  {statusWord(selectedList.status)} · from{" "}
                  {shortDate(selectedList.effectiveFrom)}
                  {selectedList.source === "sample" ? " · Sample data" : ""}
                </p>
              ) : null}
            </div>
            {canEditSelectedList && selectedList ? (
              <Link
                href={hrefWith({ edit: "1" })}
                scroll={false}
                className={rowButton}
              >
                Edit
              </Link>
            ) : null}
          </div>
          <Card label="Prices" icon={<WorkspaceIcon name="commercial" />}>
            <RecordTable<Detail["lines"][number]>
              id="list-prices"
              scope={openList}
              noun={{ one: "price", many: "prices" }}
              rows={detail.error ? null : (detail.data?.lines ?? null)}
              rowKey={(r) => r.id}
              columns={[
                {
                  ...fact<Detail["lines"][number]>(
                    "name",
                    "Product",
                    (r) => r.productName,
                  ),
                  primary: true,
                },
                fact("code", "Code", (r) => r.productCode),
                fact("unit", "Unit", (r) => r.uom),
                fact(
                  "price",
                  "Price",
                  (r) => money(r.unitPriceCentavos),
                  (r) => r.unitPriceCentavos,
                ),
                fact(
                  "from",
                  "Start date",
                  (r) => formatDate(r.effectiveFrom),
                  (r) => r.effectiveFrom,
                ),
                fact(
                  "to",
                  "End date",
                  (r) =>
                    r.effectiveTo == null
                      ? "No end date"
                      : formatDate(r.effectiveTo),
                  (r) => r.effectiveTo,
                ),
              ]}
              filters={[{ key: "unit", label: "Unit", value: (r) => r.uom }]}
              load={async (signal) =>
                (
                  await apiFetch<Detail>("/api/v1/pricing/price-lists/detail", {
                    query: { id: openList },
                    signal,
                  })
                ).lines
              }
              error={detail.error?.userMessage}
              onRetry={() => void detail.refetch()}
            />
          </Card>
          {canEditSelectedList && selectedList ? (
            <Card label="Add prices" icon={<WorkspaceIcon name="commercial" />}>
              <form
                data-telemetry-id="price_add"
                onSubmit={addPrice}
                className="grid gap-3 p-4 sm:grid-cols-2"
              >
                <FormField label="Find product">
                  <input
                    type="search"
                    value={search}
                    placeholder="Search by name"
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setCursors([]);
                    }}
                  />
                </FormField>
                <FormField label="Product & pack">
                  <select name="product" required key={search + cursors.length}>
                    <option value="">Choose a product</option>
                    {matrix.data?.rows.map((product) => (
                      <option
                        key={`${product.productCode}:${product.uom}`}
                        value={`${product.productCode}:${product.uom}`}
                      >
                        {product.productName} · {product.uom}
                      </option>
                    ))}
                  </select>
                </FormField>
                <Pager
                  label="Price product pages"
                  page={cursors.length + 1}
                  canPrevious={cursors.length > 0}
                  canNext={!!matrix.data?.next}
                  onPrevious={() => setCursors((old) => old.slice(0, -1))}
                  onNext={() => {
                    if (matrix.data?.next)
                      setCursors((old) => [...old, matrix.data!.next!]);
                  }}
                />
                {matrix.data?.rows.length === 0 ? (
                  <p className="text-sm text-muted">
                    No products match. Clear the search or{" "}
                    <Link href="/master-data" className="underline">
                      add a product
                    </Link>
                    .
                  </p>
                ) : null}
                <FormField label="Price (₱)">
                  <input
                    name="price"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="12.50"
                    required
                  />
                </FormField>
                <FormField label="Prices start on">
                  <input
                    name="effectiveFrom"
                    type="date"
                    defaultValue={manilaToday()}
                    required
                  />
                </FormField>
                <Button
                  type="submit"
                  variant="primary"
                  isDisabled={busy || !matrix.data?.rows.length}
                >
                  Save price
                </Button>
              </form>
              <details className="border-t border-border p-4">
                <summary className="cursor-pointer text-sm font-medium">
                  Paste many prices
                </summary>
                <form
                  data-telemetry-id="price_list_import"
                  onSubmit={importPrices}
                  className="grid gap-3 p-4"
                >
                  <FormField label="Prices start on">
                    <input
                      type="date"
                      name="effectiveFrom"
                      defaultValue={manilaToday()}
                      required
                    />
                  </FormField>
                  <FormField
                    label="Product, unit, price"
                    hint="Example: SKU001,PC,1250 is ₱12.50 a piece."
                  >
                    <textarea name="rows" rows={5} required />
                  </FormField>
                  {error ? (
                    <p role="alert" className="text-sm text-danger">
                      {error}
                    </p>
                  ) : null}
                  <div>
                    <Button type="submit" variant="primary" isDisabled={busy}>
                      Save
                    </Button>
                  </div>
                </form>
              </details>
            </Card>
          ) : null}
        </section>
      ) : null}

      {tab === "lists" && !openList ? (
        <RecordTable<PriceList>
          id="price-lists"
          noun={{ one: "price list", many: "price lists" }}
          rows={lists.error ? null : (lists.data?.rows ?? null)}
          loading={!lists.data && !lists.error}
          onAdd={canEditPrices ? () => setAdding("list") : undefined}
          initialParams={params}
          queryKeys={{ q: "q", status: "status", page: "page" }}
          filters={[
            {
              key: "status",
              label: "Status",
              value: (r) => r.status,
              options: STATUS_FILTERS.map((f) => ({
                value: f.id,
                label: f.label,
              })),
            },
            {
              key: "channel",
              label: "Channel",
              value: (r) => channelLabel(r.channelKey),
            },
            {
              key: "source",
              label: "Source",
              value: (r) =>
                r.source === "sample"
                  ? "Sample"
                  : r.source === "sap"
                    ? "From SAP"
                    : "Office",
            },
            ...dateFilters<PriceList>((r) => r.effectiveFrom),
          ]}
          error={lists.error?.userMessage}
          onRetry={() => void lists.refetch()}
          rowHref={(r) => hrefWith({ list: r.id })}
          load={async (signal) =>
            (
              await apiFetch<{ rows: PriceList[] }>(
                "/api/v1/pricing/price-lists",
                { signal },
              )
            ).rows
          }
          rowKey={(r) => r.id}
          columns={[
            fact<PriceList>("code", "Code", (r) => r.code),
            fact<PriceList>(
              "to",
              "End date",
              (r) =>
                r.effectiveTo == null
                  ? "No end date"
                  : formatDate(r.effectiveTo),
              (r) => r.effectiveTo,
            ),
            fact<PriceList>("next", "Next step", (r) =>
              r.lineCount ? "Review prices" : "Add prices",
            ),
            {
              key: "name",
              label: "Price list",
              primary: true,
              text: (r) => r.name,
              render: (r) => (
                <Link
                  href={hrefWith({ list: r.id })}
                  scroll={false}
                  className="hover:underline"
                >
                  {r.name}
                  {r.source === "sample" ? (
                    <span className="ml-2 text-[12px] font-normal text-muted">
                      Sample
                    </span>
                  ) : null}
                </Link>
              ),
            },
            {
              key: "channel",
              label: "Channel",
              text: (r) => channelLabel(r.channelKey),
              render: (r) => channelLabel(r.channelKey),
            },
            {
              key: "status",
              label: "Status",
              text: (r) => statusWord(r.status),
              render: (r) => statusWord(r.status),
            },
            {
              key: "from",
              label: "From",
              text: (r) => formatDate(r.effectiveFrom),
              render: (r) => formatDate(r.effectiveFrom),
              sortValue: (r) => r.effectiveFrom,
            },
            {
              key: "prices",
              label: "Prices",
              align: "right",
              text: (r) => String(r.lineCount),
              render: (r) =>
                `${r.lineCount.toLocaleString("en-PH")} ${r.lineCount === 1 ? "price" : "prices"}`,
            },
            ...(canEditPrices
              ? [
                  {
                    key: "edit",
                    label: "",
                    align: "right" as const,
                    render: (r: PriceList) =>
                      r.source === "sap" ? (
                        <span className="text-sm text-muted">From SAP</span>
                      ) : (
                        <Link
                          href={hrefWith({ list: r.id, edit: "1" })}
                          scroll={false}
                          className={rowButton}
                          aria-label={`Edit ${r.name}`}
                        >
                          Edit
                        </Link>
                      ),
                  },
                ]
              : []),
          ]}
        />
      ) : null}

      {tab === "products" ? (
        <RecordTable<
          Matrix["rows"][number] & Matrix["rows"][number]["prices"][number]
        >
          id="product-prices"
          noun={{ one: "price", many: "prices" }}
          rows={
            matrix.error
              ? null
              : (matrix.data?.rows.flatMap((p) =>
                  p.prices.map((price) => ({ ...p, ...price })),
                ) ?? null)
          }
          rowKey={(r) => `${r.productId}:${r.uom}:${r.channel}`}
          columns={[
            {
              ...fact<
                Matrix["rows"][number] &
                  Matrix["rows"][number]["prices"][number]
              >("name", "Product", (r) => r.productName),
              primary: true,
            },
            fact("code", "Code", (r) => r.productCode),
            fact("unit", "Unit", (r) => r.uom),
            fact("channel", "Channel", (r) => channelLabel(r.channel)),
            fact(
              "price",
              "Price",
              (r) =>
                r.unitPriceCentavos == null
                  ? "No price yet"
                  : money(r.unitPriceCentavos),
              (r) => r.unitPriceCentavos,
            ),
            fact("source", "Source", (r) => r.source ?? "Not set"),
            fact("next", "Next step", (r) =>
              r.unitPriceCentavos == null ? "Add price" : "Review price",
            ),
          ]}
          filters={[
            {
              key: "channel",
              label: "Channel",
              value: (r) => channelLabel(r.channel),
            },
            { key: "unit", label: "Unit", value: (r) => r.uom },
            {
              key: "status",
              label: "Price status",
              value: (r) =>
                r.unitPriceCentavos == null ? "No price yet" : "Priced",
            },
          ]}
          load={async (signal) =>
            (await readMatrix(signal)).rows.flatMap((p) =>
              p.prices.map((price) => ({ ...p, ...price })),
            )
          }
          error={matrix.error?.userMessage}
          onRetry={() => void matrix.refetch()}
        />
      ) : null}

      {tab === "promotions" ? (
        <>
          <p className="text-sm text-muted">
            One promotion applies per order; they never stack.
          </p>
          <RecordTable<Promotion>
            id="promotions"
            noun={{ one: "promotion", many: "promotions" }}
            rows={promotions.error ? null : (promotions.data?.rows ?? null)}
            loading={!promotions.data && !promotions.error}
            onAdd={canEdit ? () => setAdding("promotion") : undefined}
            initialParams={params}
            queryKeys={{ q: "q", status: "status", page: "page" }}
            filters={[
              {
                key: "status",
                label: "Status",
                value: (r) => r.status,
                options: STATUS_FILTERS.map((f) => ({
                  value: f.id,
                  label: f.label,
                })),
              },
              {
                key: "kind",
                label: "Type",
                value: (r) => ruleWord(r.rule.kind),
              },
              {
                key: "list",
                label: "Price list",
                value: (r) => listName(r.priceListId),
              },
              ...dateFilters<Promotion>((r) => r.effectiveFrom),
            ]}
            error={promotions.error?.userMessage}
            onRetry={() => void promotions.refetch()}
            rowHref={(r) => hrefWith({ promotion: r.id })}
            load={async (signal) =>
              (
                await apiFetch<{ rows: Promotion[] }>(
                  "/api/v1/pricing/promotions",
                  { signal },
                )
              ).rows
            }
            rowKey={(r) => r.id}
            columns={[
              fact<Promotion>("code", "Code", (r) => r.code),
              fact<Promotion>(
                "from",
                "Start date",
                (r) => formatDate(r.effectiveFrom),
                (r) => r.effectiveFrom,
              ),
              fact<Promotion>(
                "to",
                "End date",
                (r) =>
                  r.effectiveTo == null
                    ? "No end date"
                    : formatDate(r.effectiveTo),
                (r) => r.effectiveTo,
              ),
              fact<Promotion>("next", "Next step", () => "Review promotion"),
              {
                key: "name",
                label: "Promotion",
                primary: true,
                text: (r) => r.name,
                render: (r) => (
                  <>
                    {r.name}
                    {r.source === "sample" ? (
                      <span className="ml-2 text-[12px] font-normal text-muted">
                        Sample
                      </span>
                    ) : null}
                  </>
                ),
              },
              {
                key: "kind",
                label: "Kind",
                text: (r) => ruleWord(r.rule.kind),
                render: (r) => ruleWord(r.rule.kind),
              },
              {
                key: "list",
                label: "Price list",
                text: (r) => listName(r.priceListId),
                render: (r) => listName(r.priceListId),
              },
              {
                key: "status",
                label: "Status",
                text: (r) => statusWord(r.status),
                render: (r) => statusWord(r.status),
              },
              ...(canEdit
                ? [
                    {
                      key: "edit",
                      label: "",
                      align: "right" as const,
                      render: (r: Promotion) => (
                        <Link
                          href={hrefWith({ promotion: r.id })}
                          scroll={false}
                          className={rowButton}
                          aria-label={`Edit ${r.name}`}
                        >
                          Edit
                        </Link>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </>
      ) : null}

      <Drawer
        open={canEditPrices && adding === "list"}
        title="Add price list"
        onClose={() => setAdding(null)}
      >
        <form
          data-telemetry-id="price_list_add"
          onSubmit={addList}
          className="grid gap-3"
        >
          <FormField label="Name">
            <input name="name" required maxLength={160} />
          </FormField>
          <FormField label="Code">
            <input name="code" required maxLength={80} />
          </FormField>
          <FormField label="Channel" hint="Leave empty for the default list.">
            <input name="channelKey" />
          </FormField>
          <FormField label="Starts on">
            <input
              name="effectiveFrom"
              type="date"
              required
              defaultValue={manilaToday()}
            />
          </FormField>
          {formActions(() => setAdding(null))}
        </form>
      </Drawer>

      <Drawer
        open={canEditSelectedList && editing && !!selectedList}
        title="Edit price list"
        onClose={() => set({ edit: null })}
      >
        {selectedList ? (
          <div className="grid gap-6">
            <form
              data-telemetry-id="price_list_edit"
              key={selectedList.id + selectedList.status}
              onSubmit={editList}
              className="grid gap-3"
            >
              <FormField label="Name">
                <input
                  name="name"
                  required
                  maxLength={160}
                  defaultValue={selectedList.name}
                />
              </FormField>
              <FormField
                label="Status"
                hint="Inactive lists are not used for new orders."
              >
                <select name="status" defaultValue={selectedList.status}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </FormField>
              {formActions(() => set({ edit: null }))}
            </form>
            <div className="grid gap-2 border-t border-separator pt-4">
              <Button
                variant="danger"
                isDisabled={busy}
                onPress={() => void removeList()}
                className="justify-self-start"
              >
                Remove
              </Button>
            </div>
          </div>
        ) : null}
      </Drawer>

      <Drawer
        open={adding === "promotion"}
        title="Add promotion"
        wide
        onClose={() => setAdding(null)}
      >
        <form
          data-telemetry-id="promotion_add"
          onSubmit={addPromotion}
          className="grid gap-3 sm:grid-cols-2"
        >
          <FormField label="Name">
            <input name="name" required />
          </FormField>
          <FormField label="Code">
            <input name="code" required />
          </FormField>
          <FormField label="Price list">
            <select name="priceListId">
              <option value="">Every list</option>
              {lists.data?.rows.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({channelLabel(p.channelKey)})
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Starts on">
            <input
              type="date"
              name="effectiveFrom"
              required
              defaultValue={manilaToday()}
            />
          </FormField>
          <FormField label="Kind">
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="percent_off">Percent off</option>
              <option value="buy_x_get_y">Buy X, get Y free</option>
              <option value="bundle">Bundle price</option>
            </select>
          </FormField>
          {productField(
            "first",
            kind === "buy_x_get_y" ? "Buy product" : "First product",
          )}
          {kind !== "percent_off" &&
            productField(
              "second",
              kind === "buy_x_get_y" ? "Free product" : "Second product",
            )}
          {kind === "percent_off" ? (
            <FormField label="Discount percent">
              <input
                name="percent"
                type="number"
                min="0.01"
                max="100"
                step="0.01"
                required
              />
            </FormField>
          ) : kind === "bundle" ? (
            <FormField label="Bundle price in centavos">
              <input
                name="bundlePrice"
                type="number"
                min="0"
                step="1"
                required
              />
            </FormField>
          ) : null}
          {formActions(() => setAdding(null))}
        </form>
      </Drawer>

      <Drawer
        open={canEdit && !!selectedPromo}
        title="Edit promotion"
        onClose={() => set({ promotion: null })}
      >
        {selectedPromo ? (
          <div className="grid gap-6">
            <form
              data-telemetry-id="promotion_edit"
              key={selectedPromo.id + selectedPromo.status}
              onSubmit={editPromotion}
              className="grid gap-3"
            >
              <FormField label="Name">
                <input name="name" required defaultValue={selectedPromo.name} />
              </FormField>
              <FormField label="Status">
                <select name="status" defaultValue={selectedPromo.status}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </FormField>
              {formActions(() => set({ promotion: null }))}
            </form>
            <div className="border-t border-separator pt-4">
              <Button
                variant="danger"
                isDisabled={busy}
                onPress={() => void removePromotion()}
              >
                Remove
              </Button>
            </div>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
