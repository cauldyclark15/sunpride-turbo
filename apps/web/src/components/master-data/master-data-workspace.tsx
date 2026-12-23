"use client";

import Link from "next/link";
import { useCallback, useState, type FormEvent } from "react";
import { FormField, Pager, UnderlineTabs } from "@sunpride/ui";
import { Button } from "@heroui/react";
import { useOrgMutation, useOrgQuery } from "./api";
import { useApi } from "../../lib/api";
import { BusinessChoiceSelect } from "../selection-lists";
import type { Customer, Outlet, Product } from "./model";
import { collectExport, csvText, downloadCsv } from "./export";
import { useSetupParam } from "./location";
import { ListPage, type ListColumn } from "../list-page/list-page";
import { RecordTable, fact, dateFilters } from "../list-page/record-table";
import { formatDateTime } from "../../lib/format";
import { collectTablePages } from "../list-page/table-model";
import { apiFetch } from "../../lib/api";
import { orgQueryParams } from "./api";
import { Drawer } from "../cockpit/kit/drawer";
import { ShortRow } from "../page-visuals";

type Kind = "products" | "customers" | "outlets";
type Row = {
  id: string;
  code: string;
  name: string;
  category: string;
  unit: string;
  channel: string;
  territory: string;
  credit: number | null;
  status: string;
  product?: Product;
  customer?: Customer;
  outlet?: Outlet;
};
/** What the form is doing: editing a row, or adding a new product/customer. */
type Editing = { row: Row | null; kind: "products" | "customers" };
const money = (v: number | null) =>
  v === null
    ? "Not set"
    : new Intl.NumberFormat("en-PH", {
        style: "currency",
        currency: "PHP",
      }).format(v / 100);
const tabs = [
  ["products", "Products"],
  ["customers", "Accounting customers"],
  ["outlets", "Customers"],
] as const;
const KINDS = tabs.map(([id]) => id) as readonly Kind[];
const NOUN: Record<Kind, { one: string; many: string }> = {
  products: { one: "product", many: "products" },
  customers: { one: "customer", many: "customers" },
  outlets: { one: "customer", many: "customers" },
};
const editClass =
  "inline-flex h-9 items-center rounded-lg border border-border px-3 text-[13px] font-medium text-foreground hover:bg-default-soft";
// This reader checks price-list lines, not every customer/channel price condition.
const productPriceListStatus = (r: Product) =>
  r.priceStatus === "Price list available"
    ? "Available"
    : r.priceStatus === "Governed price required"
      ? "Not set"
      : r.priceStatus || "Unknown";

/** Write URL params in place (tabs, search and filter survive reload and links). */
function setParams(values: Record<string, string | null>) {
  const url = new URL(window.location.href);
  for (const [k, v] of Object.entries(values))
    if (v) url.searchParams.set(k, v);
    else url.searchParams.delete(k);
  window.history.replaceState(null, "", url);
  window.dispatchEvent(new Event("popstate"));
}

/** Rows per master-data page (cursor list). */
const MASTER_PAGE_SIZE = 25;

export function MasterDataWorkspace({
  initialSection = "products",
}: { initialSection?: Kind } = {}) {
  const tabParam = useSetupParam("tab");
  const kind: Kind = KINDS.includes(tabParam as Kind)
    ? (tabParam as Kind)
    : initialSection;
  const missingPrice = useSetupParam("missingPrice") === "true";
  const q = useSetupParam("q");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const permissions = useOrgQuery("org/permissions", {});
  const canReviewPrices =
    (permissions?.capabilities.includes("masterdata.manage") ?? false) &&
    permissions?.national !== false;
  const canEdit =
    canReviewPrices &&
    // SAP owns products and customers when connected; the API refuses those saves.
    !permissions?.sapOwnsMasters;
  const filter = "";
  const pageInput = {
    q,
    paginationOpts: {
      numItems: MASTER_PAGE_SIZE,
      cursor: cursors.at(-1) ?? null,
    },
    ...(missingPrice && kind === "products" ? { missingPrice: "true" } : {}),
  };
  const products = useOrgQuery(
    "catalog/products/list",
    kind === "products" ? { allPages: true } : "skip",
  );
  const customers = useOrgQuery(
    "catalog/customers/list",
    kind === "customers" ? pageInput : "skip",
  );
  const outlets = useOrgQuery(
    "outlets/list",
    kind === "outlets" ? pageInput : "skip",
  );
  const units = useOrgQuery(
    "catalog/uoms",
    canEdit && editing?.kind === "products" ? {} : "skip",
  );
  const categories = useApi<{ rows: { code: string; name: string }[] }>(
    canEdit && editing?.kind === "products"
      ? ["masters", "product-categories"]
      : null,
    "/api/v1/masters/product-categories",
  );
  const saveProduct = useOrgMutation("catalog/saveProduct");
  const saveCustomer = useOrgMutation("catalog/saveCustomer");
  const onSearch = useCallback((next: string) => {
    setParams({ q: next || null });
    setCursors([null]);
  }, []);
  const page =
    kind === "products" ? products : kind === "customers" ? customers : outlets;
  const rows: Row[] | null =
    page === undefined
      ? null
      : kind === "products"
        ? (products?.page ?? []).map((p) => ({
            id: p._id,
            code: p.code,
            name: p.name,
            category: p.category,
            unit: p.uomDisplay ?? p.uom,
            channel: "—",
            territory: "—",
            credit: null,
            status: p.active ? "Active" : "Inactive",
            product: p,
          }))
        : kind === "customers"
          ? (customers?.page ?? []).map((c) => ({
              id: c._id,
              code: c.code,
              name: c.name,
              category: "—",
              unit: "—",
              channel: c.channel,
              territory: c.territory,
              credit: c.creditLimitCentavos,
              status: c.active ? "Active" : "Inactive",
              customer: c,
            }))
          : (outlets?.page ?? []).map((o) => ({
              id: o._id,
              code: o.code,
              name: o.name,
              category: "—",
              unit: "—",
              channel: o.channel ?? "No channel",
              territory: o.territoryName ?? "No area",
              credit: o.creditLimitCentavos ?? null,
              status:
                o.enrolmentStatus === "provisional"
                  ? "Waiting for approval"
                  : o.status.replace(/^./, (v) => v.toUpperCase()),
              outlet: o,
            }));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing || busy) return;
    const selected = editing.row;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const name = String(data.get("name") ?? "").trim(),
        reason = String(data.get("reason") ?? "").trim(),
        code = String(data.get("code") ?? "").trim();
      if (!name) throw new Error("Name is required.");
      if (!selected && editing.kind === "products" && !code)
        throw new Error("Code is required.");
      const active = data.get("active") === "on";
      if (editing.kind === "products")
        await saveProduct({
          ...(selected ? { productId: selected.id } : { code }),
          name,
          category: String(data.get("category")),
          baseUomId: String(data.get("baseUomId")),
          quantityScale: selected
            ? Number(selected.product?.quantityScale ?? 1)
            : 10 **
              (units?.find((u) => u._id === String(data.get("baseUomId")))
                ?.decimalPlaces ?? 0),
          active,
          reason,
        });
      else {
        const amount = String(data.get("creditLimit") ?? "");
        if (!/^\d+(\.\d{1,2})?$/.test(amount))
          throw new Error(
            "Enter a peso credit limit with at most two decimal places.",
          );
        await saveCustomer({
          ...(selected ? { customerId: selected.id } : {}),
          name,
          channel: String(data.get("channel")),
          territory: String(data.get("territory")),
          creditLimitCentavos: Math.round(Number(amount) * 100),
          active,
          reason,
        });
      }
      setEditing(null);
      setMessage("Saved.");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? "userMessage" in cause
            ? String(cause.userMessage)
            : cause.message
          : "Save failed. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function exportRows() {
    setBusy(true);
    setError("");
    try {
      const input = {
        q,
        ...(missingPrice && kind === "products"
          ? { missingPrice: "true" }
          : {}),
        ...(filter
          ? kind === "products"
            ? { category: filter }
            : { channel: filter }
          : {}),
      };
      if (kind === "products") {
        const all = await collectExport<Product>(
          "catalog/products/list",
          input,
        );
        downloadCsv(
          "products.csv",
          csvText([
            [
              "Code",
              "Product",
              "Category",
              "Pack conversion",
              "Price",
              "Status",
            ],
            ...all.map((r) => [
              r.code,
              r.name,
              r.category,
              r.uomDisplay ?? r.uom,
              r.priceStatus,
              r.active ? "Active" : "Inactive",
            ]),
          ]),
        );
      } else if (kind === "customers") {
        const all = await collectExport<Customer>(
          "catalog/customers/list",
          input,
        );
        downloadCsv(
          "customers.csv",
          csvText([
            [
              "Code",
              "Customer",
              "Channel",
              "Territory",
              "Credit limit (PHP)",
              "Status",
            ],
            ...all.map((r) => [
              r.code,
              r.name,
              r.channel,
              r.territory,
              r.creditLimitCentavos / 100,
              r.active ? "Active" : "Inactive",
            ]),
          ]),
        );
      } else {
        const all = await collectExport<Outlet>("outlets/list", input);
        downloadCsv(
          "stores.csv",
          csvText([
            [
              "Code",
              "Store",
              "Channel",
              "Territory",
              "Route",
              "Credit limit (PHP)",
              "Status",
            ],
            ...all.map((r) => [
              r.code,
              r.name,
              r.channel,
              r.territoryName,
              r.routeName,
              r.creditLimitCentavos == null ? "" : r.creditLimitCentavos / 100,
              r.status,
            ]),
          ]),
        );
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Export failed. No file was downloaded.",
      );
    } finally {
      setBusy(false);
    }
  }
  const nameCol: ListColumn<Row> = {
    key: "name",
    label:
      kind === "products"
        ? "Product"
        : kind === "customers"
          ? "Accounting customer"
          : "Customer Name",
    primary: true,
    render: (r) => r.name,
    text: (r) => r.name,
  };
  const codeCol: ListColumn<Row> = {
    key: "code",
    label: "Code",
    render: (r) => <span className="tabular-nums">{r.code}</span>,
    text: (r) => r.code,
  };
  const statusCol: ListColumn<Row> = {
    key: "status",
    label: "Status",
    render: (r) => r.status,
    text: (r) => r.status,
  };
  const columns: ListColumn<Row>[] =
    kind === "products"
      ? [
          nameCol,
          codeCol,
          {
            key: "unit",
            label: "Pack",
            render: (r) => r.unit,
            text: (r) => r.unit,
          },
          {
            key: "category",
            label: "Category",
            render: (r) => r.category,
            text: (r) => r.category,
          },
          statusCol,
        ]
      : [
          nameCol,
          codeCol,
          {
            key: "channel",
            label: "Channel · area",
            render: (r) => `${r.channel} · ${r.territory}`,
            text: (r) => `${r.channel} · ${r.territory}`,
          },
          ...(kind === "customers"
            ? [
                {
                  key: "credit",
                  label: "Credit limit",
                  align: "right" as const,
                  render: (r: Row) => money(r.credit),
                  text: (r: Row) => money(r.credit),
                },
              ]
            : []),
          statusCol,
        ];
  const rowEnd =
    kind === "outlets"
      ? (r: Row) => (
          <Link
            className={editClass}
            href={`/customers?edit=${encodeURIComponent(r.id)}`}
            aria-label={`Edit ${r.name}`}
          >
            Edit
          </Link>
        )
      : canEdit
        ? (r: Row) =>
            // WEB-135: a material loaded from SAP stays SAP's even with SAP off (the database refuses the edit).
            r.product?.sapKey ? (
              <span className="text-sm text-muted">From SAP</span>
            ) : (
              <button
                type="button"
                className={editClass}
                aria-label={`Edit ${r.name}`}
                onClick={() => {
                  setEditing({ row: r, kind: kind as Editing["kind"] });
                  setError("");
                }}
              >
                Edit
              </button>
            )
        : undefined;
  const selected = editing?.row ?? null;
  return (
    <div className="grid gap-4">
      {permissions?.capabilities.includes("admin.manage") ? (
        <Link
          href={`/admin?section=record-data&records=${kind}`}
          className="w-fit text-sm underline"
        >
          Mark records as live or test data
        </Link>
      ) : null}
      <UnderlineTabs
        label="Master data sections"
        items={tabs}
        activeId={kind}
        onChange={(value) => {
          setParams({ tab: value === "products" ? null : value, q: null });
          setCursors([null]);
          setEditing(null);
        }}
      />
      {permissions?.sapOwnsMasters && kind !== "outlets" ? (
        <p className="text-sm text-muted" data-testid="sap-owns-masters">
          {kind === "customers"
            ? "Customers come from SAP."
            : "Products come from SAP."}
        </p>
      ) : null}
      {kind === "products" ? (
        <RecordTable<Product>
          id="products"
          noun={NOUN.products}
          rows={products?.page ?? null}
          rowKey={(r) => r._id}
          columns={[
            {
              ...fact<Product>("name", "Product", (r) => r.name),
              primary: true,
            },
            fact("code", "Code", (r) => r.code),
            fact("unit", "Unit", (r) => r.uom),
            fact("pack", "Pack conversion", (r) => r.uomDisplay ?? r.uom),
            fact("category", "Category", (r) => r.category),
            fact(
              "added",
              "Date added",
              (r) =>
                (r.createdAt ?? r._creationTime) == null
                  ? "Not available"
                  : formatDateTime(r.createdAt ?? r._creationTime),
              (r) => r.createdAt ?? r._creationTime,
            ),
            fact("status", "Status", (r) => (r.active ? "Active" : "Inactive")),
            fact("price", "Price list", productPriceListStatus),
            fact("next", "Next step", (r) =>
              ["No price yet", "Governed price required"].includes(
                r.priceStatus,
              )
                ? canReviewPrices
                  ? "Review prices"
                  : "Ask the office about prices"
                : "Review product",
            ),
          ]}
          filters={[
            {
              key: "status",
              label: "Status",
              value: (r) => (r.active ? "Active" : "Inactive"),
            },
            { key: "category", label: "Category", value: (r) => r.category },
            { key: "unit", label: "Unit", value: (r) => r.uom },
            ...dateFilters<Product>((r) => r.createdAt ?? r._creationTime),
            {
              key: "price",
              label: "Price list",
              value: productPriceListStatus,
            },
          ]}
          load={(signal) =>
            collectTablePages(
              async (cursor) => {
                const result = await apiFetch<{
                  page: Product[];
                  isDone: boolean;
                  continueCursor: string;
                }>("/api/v1/catalog/products/list", {
                  query: orgQueryParams({
                    paginationOpts: { numItems: 100, cursor },
                  }),
                  signal,
                });
                return {
                  rows: result.page,
                  next: result.isDone ? null : result.continueCursor,
                };
              },
              (r) => r._id,
              signal,
            )
          }
          onAdd={
            canEdit
              ? () => {
                  setEditing({ row: null, kind: "products" });
                  setError("");
                }
              : undefined
          }
          actions={
            canEdit
              ? (r) =>
                  r.sapKey ? (
                    <span>From SAP</span>
                  ) : (
                    <button
                      type="button"
                      className={editClass}
                      aria-label={`Edit ${r.name}`}
                      onClick={() => {
                        setEditing({
                          row: rows?.find((row) => row.id === r._id) ?? null,
                          kind: "products",
                        });
                        setError("");
                      }}
                    >
                      Edit
                    </button>
                  )
              : undefined
          }
          detail={() =>
            canReviewPrices ? (
              <Link href="/pricing" className={editClass}>
                Review prices
              </Link>
            ) : null
          }
        />
      ) : (
        <ListPage
          noun={NOUN[kind]}
          rows={rows}
          total={
            page && page.isDone && cursors.length === 1
              ? page.page.length
              : null
          }
          page={1}
          onPage={() => {}}
          q={q}
          onSearch={onSearch}
          searchPlaceholder={`Search ${NOUN[kind].many} by name or code`}
          onAdd={
            canEdit && kind !== "outlets"
              ? () => {
                  setEditing({ row: null, kind: kind as Editing["kind"] });
                  setError("");
                }
              : undefined
          }
          columns={columns}
          rowKey={(r) => r.id}
          rowEnd={rowEnd}
          compactRow={(row) => (
            <ShortRow
              name={row.name}
              meta={row.territory}
              amount=""
              status={row.status}
            >
              <dl className="grid gap-3 sm:grid-cols-2">
                {columns
                  .filter((column) => !column.primary)
                  .map((column) => (
                    <div key={column.key}>
                      <dt className="text-muted">{column.label}</dt>
                      <dd>{column.render(row)}</dd>
                    </div>
                  ))}
              </dl>
            </ShortRow>
          )}
          exportName={NOUN[kind].many}
          loading={page === undefined}
          range={
            rows && page
              ? {
                  from: (cursors.length - 1) * MASTER_PAGE_SIZE + 1,
                  to: (cursors.length - 1) * MASTER_PAGE_SIZE + rows.length,
                  more: !page.isDone,
                }
              : null
          }
        />
      )}
      {kind !== "products" && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Pager
            label="Master data pages"
            page={cursors.length}
            canPrevious={cursors.length > 1}
            canNext={!!page && !page.isDone}
            onPrevious={() => setCursors((old) => old.slice(0, -1))}
            onNext={() =>
              page && setCursors((old) => [...old, page.continueCursor])
            }
          />
          <Button
            variant="outline"
            isPending={busy}
            onPress={() => void exportRows()}
          >
            Export CSV
          </Button>
        </div>
      )}
      <Drawer
        open={!!editing && canEdit}
        title={
          selected
            ? `Edit ${selected.name}`
            : `Add ${editing ? NOUN[editing.kind].one : ""}`
        }
        wide
        onClose={() => setEditing(null)}
      >
        {editing ? (
          <form
            data-telemetry-id="master_data"
            key={selected?.id ?? "new"}
            onSubmit={submit}
            className="grid gap-3 sm:grid-cols-2"
          >
            {editing.kind === "customers" ? (
              <FormField label="Customer Code">
                <input
                  value={selected?.code ?? ""}
                  readOnly
                  placeholder="Assigned when saved"
                />
              </FormField>
            ) : !selected ? (
              <FormField label="Code">
                <input name="code" required />
              </FormField>
            ) : null}
            <FormField label="Name">
              <input name="name" defaultValue={selected?.name} required />
            </FormField>
            {editing.kind === "products" ? (
              <>
                <FormField label="Category">
                  <BusinessChoiceSelect
                    name="category"
                    rows={categories.data?.rows}
                    value={selected?.product?.category}
                    required
                  />
                  {categories.error && (
                    <p role="alert">{categories.error.userMessage}</p>
                  )}
                  <Link href="/admin?section=selection-lists">
                    Add or change choices in Setup
                  </Link>
                </FormField>
                <FormField label="Base unit">
                  <BaseUnitSelect
                    units={units}
                    value={selected?.product?.baseUomId}
                  />
                </FormField>
              </>
            ) : (
              <>
                <FormField label="Channel">
                  <input
                    name="channel"
                    defaultValue={selected?.channel}
                    required
                  />
                </FormField>
                <FormField label="Area">
                  <input
                    name="territory"
                    defaultValue={selected?.territory}
                    required
                  />
                </FormField>
                <FormField label="Credit limit (PHP)">
                  <input
                    name="creditLimit"
                    type="number"
                    min="0"
                    step="0.01"
                    defaultValue={(selected?.credit ?? 0) / 100}
                    required
                  />
                </FormField>
              </>
            )}
            <label className="flex items-center gap-2 text-[14px]">
              <input
                name="active"
                type="checkbox"
                defaultChecked={!selected || selected.status === "Active"}
              />
              Active
            </label>
            <FormField label="Reason">
              <textarea name="reason" rows={2} />
            </FormField>
            {error ? (
              <p role="alert" className="text-sm text-danger sm:col-span-2">
                {error}
              </p>
            ) : null}
            <div className="flex gap-2 sm:col-span-2">
              <Button type="submit" variant="primary" isPending={busy}>
                Save
              </Button>
              <Button variant="outline" onPress={() => setEditing(null)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
      </Drawer>
      {error && !editing ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </div>
  );
}

/** WEB-135: the units load after the form opens; mount the select only once they are here, so the product's
 * current base unit is preselected instead of "Pick a unit" (an uncontrolled select ignores a late default). */
export function BaseUnitSelect({
  units,
  value,
}: {
  units:
    { _id: string; name: string; code: string; active?: boolean }[] | undefined;
  value: string | undefined;
}) {
  if (!units) return <p className="text-sm text-muted">Loading units…</p>;
  return (
    <select name="baseUomId" defaultValue={value ?? ""} required>
      <option value="">Pick a unit</option>
      {units
        .filter((u) => u.active !== false || u._id === value)
        .map((u) => (
          <option key={u._id} value={u._id}>
            {u.name} · {u.code}
            {u.active === false ? " (saved choice)" : ""}
          </option>
        ))}
    </select>
  );
}
