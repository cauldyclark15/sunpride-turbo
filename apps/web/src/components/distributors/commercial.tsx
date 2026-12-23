"use client";
import { useApi } from "../../lib/api";
import { SetupRecords } from "../list-page/setup-records";
import { readPartner } from "./table-columns";
import {
  PartnerOrdersTable,
  PartnerHealthTable,
  readPartnerOrders,
} from "./detail-tables";
import { useState, useRef, useEffect, useCallback } from "react";
import { CreditDecision, type CreditException } from "./credit-decision";
import type {
  Command,
  Health,
  Order,
  Quote,
  Scorecard,
  Workspace,
} from "./types";
import {
  ActionForm,
  buttonClass,
  Empty,
  Field,
  fieldClass,
  manilaToday,
  MiniMetric,
  money,
  number,
  Panel,
  State,
  usePartnerQuery,
  value,
  when,
  words,
} from "./kit";

export function Overview({
  workspace,
  onStock,
  stockAllowed,
}: {
  workspace: Workspace;
  onStock: () => void;
  stockAllowed: boolean;
}) {
  const score = usePartnerQuery<Scorecard>(
      workspace.distributor.id,
      "scorecard",
    ),
    health = usePartnerQuery<Health>(
      workspace.distributor.id,
      "stock-health",
      stockAllowed,
    );
  return (
    <>
      <State query={score}>
        {(s) => (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <MiniMetric
                label="Secondary sales · last 28 days"
                value={money(s.secondaryCentavos)}
                note={`Prior period ${money(s.priorCentavos)} · target ${money(s.targetCentavos)}${s.targetCentavos ? ` · ${Math.round((s.secondaryCentavos / s.targetCentavos) * 100)}% achieved` : ""}`}
              />
              <MiniMetric
                label="Growth against prior period"
                value={
                  s.growthPct === null
                    ? "Unknown"
                    : `${s.growthPct.toFixed(1)}%`
                }
                note="Net retailer invoices less returns; same-length comparison"
              />
              <MiniMetric
                label="Partner scorecard"
                value={
                  s.score === null
                    ? "Incomplete"
                    : `${s.score.toFixed(0)} / 100`
                }
                note={s.nextAction}
              />
            </div>
            <Panel
              title="What needs attention"
              detail="Start with missing declarations, dated stock and incomplete audit evidence."
            >
              <p className="text-sm font-medium">{s.nextAction}</p>
              {stockAllowed ? (
                <div>
                  <button className={buttonClass} onClick={onStock}>
                    Review stock exceptions
                  </button>
                </div>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-4">
                {Object.entries(s.components)
                  .sort((a, b) => (a[1] ?? -1) - (b[1] ?? -1))
                  .map(([k, n]) => (
                    <div key={k} className="border-l-2 border-border pl-3">
                      <p className="text-xs text-muted">
                        {words(k)} · weight {s.weights[k]}%
                      </p>
                      <p className="mt-1 font-medium">
                        {n === null ? "Not measured" : `${n.toFixed(0)} / 100`}
                      </p>
                    </div>
                  ))}
              </div>
              {s.audit ? (
                <p className="text-sm text-muted">
                  Audit {when(s.audit.date)} · {s.audit.findings}
                </p>
              ) : (
                <p className="text-sm text-muted">
                  Channel Development needs to record a capability audit.
                </p>
              )}
            </Panel>
          </>
        )}
      </State>
      {stockAllowed ? (
        <State query={health}>
          {(h) => (
            <Panel
              title="Stock and offtake"
              detail={
                h.stale
                  ? "Stock declaration is missing or stale. Days of inventory stays unknown until stock is current."
                  : `Latest declaration ${when(h.declaration?.date)} · ${h.period.days}-day net offtake window`
              }
            >
              <PartnerHealthTable id={workspace.distributor.id} data={h} />
              <details>
                <summary className="cursor-pointer text-sm font-medium">
                  Daily secondary-sales trend
                </summary>
                <SetupRecords
                  id="partner-secondary-trend"
                  noun="Daily secondary sales"
                  rows={h.trend}
                  rowKey={(t) => t.date}
                  scope={workspace.distributor.id}
                  load={async (signal) =>
                    (
                      await readPartner<Health>(
                        workspace.distributor.id,
                        "stock-health",
                        signal,
                      )
                    ).trend
                  }
                  facts={[
                    ["Date", (t) => t.date, "date"],
                    [
                      "Net secondary sales",
                      (t) => money(t.secondaryCentavos),
                      false,
                      (t) => t.secondaryCentavos,
                    ],
                    ["Next step", () => "Review daily sales"],
                  ]}
                />
              </details>
              <div>
                <button className={buttonClass} onClick={onStock}>
                  Review stock by warehouse and batch
                </button>
              </div>
            </Panel>
          )}
        </State>
      ) : null}
    </>
  );
}
export function PartnerDiscountApproval({
  authority,
  onRequest,
  onRefresh,
}: {
  authority: Quote["authority"];
  onRequest: (reason: string) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  if (authority?.status !== "approval_required") return null;
  return (
    <>
      <p className="text-sm">
        Ask Finance to approve this quotation before ordering.
      </p>
      {!authority.pendingId ? (
        <ActionForm
          title="Escalate this quotation"
          submitLabel="Request independent Finance approval"
          onSubmit={async (f) => onRequest(value(f, "reason"))}
        >
          <Field label="Reason">
            <input
              name="reason"
              required
              maxLength={160}
              className={fieldClass}
            />
          </Field>
        </ActionForm>
      ) : (
        <p className="text-sm">Your request is waiting for Finance.</p>
      )}
      <ActionForm
        title="Check Finance decision"
        submitLabel="Refresh this quotation"
        onSubmit={onRefresh}
      >
        <p>Stock, credit and exact approval facts are checked again.</p>
      </ActionForm>
    </>
  );
}
export function Ordering({
  workspace,
  command,
  canWrite,
}: {
  workspace: Workspace;
  command: Command;
  canWrite: boolean;
}) {
  const id = workspace.distributor.id,
    orders = useApi<{ rows: Order[]; next: null }>(
      ["distributors", id, "orders"],
      async ({ signal }) => ({
        rows: await readPartnerOrders(id, signal),
        next: null,
      }),
    );
  const [preview, setPreview] = useState<Quote | null>(null),
    [cart, setCart] = useState<{ productId: string; quantity: number }[]>([]),
    [po, setPo] = useState("");
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [confirmed, setConfirmed] = useState<Quote | null>(null);
  const [credit, setCredit] = useState<{
    binding: string;
    request: CreditException;
  } | null>(null);
  const [previewOwner, setPreviewOwner] = useState(id);
  const generation = useRef(0);
  const retire = useCallback(() => {
    generation.current++;
  }, []);
  useEffect(() => {
    retire();
    return retire;
  }, [id, canWrite, retire]);
  const binding = JSON.stringify([id, po, cart]);
  const currentCredit = credit?.binding === binding ? credit.request : null;
  return (
    <>
      <p className="text-sm text-muted">
        {workspace.terms.paymentTerms} · delivery lead time{" "}
        {workspace.terms.deliveryLeadDays} days. Stock and credit are checked
        again on confirmation.
      </p>
      {canWrite ? (
        <ActionForm
          title="Raise a primary purchase order"
          submitLabel="Check stock, price and schemes"
          successMessage="Stock, prices and credit checked. Review the quotation before submitting."
          onSubmit={async (f) => {
            const lines = workspace.catalog
              .map((p) => ({
                productId: p.productId,
                quantity: number(f, p.productId),
              }))
              .filter((l) => l.quantity > 0);
            if (!lines.length)
              throw new Error("Enter a quantity for at least one product.");
            const version = ++generation.current;
            setCredit(null);
            setPreview(null);
            setCart(lines);
            const poNumber = value(f, "po");
            setPo(poNumber);
            const quote = (await command("quote", {
              lines,
              poNumber,
            })) as unknown as Quote;
            if (version === generation.current) {
              setPreviewOwner(id);
              setPreview(quote);
            }
          }}
        >
          <Field label="Your purchase order reference">
            <input
              name="po"
              required
              className={fieldClass}
              onChange={() => {
                retire();
                setPreview(null);
                setCredit(null);
              }}
            />
          </Field>
          {workspace.catalog.map((p) => (
            <input
              key={p.productId}
              type="hidden"
              name={p.productId}
              value={quantities[`${id}:${p.productId}`] ?? "0"}
            />
          ))}
          <SetupRecords
            id="partner-order-catalog"
            noun="Order products"
            rows={workspace.catalog}
            rowKey={(p) => p.productId}
            scope={id}
            load={async (signal) =>
              (await readPartner<Workspace>(id, "workspace", signal)).catalog
            }
            facts={[
              ["Product", (p) => p.name],
              ["Code", (p) => p.code],
              ["Unit", (p) => p.uom, true],
              ["Pieces per unit", (p) => p.unitsPerUom],
              [
                "Price",
                (p) => money(p.priceCentavos),
                false,
                (p) => p.priceCentavos,
              ],
              [
                "Available units",
                (p) => Math.floor(p.availableBase / p.unitsPerUom),
              ],
              [
                "Quantity",
                (p) => Number(quantities[`${id}:${p.productId}`] ?? 0),
              ],
              ["Next step", () => "Enter quantity, then check quotation"],
            ]}
            actions={(p) => (
              <input
                type="number"
                min="0"
                max="1000000"
                step="1"
                value={quantities[`${id}:${p.productId}`] ?? "0"}
                aria-label={`Quantity for ${p.name}`}
                className={`${fieldClass} min-w-24`}
                onChange={(e) => {
                  setQuantities((old) => ({
                    ...old,
                    [`${id}:${p.productId}`]: e.target.value,
                  }));
                  retire();
                  setPreview(null);
                  setCredit(null);
                }}
              />
            )}
          />
        </ActionForm>
      ) : null}
      {canWrite && previewOwner === id && preview ? (
        <Panel
          title="Purchase order preview"
          detail="A quotation is not an order. Confirmation refreshes stock and SAP credit."
        >
          <SetupRecords
            id="partner-quote-lines"
            noun="Quoted lines"
            rows={preview.lines}
            rowKey={(l) => l.productId}
            scope={binding}
            load={async (signal) => {
              await readPartner<Workspace>(id, "workspace", signal);
              return preview.lines;
            }}
            facts={[
              ["Product", (l) => l.description],
              ["Quantity", (l) => l.quantity],
              ["Unit", (l) => l.uom, true],
              [
                "Net line value",
                (l) => money(l.lineTotalCentavos),
                false,
                (l) => l.lineTotalCentavos,
              ],
              [
                "Stock",
                (l) => (l.inStock ? "Available" : "Not enough stock"),
                true,
              ],
              ["Next step", () => "Review quotation before confirming"],
            ]}
          />
          <p className="text-xl font-semibold">
            Total {money(preview.totalCentavos)}
          </p>
          <p className="text-sm">
            Credit: {words(preview.credit.status)} ·{" "}
            {preview.credit.authority ?? "SAP adapter"}
          </p>
          <SetupRecords
            id="partner-quote-schemes"
            noun="Quotation schemes"
            rows={preview.schemes}
            rowKey={(s) => s.id}
            scope={binding}
            load={async (signal) => {
              await readPartner<Workspace>(id, "workspace", signal);
              return preview.schemes;
            }}
            facts={[
              ["Scheme", (s) => s.name],
              [
                "Eligibility",
                (s) => (s.eligible ? "Eligible" : "Not eligible"),
                true,
              ],
              [
                "Status",
                (s) => (s.applied ? "Benefit applied" : "Not applied"),
                true,
              ],
              ["Reason", (s) => s.reason],
              ["Next step", () => "Review quotation benefit"],
            ]}
          />
          <SetupRecords
            id="partner-quote-benefits"
            noun="Quotation benefits"
            rows={preview.benefits.map((b, index) => ({ ...b, index }))}
            rowKey={(b) => String(b.index)}
            scope={binding}
            load={async (signal) => {
              await readPartner<Workspace>(id, "workspace", signal);
              return preview.benefits.map((b, index) => ({ ...b, index }));
            }}
            facts={[
              ["Benefit", (b) => b.name],
              [
                "Discount",
                (b) => money(b.discountCentavos),
                false,
                (b) => b.discountCentavos,
              ],
              [
                "Deferred rebate",
                (b) => money(b.earnedCentavos ?? 0),
                false,
                (b) => b.earnedCentavos ?? 0,
              ],
              ["Free product lines", (b) => b.freeGoods.length],
              ["Next step", () => "Review quoted benefit"],
            ]}
          >
            {(b) => (
              <SetupRecords
                id={`partner-quote-free-goods-${b.index}`}
                noun="Free product lines"
                rows={b.freeGoods.map((g, index) => ({ ...g, index }))}
                rowKey={(g) => String(g.index)}
                scope={binding}
                load={async (signal) => {
                  await readPartner<Workspace>(id, "workspace", signal);
                  return b.freeGoods.map((g, index) => ({ ...g, index }));
                }}
                facts={[
                  [
                    "Product",
                    (g) => g.productName ?? "Product name not recorded",
                  ],
                  ["Quantity", (g) => g.quantity],
                  ["Unit", (g) => g.uom, true],
                  ["Next step", () => "Review quoted free item"],
                ]}
              />
            )}
          </SetupRecords>
          {preview.benefits.some(
            (b) => b.discountCentavos > 0 || b.freeGoods.length > 0,
          ) && (
            <ActionForm
              title="Price and discount authority"
              submitLabel="Send exact quotation to Finance"
              successMessage="Review recorded in the existing Finance desk. Confirmation rechecks the current role, channel, value band and decision."
              onSubmit={async () => {
                await command("financial/request", {
                  poNumber: po,
                  lines: cart,
                });
              }}
            >
              <p className="text-sm text-muted">
                Published benefits still require your role's authority. An
                above-limit request needs another authorized person before this
                purchase order can be confirmed.
              </p>
            </ActionForm>
          )}
          {!["within", "no_limit"].includes(preview.credit.status) && (
            <ActionForm
              title="Ask for a credit exception"
              submitLabel="Send to Finance"
              onSubmit={async (f) => {
                const version = generation.current;
                const response = (await command("credit/exception", {
                  poNumber: po,
                  lines: cart,
                  reason: value(f, "creditReason"),
                })) as unknown as CreditException;
                if (version === generation.current)
                  setCredit({ binding, request: response });
              }}
            >
              <Field label="Why this purchase order needs credit">
                <textarea
                  name="creditReason"
                  required
                  minLength={3}
                  maxLength={300}
                  className={fieldClass}
                />
              </Field>
              <p className="text-sm">
                A different Finance approver must review this exact quotation.
                SAP still decides; the account limit is not raised locally.
              </p>
            </ActionForm>
          )}
          {currentCredit && (
            <>
              <CreditDecision request={currentCredit} />
              <ActionForm
                title="Refresh the credit decision"
                submitLabel="Check Finance and SAP"
                onSubmit={async () => {
                  const version = generation.current;
                  const response = (await command("credit/refresh", {
                    id: currentCredit.id,
                  })) as unknown as CreditException;
                  if (version !== generation.current) return;
                  setCredit({ binding, request: response });
                  if (response.phase === "approved") {
                    const quote = (await command("quote", {
                      poNumber: po,
                      lines: cart,
                      sapCreditExceptionId: response.id,
                    })) as unknown as Quote;
                    if (version === generation.current) {
                      setPreviewOwner(id);
                      setPreview(quote);
                    }
                  }
                }}
              >
                <p className="text-sm">
                  Confirmation is enabled only after the provider approves and
                  stock is still available.
                </p>
              </ActionForm>
            </>
          )}
          <PartnerDiscountApproval
            authority={preview.authority}
            onRequest={async (reason) => {
              await command("quote/approval", { lines: cart, reason });
              setPreview(
                (await command("quote", { lines: cart })) as unknown as Quote,
              );
            }}
            onRefresh={async () =>
              setPreview(
                (await command("quote", { lines: cart })) as unknown as Quote,
              )
            }
          />
          {preview.canConfirm ? (
            <ActionForm
              title="Confirm this purchase order"
              submitLabel="Submit purchase order"
              onSubmit={async () => {
                await command("orders", {
                  poNumber: po,
                  lines: cart,
                  ...(currentCredit?.phase === "approved"
                    ? { sapCreditExceptionId: currentCredit.id }
                    : {}),
                });
                setConfirmed(preview);
                setPreview(null);
              }}
            >
              <p className="text-sm">
                {po} · {money(preview.totalCentavos)}
              </p>
            </ActionForm>
          ) : (
            <Empty>
              Confirmation is blocked. Resolve accreditation, stock, SAP credit
              or Finance discount authority before ordering.
            </Empty>
          )}
        </Panel>
      ) : null}
      {confirmed ? (
        <Panel
          title="Purchase order submitted"
          detail="Your acknowledgement and promised delivery are listed in the order history below."
        >
          <p className="text-lg font-semibold">
            {money(confirmed.totalCentavos)}
          </p>
          {confirmed.benefits.map((b) => (
            <p key={b.name} className="text-sm">
              {b.name} · {money(b.discountCentavos)} discount
            </p>
          ))}
          <p className="text-sm">
            Credit check at confirmation: {words(confirmed.credit.status)} ·{" "}
            {when(confirmed.credit.checkedAt)}
          </p>
        </Panel>
      ) : null}
      <State query={orders}>
        {(o) => (
          <Panel title="Acknowledgements and delivery dates">
            <PartnerOrdersTable id={id} rows={o.rows} />
          </Panel>
        )}
      </State>
    </>
  );
}
export function Stock({
  workspace,
  command,
  canWrite,
}: {
  workspace: Workspace;
  command: Command;
  canWrite: boolean;
}) {
  const query = usePartnerQuery<Health>(
    workspace.distributor.id,
    "stock-health",
  );
  const [batches, setBatches] = useState<Record<string, number>>({});
  return (
    <>
      <State query={query}>
        {(h) => (
          <Panel
            title="Stock health by SKU and location"
            detail={`Current declaration: ${when(h.declaration?.date)}. Near-expiry bands and stock targets are editable by Channel Development.`}
          >
            <PartnerHealthTable id={workspace.distributor.id} data={h} />
          </Panel>
        )}
      </State>
      {canWrite ? (
        <ActionForm
          title="Daily stock declaration"
          submitLabel="Submit complete declaration"
          detail="Enter total physical pieces for each batch. Existing days need the next revision; the earlier declaration is retained."
          onSubmit={async (f) => {
            const rows = workspace.locations.flatMap((l) =>
              workspace.catalog.flatMap((p) =>
                Array.from(
                  { length: batches[`${l.id}:${p.productId}`] ?? 1 },
                  (_, i) => ({
                    productId: p.productId,
                    locationId: l.id,
                    batch: value(f, `batch:${l.id}:${p.productId}:${i}`),
                    quantityBase: number(f, `qty:${l.id}:${p.productId}:${i}`),
                    expiry:
                      value(f, `expiry:${l.id}:${p.productId}:${i}`) || null,
                  }),
                ),
              ),
            );
            await command("stock", {
              stockDate: value(f, "date"),
              revision: number(f, "revision"),
              source: "portal",
              lines: rows,
            });
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Stock date">
              <input
                type="date"
                name="date"
                defaultValue={manilaToday()}
                required
                className={fieldClass}
              />
            </Field>
            <Field label="Revision">
              <input
                type="number"
                min="1"
                name="revision"
                defaultValue={
                  query.data?.declaration?.date === manilaToday()
                    ? query.data.declaration.revision + 1
                    : 1
                }
                required
                className={fieldClass}
              />
            </Field>
          </div>
          {workspace.locations.map((l) => (
            <fieldset
              key={l.id}
              className="grid gap-3 rounded-lg border border-border p-4"
            >
              <legend className="px-2 text-sm font-medium">
                {l.name} · {words(l.kind)}
              </legend>
              {workspace.catalog.map((p) => (
                <div
                  key={p.productId}
                  className="grid gap-3 border-b border-border pb-4"
                >
                  <p className="text-sm font-medium">{p.name}</p>
                  {Array.from(
                    { length: batches[`${l.id}:${p.productId}`] ?? 1 },
                    (_, i) => (
                      <div key={i} className="grid gap-3 sm:grid-cols-3">
                        <Field label={`Batch ${i + 1}`}>
                          <input
                            required
                            name={`batch:${l.id}:${p.productId}:${i}`}
                            className={fieldClass}
                          />
                        </Field>
                        <Field label="Pieces">
                          <input
                            required
                            type="number"
                            min="0"
                            step="1"
                            name={`qty:${l.id}:${p.productId}:${i}`}
                            className={fieldClass}
                          />
                        </Field>
                        <Field label="Expiry">
                          <input
                            type="date"
                            name={`expiry:${l.id}:${p.productId}:${i}`}
                            className={fieldClass}
                          />
                        </Field>
                      </div>
                    ),
                  )}
                  <button
                    type="button"
                    className="text-left text-xs underline"
                    onClick={() =>
                      setBatches({
                        ...batches,
                        [`${l.id}:${p.productId}`]:
                          (batches[`${l.id}:${p.productId}`] ?? 1) + 1,
                      })
                    }
                  >
                    Add another batch of {p.name}
                  </button>
                </div>
              ))}
            </fieldset>
          ))}
        </ActionForm>
      ) : null}
    </>
  );
}
