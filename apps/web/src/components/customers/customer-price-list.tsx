"use client";
import { Button } from "@heroui/react";
import { FormField } from "@sunpride/ui";
import { useRef, useState, type FormEvent } from "react";
import { apiFetch, mutate, useApi } from "../../lib/api";

/** Office-only pricing assignment, separate from the client's enrollment requirements. */
export function CustomerPriceList({ outletId }: { outletId: string }) {
  const data = useApi<{ priceListCode: string | null; canEdit: boolean }>(
    ["pricing", "customer-list", outletId],
    ({ signal }) =>
      apiFetch("/api/v1/pricing/conditions/customer", {
        query: { outletId },
        signal,
      }),
  );
  const lists = useApi<{ rows: { code: string; name: string }[] }>(
    data.data?.canEdit ? ["pricing", "lists"] : null,
    "/api/v1/pricing/price-lists",
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const intent = useRef<{ hash: string; key: string } | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError("");
    const body = { outletId, priceListCode: String(f.get("code")) || null },
      hash = JSON.stringify(body);
    if (intent.current?.hash !== hash)
      intent.current = { hash, key: crypto.randomUUID() };
    try {
      await mutate("/api/v1/pricing/conditions/assign", body, {
        invalidate: [["pricing"], ["customers"]],
        idempotencyKey: intent.current.key,
      });
      intent.current = null;
      setNotice("Customer price list saved.");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "The price list could not be saved",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="grid gap-3 rounded-xl border border-border p-4"
      aria-label="Customer price list"
    >
      <h3 className="font-medium">Customer price list</h3>
      <p className="text-sm text-muted">
        Optional. When the customer has no customer price, the prices of this
        price list are used (Prices &gt; Price conditions). Leave it empty to
        skip the Pricelist level.
      </p>
      {data.error ? (
        <p role="alert">{data.error.message}</p>
      ) : data.data?.canEdit ? (
        <form
          key={data.data.priceListCode ?? "empty"}
          onSubmit={submit}
          className="grid gap-3"
        >
          <FormField label="Price list">
            <select
              name="code"
              aria-label="Customer price list"
              defaultValue={data.data.priceListCode ?? ""}
            >
              <option value="">No price-list assignment</option>
              {data.data.priceListCode &&
              !lists.data?.rows.some(
                (l) => l.code === data.data?.priceListCode,
              ) ? (
                <option value={data.data.priceListCode}>
                  {data.data.priceListCode}
                </option>
              ) : null}
              {lists.data?.rows.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} ({l.code})
                </option>
              ))}
            </select>
          </FormField>
          <div>
            <Button
              type="submit"
              variant="outline"
              isDisabled={busy || !lists.data}
            >
              Save price list
            </Button>
          </div>
        </form>
      ) : (
        <p>{data.data?.priceListCode ?? "No price-list assignment"}</p>
      )}
      {error || lists.error ? (
        <p role="alert">{error || lists.error?.message}</p>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
    </section>
  );
}
