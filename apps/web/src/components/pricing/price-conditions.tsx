"use client";

import { Button } from "@heroui/react";
import Link from "next/link";
import { FormField, Pager } from "@sunpride/ui";
import { useRef, useState, type FormEvent } from "react";
import { apiFetch, mutate, useApi, useLive } from "../../lib/api";
import { manilaToday } from "../../lib/outside-calls";
import { Drawer } from "../cockpit/kit/drawer";
import { money } from "../orders/model";
import { shortDate } from "./page-tabs";
import { ConditionFileUpload } from "./condition-file-upload";

type Combination = "customer" | "price_list" | "general" | "plant";
type Condition = {
  id: string;
  vatBasis: string;
  combination: Combination;
  salesOrgCode: string;
  distributionChannelCode: string;
  outletId: string | null;
  customerCode?: string;
  customerName?: string;
  priceListCode: string | null;
  plantCode: string | null;
  productId: string;
  productCode?: string;
  productName?: string;
  uom: string;
  unitPriceCentavos: number;
  source: string;
  effectiveFrom: number;
  effectiveTo: number | null;
};
type Config = {
  label: string;
  order: Combination[];
  vatProcedures: Record<string, string>;
  procedureNames?: Record<string, string>;
  priceList: string;
  plant: string;
  vat?: { rateBasisPoints: number; rule: string };
};
type Page = {
  rows: Condition[];
  next: string | null;
  canEdit: boolean;
  config: Config;
  combinations: Record<Combination, string>;
};
type Price = {
  unitPriceCentavos: number | null;
  sourceLabel?: string;
  source: string;
  vatBasis?: string;
  vatExempt?: boolean;
  grossKnown?: boolean;
  sourceUnitPriceCentavos?: number;
  unitVatCentavos?: number | null;
  taxBasisPoints?: number;
};
export type PriceTrace = {
  reason: string | null;
  vatBasis: string | null;
  pricingProcedure?: { code: string; name: string | null } | null;
  applied: Price;
  attempts: {
    combination: string;
    label: string;
    matched: boolean;
    reason: string;
    unitPriceCentavos: number | null;
  }[];
};
type Ref = { code: string; name: string; salesOrgCode: string };
const labels: Record<Combination, string> = {
  customer: "Customer",
  price_list: "Pricelist",
  general: "Material",
  plant: "Plant",
};
const combinations: Combination[] = [
  "customer",
  "price_list",
  "general",
  "plant",
];
const day = (v: FormDataEntryValue | null) =>
  new Date(`${String(v)}T00:00:00+08:00`).getTime();
const message = (e: unknown) =>
  e instanceof Error
    ? "userMessage" in e
      ? String(e.userMessage)
      : e.message
    : "The change could not be saved";

/** Search and page the authorities, never truncate a long customer or material picker. */
export function PricingChoice({
  kind,
  name,
  value,
  onChange,
}: {
  kind: "customer" | "product";
  name: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const query = { kind, q: search, cursor: cursors.at(-1) };
  const choices = useApi<{
    rows: { id: string; code: string; name: string }[];
    next: string | null;
  }>(["pricing", "choices", query], ({ signal }) =>
    apiFetch("/api/v1/pricing/conditions/options", { query, signal }),
  );
  return (
    <div className="grid gap-2">
      <FormField
        label={`Find ${kind === "customer" ? "customer" : "material"}`}
      >
        <input
          value={search}
          aria-label={`Find ${kind === "customer" ? "customer" : "material"}`}
          onChange={(e) => {
            setSearch(e.target.value);
            setCursors([]);
          }}
          placeholder="Search by name or code"
        />
      </FormField>
      <FormField label={kind === "customer" ? "Customer" : "Material"}>
        <select
          name={name}
          aria-label={kind === "customer" ? "Customer" : "Material"}
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Choose…</option>
          {value && !choices.data?.rows.some((r) => r.id === value) ? (
            <option value={value}>Selected {kind}</option>
          ) : null}
          {choices.data?.rows.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name} ({r.code})
            </option>
          ))}
        </select>
      </FormField>
      {choices.error ? <p role="alert">{choices.error.userMessage}</p> : null}
      <Pager
        label={`${kind} choices`}
        page={cursors.length + 1}
        canPrevious={!!cursors.length}
        canNext={!!choices.data?.next}
        onPrevious={() => setCursors((c) => c.slice(0, -1))}
        onNext={() =>
          choices.data?.next && setCursors((c) => [...c, choices.data!.next!])
        }
      />
    </div>
  );
}

export function PriceCheckResult({ trace }: { trace: PriceTrace }) {
  const a = trace.applied;
  const exclusive = a.vatBasis === "exclusive";
  return (
    <section className="grid gap-3" aria-label="Price check result">
      <p>
        {a.sourceLabel ??
          (a.unitPriceCentavos === null
            ? "No available price"
            : "Existing price-list or account price")}{" "}
        · {money(a.unitPriceCentavos)}
      </p>
      {trace.pricingProcedure ? (
        <p className="text-sm">
          Customer pricing procedure:{" "}
          {trace.pricingProcedure.name ?? trace.pricingProcedure.code}
        </p>
      ) : null}
      {a.vatBasis && a.grossKnown !== false ? (
        <dl className="grid grid-cols-2 gap-1 text-sm sm:max-w-sm">
          {exclusive ? (
            <>
              <dt>Price before VAT</dt>
              <dd className="text-right">
                {money(a.sourceUnitPriceCentavos ?? null)}
              </dd>
            </>
          ) : null}
          <dt>{a.vatExempt ? "VAT (VAT exempt)" : `VAT ${vatRate(a)}`}</dt>
          <dd className="text-right">
            {a.vatExempt ? "None" : money(a.unitVatCentavos ?? null)}
          </dd>
          <dt>Selling price</dt>
          <dd className="text-right">{money(a.unitPriceCentavos)}</dd>
        </dl>
      ) : null}
      {a.grossKnown === false ? (
        <p role="alert">
          No VAT rate covers this date, so the amount stays before VAT and the
          office confirms the total.
        </p>
      ) : null}
      {trace.reason ? (
        <p>
          {trace.reason}. Existing price lists and account prices are checked
          next.
        </p>
      ) : null}
      <ol className="grid gap-2 list-decimal pl-5">
        {trace.attempts.map((a) => (
          <li key={a.combination}>
            <p>
              {a.label}
              {a.matched ? " · Applied" : ""}
            </p>
            <p className="text-sm text-muted">
              {a.reason}
              {a.unitPriceCentavos !== null
                ? ` · ${money(a.unitPriceCentavos)}`
                : ""}
            </p>
          </li>
        ))}
      </ol>
      <p className="text-sm text-muted">{VAT_RULE}</p>
    </section>
  );
}
const VAT_RULE =
  "VAT-exclusive prices add 12% VAT unless the material is VAT exempt. VAT-inclusive prices are used as entered.";
const vatRate = (p: Price) =>
  p.taxBasisPoints ? `${p.taxBasisPoints / 100}%` : "";

export function PriceConditions() {
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [cursors, setCursors] = useState<string[]>([]);
  const query = { ...filters, cursor: cursors.at(-1) };
  const page = useApi<Page>(["pricing", "conditions", query], ({ signal }) =>
    apiFetch("/api/v1/pricing/conditions", { query, signal }),
  );
  // Confirm access before loading the pickers or mounting the price tools.
  const canRead = !!page.data && !page.error;
  const refs = useApi<{ lists: Record<string, Ref[]> }>(
    canRead ? ["customers", "reference"] : null,
    "/api/v1/customers/reference",
  );
  const lists = useApi<{ rows: { code: string; name: string }[] }>(
    canRead ? ["pricing", "lists"] : null,
    "/api/v1/pricing/price-lists",
  );
  const [editing, setEditing] = useState<Condition | "new" | null>(null);
  const [combination, setCombination] = useState<Combination>("general");
  const [org, setOrg] = useState("");
  const [customer, setCustomer] = useState("");
  const [product, setProduct] = useState("");
  const [checkCustomer, setCheckCustomer] = useState("");
  const [checkProduct, setCheckProduct] = useState("");
  const [trace, setTrace] = useState<PriceTrace | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  useLive(["orders"], [["pricing"]]);
  const filter = (key: string, value: string) => {
    setFilters((f) => {
      const next = { ...f };
      if (value) next[key] = value;
      else delete next[key];
      return next;
    });
    setCursors([]);
  };
  const options = (key: string, parent?: string) =>
    refs.data?.lists[key]?.filter(
      (r) => parent === undefined || r.salesOrgCode === parent,
    ) ?? [];
  const old = editing && editing !== "new" ? editing : null;
  const intent = useRef<{ hash: string; key: string } | null>(null);
  async function save(action: string, body: Record<string, unknown>) {
    if (busy) return false;
    const hash = JSON.stringify([action, body]);
    if (intent.current?.hash !== hash)
      intent.current = { hash, key: crypto.randomUUID() };
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await mutate(`/api/v1/pricing/conditions/${action}`, body, {
        invalidate: [["pricing"], ["customers"]],
        idempotencyKey: intent.current.key,
      });
      intent.current = null;
      setNotice("Saved. Earlier prices and orders are kept.");
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const keys = old
      ? {
          combination: old.combination,
          vatBasis: old.vatBasis,
          salesOrgCode: old.salesOrgCode,
          distributionChannelCode: old.distributionChannelCode,
          outletId: old.outletId,
          priceListCode: old.priceListCode,
          plantCode: old.plantCode,
          productId: old.productId,
          uom: old.uom,
          source: old.source,
          replaceId: old.id,
        }
      : {
          combination,
          vatBasis: String(f.get("vatBasis")),
          salesOrgCode: org,
          distributionChannelCode: String(f.get("distributionChannelCode")),
          outletId: combination === "customer" ? customer : null,
          priceListCode:
            combination === "price_list"
              ? String(f.get("priceListCode"))
              : null,
          plantCode:
            combination === "plant" ? String(f.get("plantCode")) : null,
          source: String(f.get("source")),
        };
    const base = {
      ...keys,
      effectiveFrom: day(f.get("effectiveFrom")),
      effectiveTo: f.get("effectiveTo") ? day(f.get("effectiveTo")) : null,
    };
    let action = old ? "replace" : "create";
    let body: Record<string, unknown> = {
      ...base,
      productId: old?.productId ?? product,
      uom: old?.uom ?? String(f.get("uom")),
      unitPriceCentavos: Number(f.get("price")),
    };
    if (importing && !old) {
      try {
        const rows = String(f.get("rows"))
          .trim()
          .split(/\r?\n/)
          .map((line, i) => {
            const cells = line.split(",").map((s) => s.trim());
            if (
              cells.length !== 3 ||
              !cells[0] ||
              !cells[1] ||
              !/^\d+$/.test(cells[2] ?? "") ||
              !Number.isSafeInteger(Number(cells[2]))
            )
              throw new Error(
                `Row ${i + 1}: use material code, unit, whole centavos.`,
              );
            return {
              ...base,
              productCode: cells[0],
              uom: cells[1],
              unitPriceCentavos: Number(cells[2]),
            };
          });
        if (!rows.length || rows.length > 100)
          throw new Error("Import 1–100 rows at a time.");
        action = "import";
        body = { rows };
      } catch (e) {
        setError(message(e));
        return;
      }
    }
    if (await save(action, body)) setEditing(null);
  }
  async function check(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setTrace(null);
    const f = new FormData(e.currentTarget);
    try {
      setTrace(
        await apiFetch<PriceTrace>("/api/v1/pricing/conditions/check", {
          query: {
            outletId: checkCustomer,
            productId: checkProduct,
            uom: String(f.get("uom")),
            at: day(f.get("at")),
          },
        }),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  if (page.error) {
    const nationalOfficeOnly =
      page.error.status === 403 && page.error.code === "out_of_scope";
    return (
      <section
        aria-label="Price conditions"
        className="grid justify-items-start gap-3 rounded-xl border border-border p-4"
      >
        <h2 className="font-semibold">Price conditions</h2>
        <p role="alert">
          {nationalOfficeOnly
            ? "Price conditions are kept by the national office. Ask the national office to check or change a price."
            : page.error.userMessage}
        </p>
        {page.error.retryable ? (
          <Button onPress={() => void page.refetch()}>Try again</Button>
        ) : null}
        <Link href="/pricing" className="text-sm underline">
          Back to Price lists
        </Link>
      </section>
    );
  }
  if (!page.data) return <p role="status">Loading price conditions…</p>;
  return (
    <div className="grid gap-5">
      <section
        className="rounded-xl border border-border p-4 grid gap-2"
        aria-label="Pricing rules"
      >
        <h2 className="font-semibold">Price conditions</h2>
        <p>
          The first available price wins, in this order. The general material
          price comes before the Plant price.
        </p>
        <ol className="list-decimal pl-5">
          {page.data?.config.order.map((k) => (
            <li key={k}>{page.data?.combinations[k]}</li>
          ))}
        </ol>
        <p className="text-sm text-muted">
          Pricelist is the price list assigned to the customer. Plant is the
          customer&rsquo;s delivering plant. The customer&rsquo;s pricing
          procedure sets the VAT basis:{" "}
          {Object.entries(page.data?.config.vatProcedures ?? {})
            .map(
              ([code, basis]) =>
                `${page.data?.config.procedureNames?.[code] ?? code} = VAT ${basis}`,
            )
            .join("; ")}
          . {VAT_RULE}
        </p>
      </section>
      {page.data?.canEdit ? <ConditionFileUpload /> : null}
      <VatExemptMaterials />
      {error ? <p role="alert">{error}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      <section className="grid gap-3" aria-label="Price condition list">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-medium">Maintained prices</h3>
          {page.data?.canEdit ? (
            <Button
              onPress={() => {
                setEditing("new");
                setCombination("general");
                setOrg("");
                setCustomer("");
                setProduct("");
                setImporting(false);
                setError("");
              }}
            >
              Add price condition
            </Button>
          ) : (
            <p className="text-sm text-muted">Read only</p>
          )}
        </div>
        <div className="grid items-start gap-3 sm:grid-cols-3">
          <FormField label="VAT basis">
            <select
              value={filters.vatBasis ?? ""}
              onChange={(e) => filter("vatBasis", e.target.value)}
            >
              <option value="">Both VAT bases</option>
              <option value="inclusive">VAT inclusive</option>
              <option value="exclusive">Before VAT</option>
            </select>
          </FormField>
          <FormField label="Combination">
            <select
              value={filters.combination ?? ""}
              onChange={(e) => filter("combination", e.target.value)}
            >
              <option value="">All combinations</option>
              {combinations.map((c) => (
                <option key={c} value={c}>
                  {labels[c]}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Active on date">
            <input
              type="date"
              onChange={(e) =>
                filter("at", e.target.value ? String(day(e.target.value)) : "")
              }
            />
          </FormField>
          <FormField label="Sales organization">
            <select
              value={filters.salesOrgCode ?? ""}
              onChange={(e) => filter("salesOrgCode", e.target.value)}
            >
              <option value="">All sales organizations</option>
              {options("sales_organization").map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name} ({r.code})
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Distribution channel code">
            <input
              value={filters.distributionChannelCode ?? ""}
              onChange={(e) =>
                filter("distributionChannelCode", e.target.value)
              }
            />
          </FormField>
          <PricingChoice
            kind="product"
            name="filterProduct"
            value={filters.productId ?? ""}
            onChange={(v) => filter("productId", v)}
          />
          {filters.productId ? (
            <Button variant="outline" onPress={() => filter("productId", "")}>
              Clear material filter
            </Button>
          ) : null}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead>
              <tr>
                <th className="p-3">Material / unit</th>
                <th className="p-3">Price key</th>
                <th className="p-3">Amount</th>
                <th className="p-3">Dates</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {page.data?.rows.map((r) => (
                <tr key={r.id} className="border-t border-border">
                  <td className="p-3">
                    {r.productName} ({r.productCode}) · {r.uom}
                    {r.source === "sample" ? <p>Sample data</p> : null}
                  </td>
                  <td className="p-3">
                    {labels[r.combination]} · {r.salesOrgCode}/
                    {r.distributionChannelCode}
                    <p>{r.customerName ?? r.priceListCode ?? r.plantCode}</p>
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    {money(r.unitPriceCentavos)}
                    <p>
                      {r.vatBasis === "exclusive"
                        ? "before VAT"
                        : "VAT inclusive"}
                    </p>
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    {shortDate(r.effectiveFrom)} →{" "}
                    {r.effectiveTo ? shortDate(r.effectiveTo) : "No end date"}
                  </td>
                  <td className="p-3">
                    {page.data?.canEdit ? (
                      <Button
                        variant="outline"
                        onPress={() => {
                          setEditing(r);
                          setImporting(false);
                          setError("");
                        }}
                      >
                        Replace / end-date
                      </Button>
                    ) : (
                      "Read only"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {page.data && !page.data.rows.length ? (
          <p>
            No price conditions match these filters. Existing price lists remain
            unchanged.
          </p>
        ) : null}
        <Pager
          label="Price condition pages"
          page={cursors.length + 1}
          canPrevious={!!cursors.length}
          canNext={!!page.data?.next}
          onPrevious={() => setCursors((c) => c.slice(0, -1))}
          onNext={() =>
            page.data?.next && setCursors((c) => [...c, page.data!.next!])
          }
        />
      </section>
      <section
        className="grid gap-3 rounded-xl border border-border p-4"
        aria-label="Check a price"
      >
        <h3 className="font-semibold">Check a price</h3>
        <form onSubmit={check} className="grid gap-3 sm:grid-cols-2">
          <PricingChoice
            kind="customer"
            name="outletId"
            value={checkCustomer}
            onChange={setCheckCustomer}
          />
          <PricingChoice
            kind="product"
            name="productId"
            value={checkProduct}
            onChange={setCheckProduct}
          />
          <FormField label="Selling unit">
            <input
              name="uom"
              aria-label="Selling unit"
              required
              maxLength={32}
            />
          </FormField>
          <FormField label="Price date">
            <input
              name="at"
              type="date"
              required
              defaultValue={manilaToday()}
            />
          </FormField>
          <div>
            <Button type="submit" isDisabled={busy}>
              Check a price
            </Button>
          </div>
        </form>
        {trace ? <PriceCheckResult trace={trace} /> : null}
      </section>
      <Drawer
        open={!!editing && !!page.data?.canEdit}
        title={old ? "Replace or end-date price" : "Add price condition"}
        onClose={() => setEditing(null)}
      >
        <form key={old?.id ?? "new"} onSubmit={submit} className="grid gap-3">
          {old ? (
            <p>
              {labels[old.combination]} · {old.productName} · {old.uom} ·{" "}
              {old.vatBasis === "exclusive" ? "before VAT" : "VAT inclusive"}.
              The original price is retained.
            </p>
          ) : (
            <>
              <FormField label="Combination">
                <select
                  name="combination"
                  aria-label="Combination"
                  value={combination}
                  onChange={(e) =>
                    setCombination(e.target.value as Combination)
                  }
                >
                  {combinations.map((c) => (
                    <option key={c} value={c}>
                      {labels[c]}
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="VAT basis">
                <select name="vatBasis" required>
                  <option value="inclusive">VAT inclusive</option>
                  <option value="exclusive">Before VAT</option>
                </select>
              </FormField>
              <FormField label="Sales organization">
                <select
                  name="salesOrgCode"
                  aria-label="Sales organization"
                  value={org}
                  onChange={(e) => setOrg(e.target.value)}
                  required
                >
                  <option value="">Choose…</option>
                  {options("sales_organization").map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.name} ({r.code})
                    </option>
                  ))}
                </select>
              </FormField>
              <FormField label="Distribution channel">
                <select name="distributionChannelCode" key={org} required>
                  <option value="">Choose…</option>
                  {options("distribution_channel", org).map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.name} ({r.code})
                    </option>
                  ))}
                </select>
              </FormField>
              {combination === "customer" ? (
                <PricingChoice
                  kind="customer"
                  name="outletId"
                  value={customer}
                  onChange={setCustomer}
                />
              ) : null}
              {combination === "price_list" ? (
                <FormField label="Price list">
                  <select name="priceListCode" required>
                    <option value="">Choose…</option>
                    {lists.data?.rows.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.name} ({l.code})
                      </option>
                    ))}
                  </select>
                </FormField>
              ) : null}
              {combination === "plant" ? (
                <FormField label="Delivering plant">
                  <select name="plantCode" key={org} required>
                    <option value="">Choose…</option>
                    {options("delivering_plant", org).map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.name} ({r.code})
                      </option>
                    ))}
                  </select>
                </FormField>
              ) : null}
              <FormField label="Data source">
                <select name="source">
                  <option value="office">Office price</option>
                  <option value="sample">Clearly labelled sample price</option>
                </select>
              </FormField>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={importing}
                  onChange={(e) => setImporting(e.target.checked)}
                />
                Import material rows for these keys
              </label>
              {!importing ? (
                <>
                  <PricingChoice
                    kind="product"
                    name="productId"
                    value={product}
                    onChange={setProduct}
                  />
                  <FormField label="Selling unit">
                    <input
                      name="uom"
                      aria-label="Selling unit"
                      required
                      maxLength={32}
                    />
                  </FormField>
                </>
              ) : null}
            </>
          )}
          {importing && !old ? (
            <FormField
              label="Material, unit, price"
              hint="Example: SAMPLE-MATERIAL,PC,1250 · 100 = ₱1"
            >
              <textarea name="rows" rows={5} required />
            </FormField>
          ) : (
            <FormField
              label="Price · centavos"
              hint="Enter the amount on the chosen VAT basis. Before-VAT amounts get 12% VAT added when sold, unless the material is VAT exempt."
            >
              <input
                name="price"
                type="number"
                min="0"
                step="1"
                max="99999999999999"
                required
                defaultValue={old?.unitPriceCentavos}
              />
            </FormField>
          )}
          <FormField label={old ? "New price starts on" : "Starts on"}>
            <input
              name="effectiveFrom"
              type="date"
              required
              defaultValue={manilaToday()}
            />
          </FormField>
          <FormField label="Ends on (not included)">
            <input
              name="effectiveTo"
              type="date"
              defaultValue={
                old?.effectiveTo ? shortDateInput(old.effectiveTo) : ""
              }
            />
          </FormField>
          {error ? <p role="alert">{error}</p> : null}
          <Button type="submit" isDisabled={busy}>
            {old ? "Replace price" : "Save price conditions"}
          </Button>
        </form>
        {old ? (
          <form
            className="mt-6 grid gap-3 border-t border-border pt-4"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void save("end", {
                id: old.id,
                effectiveTo: day(f.get("end")),
              }).then((ok) => {
                if (ok) setEditing(null);
              });
            }}
          >
            <FormField label="Stop using this price from">
              <input
                type="date"
                name="end"
                required
                defaultValue={manilaToday()}
              />
            </FormField>
            <Button type="submit" variant="outline" isDisabled={busy}>
              End-date without replacement
            </Button>
          </form>
        ) : null}
      </Drawer>
    </div>
  );
}
/** SP-0317: office-maintained VAT-exempt materials. Not exempt unless marked here. */
export function VatExemptMaterials() {
  const [cursors, setCursors] = useState<string[]>([]);
  const query = { cursor: cursors.at(-1) };
  const list = useApi<{
    rows: { id: string; code: string; name: string }[];
    next: string | null;
    canEdit: boolean;
  }>(["pricing", "vat-exempt", query], ({ signal }) =>
    apiFetch("/api/v1/pricing/conditions/vat-exempt", { query, signal }),
  );
  const [product, setProduct] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const intent = useRef<{ hash: string; key: string } | null>(null);
  async function mark(productId: string, vatExempt: boolean) {
    if (busy || !productId) return;
    const body = { productId, vatExempt },
      hash = JSON.stringify(body);
    if (intent.current?.hash !== hash)
      intent.current = { hash, key: crypto.randomUUID() };
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await mutate("/api/v1/pricing/conditions/vat-exempt", body, {
        invalidate: [["pricing"]],
        idempotencyKey: intent.current.key,
      });
      intent.current = null;
      setNotice(
        vatExempt
          ? "Material marked VAT exempt."
          : "Material no longer VAT exempt.",
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="grid gap-3 rounded-xl border border-border p-4"
      aria-label="VAT-exempt materials"
    >
      <h3 className="font-semibold">VAT-exempt materials</h3>
      <p className="text-sm text-muted">
        Materials are not VAT exempt unless marked here. VAT-exempt materials
        get no VAT amount and no VAT rate.
      </p>
      {list.error ? <p role="alert">{list.error.userMessage}</p> : null}
      {list.data && !list.data.rows.length ? (
        <p>No material is marked VAT exempt.</p>
      ) : null}
      <ul className="grid gap-2">
        {list.data?.rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-3">
            <span>
              {r.name} ({r.code})
            </span>
            {list.data?.canEdit ? (
              <Button
                variant="outline"
                isDisabled={busy}
                onPress={() => void mark(r.id, false)}
              >
                Remove VAT exempt
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <Pager
        label="VAT-exempt material pages"
        page={cursors.length + 1}
        canPrevious={!!cursors.length}
        canNext={!!list.data?.next}
        onPrevious={() => setCursors((c) => c.slice(0, -1))}
        onNext={() =>
          list.data?.next && setCursors((c) => [...c, list.data!.next!])
        }
      />
      {list.data?.canEdit ? (
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void mark(product, true);
          }}
        >
          <PricingChoice
            kind="product"
            name="vatExemptProduct"
            value={product}
            onChange={setProduct}
          />
          <div>
            <Button type="submit" isDisabled={busy || !product}>
              Mark VAT exempt
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-sm text-muted">Read only</p>
      )}
      {error ? <p role="alert">{error}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
    </section>
  );
}
function shortDateInput(at: number) {
  return new Date(at + 8 * 3600_000).toISOString().slice(0, 10);
}
