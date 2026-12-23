"use client";
import { useState } from "react";
import { actionErrorMessage, apiFetch, useApi } from "../../lib/api";
import { RecordTable, fact, dateFilters } from "../list-page/record-table";
import type { Options, Term } from "./model";
import { filePayload, downloadDocument } from "./documents";
import {
  Field,
  Form,
  Notice,
  action,
  dateText,
  inputClass,
  iso,
  label,
  panel,
  php,
  text,
  useCommand,
} from "./kit";

function ConditionRows({ conditions }: { conditions: Term["conditions"] }) {
  return (
    <ul className="my-4 grid gap-2 text-sm">
      {conditions.map((l) => (
        <li
          key={l.id}
          className="flex justify-between gap-4 border-b border-border py-2"
        >
          <span>
            {label(l.kind)}
            {l.product_name ? ` · ${l.product_name} / ${l.uom}` : ""}
          </span>
          <span className="shrink-0 font-medium">
            {l.amount_centavos !== null
              ? php(l.amount_centavos)
              : `${Number(l.rate_bps) / 100}%`}
          </span>
        </li>
      ))}
    </ul>
  );
}
type Condition = {
  kind: string;
  productCode: string;
  uom: string;
  amountCentavos: string;
  rateBps: string;
};
export function TradeTerms({
  options,
  canEdit,
  canApprove,
  userId,
}: {
  options: Options;
  canEdit: boolean;
  canApprove: boolean;
  userId: string;
}) {
  const query = useApi<{ rows: Term[] }>(["mt", "terms"], "/api/v1/mt/terms"),
    cmd = useCommand();
  const [conditions, setConditions] = useState<Condition[]>([
    {
      kind: "price",
      productCode: options.products[0]?.code ?? "",
      uom: options.products[0]?.uom ?? "PC",
      amountCentavos: "",
      rateBps: "",
    },
  ]);
  const [scopeKind, setScopeKind] = useState("branch");
  const [downloadError, setDownloadError] = useState("");
  const scopes = [
    ...new Map(
      options.bindings.map((b) => {
        const key =
          scopeKind === "account"
            ? b.account_key
            : scopeKind === "banner"
              ? b.banner_key
              : b.branch_key;
        return [key, { key, name: scopeKind === "branch" ? b.label : key }];
      }),
    ).values(),
  ];
  return (
    <div className="grid gap-5">
      <Notice>Sample terms · Approval required</Notice>
      {cmd.error ? <Notice>{cmd.error}</Notice> : null}
      {downloadError ? <Notice>{downloadError}</Notice> : null}
      {query.error ? <Notice>{query.error.userMessage}</Notice> : null}
      {canEdit ? (
        <details className={panel}>
          <summary className="cursor-pointer font-semibold">
            Propose account terms
          </summary>
          <div className="mt-4">
            <Form
              onSubmit={async (f) => {
                const source = f.get("contract");
                if (source instanceof File && source.size > 450000) return;
                await cmd.run("/api/v1/mt/terms/save", {
                  attachment:
                    source instanceof File && source.size
                      ? await filePayload(source)
                      : undefined,
                  name: text(f, "name"),
                  scopeKind,
                  scopeKey: text(f, "scope"),
                  effectiveFrom: iso(f, "from"),
                  effectiveTo: text(f, "to") ? iso(f, "to") : null,
                  conditions: conditions.map((l) => ({
                    kind: l.kind,
                    ...(l.kind === "price"
                      ? { productCode: l.productCode, uom: l.uom }
                      : {}),
                    ...(l.amountCentavos !== ""
                      ? { amountCentavos: Number(l.amountCentavos) }
                      : l.rateBps !== ""
                        ? { rateBps: Number(l.rateBps) }
                        : {}),
                  })),
                });
              }}
            >
              <div className="grid gap-3 md:grid-cols-3">
                <Field label="Terms name">
                  <input
                    name="name"
                    className={inputClass}
                    required
                    placeholder="Sample 2027 supply agreement"
                  />
                </Field>
                <Field label="Account level">
                  <select
                    className={inputClass}
                    value={scopeKind}
                    onChange={(e) => setScopeKind(e.target.value)}
                  >
                    <option value="account">Chain</option>
                    <option value="banner">Banner</option>
                    <option value="branch">Branch</option>
                  </select>
                </Field>
                <Field label="Applies to">
                  <select className={inputClass} name="scope" required>
                    {scopes.map((s) => (
                      <option key={s.key} value={s.key}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Effective from · Manila">
                  <input
                    type="date"
                    name="from"
                    className={inputClass}
                    required
                  />
                </Field>
                <Field label="Effective until · optional">
                  <input type="date" name="to" className={inputClass} />
                </Field>
                <Field label="Contract source document · optional, up to 450 KB">
                  <input
                    type="file"
                    name="contract"
                    className={inputClass}
                    onChange={(e) =>
                      e.currentTarget.setCustomValidity(
                        (e.currentTarget.files?.[0]?.size ?? 0) > 450000
                          ? "Choose a document under 450 KB"
                          : "",
                      )
                    }
                  />
                </Field>
              </div>
              {conditions.map((l, i) => (
                <div
                  key={i}
                  className="grid items-end gap-3 rounded-lg border border-border p-3 sm:grid-cols-2 lg:grid-cols-5"
                >
                  <Field label={`Condition ${i + 1}`}>
                    <select
                      className={inputClass}
                      value={l.kind}
                      onChange={(e) =>
                        setConditions(
                          conditions.map((x, n) =>
                            n === i
                              ? { ...x, kind: e.target.value, rateBps: "" }
                              : x,
                          ),
                        )
                      }
                    >
                      {[
                        "price",
                        "listing_fee",
                        "rebate",
                        "logistics_allowance",
                      ].map((k) => (
                        <option key={k} value={k}>
                          {label(k)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {l.kind === "price" ? (
                    <>
                      <Field label="Product">
                        <select
                          className={inputClass}
                          value={l.productCode}
                          onChange={(e) =>
                            setConditions(
                              conditions.map((x, n) =>
                                n === i
                                  ? {
                                      ...x,
                                      productCode: e.target.value,
                                      uom:
                                        options.products.find(
                                          (p) => p.code === e.target.value,
                                        )?.uom ?? "PC",
                                    }
                                  : x,
                              ),
                            )
                          }
                        >
                          {options.products.map((p) => (
                            <option key={p.code} value={p.code}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="Selling unit">
                        <input
                          className={inputClass}
                          value={l.uom}
                          onChange={(e) =>
                            setConditions(
                              conditions.map((x, n) =>
                                n === i ? { ...x, uom: e.target.value } : x,
                              ),
                            )
                          }
                        />
                      </Field>
                    </>
                  ) : null}
                  <Field label="Amount · whole centavos">
                    <input
                      className={inputClass}
                      type="number"
                      min="0"
                      step="1"
                      value={l.amountCentavos}
                      onChange={(e) =>
                        setConditions(
                          conditions.map((x, n) =>
                            n === i
                              ? {
                                  ...x,
                                  amountCentavos: e.target.value,
                                  rateBps: "",
                                }
                              : x,
                          ),
                        )
                      }
                    />
                  </Field>
                  {l.kind !== "price" ? (
                    <Field label="Or rate · basis points (100 = 1%)">
                      <input
                        className={inputClass}
                        type="number"
                        min="0"
                        max="10000"
                        step="1"
                        value={l.rateBps}
                        onChange={(e) =>
                          setConditions(
                            conditions.map((x, n) =>
                              n === i
                                ? {
                                    ...x,
                                    rateBps: e.target.value,
                                    amountCentavos: "",
                                  }
                                : x,
                            ),
                          )
                        }
                      />
                    </Field>
                  ) : null}
                  <button
                    type="button"
                    className={action}
                    onClick={() =>
                      setConditions(conditions.filter((_, n) => n !== i))
                    }
                  >
                    Remove
                  </button>
                </div>
              ))}
              <div className="flex gap-2">
                <button
                  className={action}
                  type="button"
                  onClick={() =>
                    setConditions([
                      ...conditions,
                      {
                        kind: "rebate",
                        productCode: "",
                        uom: "PC",
                        amountCentavos: "",
                        rateBps: "",
                      },
                    ])
                  }
                >
                  Add condition
                </button>
                <button
                  className={action}
                  disabled={cmd.pending || !conditions.length}
                >
                  Save
                </button>
              </div>
            </Form>
          </div>
        </details>
      ) : null}
      <RecordTable<Term>
        id="trade-terms"
        noun={{ one: "agreement", many: "agreements" }}
        rows={query.error ? null : (query.data?.rows ?? null)}
        rowKey={(r) => r.id}
        error={query.error?.userMessage}
        onRetry={() => void query.refetch()}
        load={async (signal) =>
          (await apiFetch<{ rows: Term[] }>("/api/v1/mt/terms", { signal }))
            .rows
        }
        columns={[
          { ...fact<Term>("name", "Name", (r) => r.name), primary: true },
          fact("scope", "Account", (r) => r.scopeLabel),
          fact("level", "Level", (r) => label(r.scope_kind)),
          fact("status", "Status", (r) => label(r.status)),
          fact(
            "from",
            "Start date",
            (r) => dateText(r.effective_from),
            (r) => r.effective_from,
          ),
          fact(
            "to",
            "End date",
            (r) => (r.effective_to ? dateText(r.effective_to) : "No end date"),
            (r) => r.effective_to,
          ),
          fact(
            "items",
            "Conditions",
            (r) => String(r.conditions.length),
            (r) => r.conditions.length,
          ),
          fact("next", "Next step", (r) =>
            r.status === "submitted"
              ? "Review approval"
              : r.status === "draft"
                ? "Submit for approval"
                : "Review terms",
          ),
        ]}
        filters={[
          { key: "status", label: "Status", value: (r) => label(r.status) },
          { key: "scope", label: "Account", value: (r) => r.scopeLabel },
          ...dateFilters<Term>((r) => r.effective_from),
        ]}
        actions={(r, open) =>
          canEdit || canApprove ? (
            <button type="button" className={action} onClick={open}>
              Review
            </button>
          ) : null
        }
        detail={(t) => (
          <article className={panel} key={t.id}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold">{t.name}</h2>
                {t.attachment ? (
                  <button
                    type="button"
                    className="my-2 text-sm underline underline-offset-4"
                    onClick={() => {
                      setDownloadError("");
                      void downloadDocument(
                        "/api/v1/mt/terms/document",
                        t.id,
                      ).catch((error: unknown) =>
                        setDownloadError(
                          actionErrorMessage(
                            error,
                            "Could not download the source. Try again.",
                          ),
                        ),
                      );
                    }}
                  >
                    Download source · {t.attachment.filename}
                  </button>
                ) : null}
                <p className="text-sm text-muted">
                  {t.scopeLabel} · {label(t.scope_kind)} · {label(t.status)} ·{" "}
                  {label(t.source)} data
                </p>
                <p className="text-sm text-muted">
                  {dateText(t.effective_from)} →{" "}
                  {t.effective_to ? dateText(t.effective_to) : "Open ended"}
                </p>
              </div>
              {canApprove &&
              t.status === "submitted" &&
              t.requested_by !== userId ? (
                <div className="flex gap-2">
                  <button
                    className={action}
                    disabled={cmd.pending}
                    onClick={() =>
                      void cmd.run("/api/v1/mt/terms/approve", {
                        id: t.id,
                        note: "Reviewed account conditions",
                      })
                    }
                  >
                    Approve
                  </button>
                  <button
                    className={action}
                    disabled={cmd.pending}
                    onClick={() =>
                      void cmd.run("/api/v1/mt/terms/reject", {
                        id: t.id,
                        note: "Account conditions need revision",
                      })
                    }
                  >
                    Reject
                  </button>
                </div>
              ) : null}
              {canEdit && t.status === "draft" ? (
                <button
                  className={action}
                  disabled={cmd.pending}
                  onClick={() =>
                    void cmd.run("/api/v1/mt/terms/submit", { id: t.id })
                  }
                >
                  Submit for approval
                </button>
              ) : null}
            </div>
            {canApprove &&
            t.status === "approved" &&
            t.source === "sample" &&
            t.requested_by !== userId ? (
              <details className="mt-3">
                <summary className="cursor-pointer text-sm underline">
                  Schedule an end or replacement
                </summary>
                <div className="mt-3">
                  <Form
                    onSubmit={async (f) => {
                      await cmd.run("/api/v1/mt/terms/end", {
                        id: t.id,
                        effectiveTo: iso(f, "end"),
                        note: text(f, "reason"),
                      });
                    }}
                  >
                    <Field label="Effective until · future Manila date">
                      <input
                        name="end"
                        type="date"
                        required
                        className={inputClass}
                      />
                    </Field>
                    <Field label="Reason">
                      <input name="reason" required className={inputClass} />
                    </Field>
                    <button className={action} disabled={cmd.pending}>
                      Approve end of terms
                    </button>
                  </Form>
                </div>
              </details>
            ) : null}
            <ConditionRows
              conditions={t.conditions.filter((l) => l.kind !== "price")}
            />
            <details className="mb-4 text-sm">
              <summary className="cursor-pointer">
                Account price list ·{" "}
                {t.conditions.filter((l) => l.kind === "price").length} selling{" "}
                {t.conditions.filter((l) => l.kind === "price").length === 1
                  ? "unit"
                  : "units"}
              </summary>
              <ConditionRows
                conditions={t.conditions.filter((l) => l.kind === "price")}
              />
            </details>
            <details className="text-sm">
              <summary className="cursor-pointer">Approval history</summary>
              {t.events.map((e, i) => (
                <p key={i} className="mt-2">
                  {dateText(e.created_at)} · {e.actor_name ?? "Account team"} ·{" "}
                  {label(e.action)} · {e.note}
                </p>
              ))}
            </details>
          </article>
        )}
      />
    </div>
  );
}
