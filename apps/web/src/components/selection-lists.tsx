"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Card, FormField, Notice } from "@sunpride/ui";
import { mutate, useApi, useLive, apiFetch } from "../lib/api";
import { SetupTable, setupColumn } from "./list-page/setup-table";
import { setTableLocation } from "./list-page/table-location";
import { useSetupParam } from "./master-data/location";

export type SelectionRow = {
  id: string;
  code: string;
  name: string;
  active: boolean;
  updatedAt: string;
  salesOrgCode?: string;
  channelCode?: string;
  group1Code?: string;
  dimension?: string;
  decimalPlaces?: number;
  category?: string;
};
type List = { key: string; name: string; parents?: string[] };
type Parent = {
  list: string;
  code: string;
  name: string;
  salesOrgCode: string;
  channelCode: string;
};
type Setup = { lists: List[]; rows: SelectionRow[]; parents: Parent[] };
const button =
  "min-h-11 rounded-lg border border-border px-4 py-2 text-sm disabled:opacity-50";
const parentNames: Record<string, string> = {
  salesOrgCode: "Sales organization",
  channelCode: "Distribution channel",
  group1Code: "Customer Grp 1",
};
const parentLists: Record<string, string> = {
  salesOrgCode: "sales_organization",
  channelCode: "distribution_channel",
  group1Code: "customer_group_1",
};

/** A saved hidden choice is visible only on its own existing record. */
export function BusinessChoiceSelect({
  name,
  rows,
  value,
  required = false,
}: {
  name: string;
  rows: { code: string; name: string }[] | undefined;
  value?: string;
  required?: boolean;
}) {
  if (!rows) return <p>Loading choices…</p>;
  return (
    <select name={name} defaultValue={value ?? ""} required={required}>
      <option value="">Choose…</option>
      {value && !rows.some((r) => r.code === value) && (
        <option value={value}>{value} (saved choice)</option>
      )}
      {rows.map((r) => (
        <option key={r.code} value={r.code}>
          {r.name}
        </option>
      ))}
    </select>
  );
}

export function SelectionLists() {
  const list = useSetupParam("choices") || "unit";
  const [current, setCurrent] = useState<SelectionRow | null | undefined>();
  const [message, setMessage] = useState("");
  const setup = useApi<Setup>(
    ["masters", "selection-lists", list],
    `/api/v1/masters/selection-lists?list=${list}`,
  );
  useLive(["masters", "org", "catalog"], [["masters"], ["setup"], ["org"]]);
  const spec = setup.data?.lists.find((s) => s.key === list);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function toggle(row: SelectionRow) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await mutate(
        "/api/v1/masters/reference/selection-save",
        {
          list,
          id: row.id,
          name: row.name,
          active: !row.active,
          baseUpdatedAt: row.updatedAt,
        },
        {
          idempotencyKey: crypto.randomUUID(),
          invalidate: [["masters"], ["customers"], ["org"], ["setup"]],
        },
      );
      setCurrent(undefined);
      setMessage(
        row.active
          ? "Choice hidden. Old records keep it."
          : "Choice shown for new entries.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-4">
      <Card label="Selection lists">
        <div className="grid gap-4">
          <p>
            Add and update the choices used on forms. Hide a choice to stop
            offering it for new entries. Old records keep their saved choice.
          </p>
          <FormField label="List">
            <select
              aria-label="List"
              value={list}
              onChange={(e) => {
                setTableLocation({ choices: e.target.value });
                setCurrent(undefined);
                setMessage("");
                setError("");
              }}
            >
              {(
                setup.data?.lists ?? [{ key: "unit", name: "Units of measure" }]
              ).map((s) => (
                <option key={s.key} value={s.key}>
                  {s.name}
                </option>
              ))}
            </select>
          </FormField>
          {setup.error ? (
            <Notice title={setup.error.userMessage} tone="danger" />
          ) : !setup.data ? (
            <p>Loading choices…</p>
          ) : (
            <>
              <SetupTable<SelectionRow>
                id={`choices-${list}`}
                noun={{ one: "choice", many: "choices" }}
                rows={setup.data.rows}
                rowKey={(r) => r.id}
                load={async (signal) =>
                  (
                    await apiFetch<Setup>(
                      `/api/v1/masters/selection-lists?list=${list}`,
                      { signal },
                    )
                  ).rows
                }
                onAdd={() => setCurrent(null)}
                columns={[
                  setupColumn("name", "Name", (r) => r.name, { primary: true }),
                  setupColumn("code", "Code", (r) => r.code),
                  setupColumn(
                    "status",
                    "Status",
                    (r) => (r.active ? "Active" : "Inactive"),
                    { filter: true },
                  ),
                  ...(spec?.parents ?? []).map((field) =>
                    setupColumn<SelectionRow>(
                      field,
                      parentNames[field]!,
                      (r) =>
                        r[
                          field as "salesOrgCode" | "channelCode" | "group1Code"
                        ],
                      { filter: true },
                    ),
                  ),
                  ...(list === "unit"
                    ? [
                        setupColumn<SelectionRow>(
                          "dimension",
                          "Measures",
                          (r) => r.dimension,
                          { filter: true },
                        ),
                        setupColumn<SelectionRow>(
                          "decimals",
                          "Decimal places",
                          (r) => r.decimalPlaces,
                        ),
                      ]
                    : []),
                  setupColumn("updated", "Updated", (r) => r.updatedAt, {
                    filter: "date",
                  }),
                  setupColumn("next", "Next step", (r) =>
                    r.active ? "Use on forms" : "Show to use again",
                  ),
                ]}
                rowEnd={(r) => (
                  <div className="flex flex-wrap gap-2">
                    <button
                      className={button}
                      aria-label={`Edit ${r.name}`}
                      disabled={busy}
                      onClick={() => setCurrent(r)}
                    >
                      Edit
                    </button>
                    <button
                      className={button}
                      aria-label={`${r.active ? "Hide" : "Show"} ${r.name}`}
                      disabled={busy}
                      onClick={() => void toggle(r)}
                    >
                      {r.active ? "Hide" : "Show"}
                    </button>
                  </div>
                )}
              />
              {current !== undefined && spec && (
                <SelectionForm
                  key={`${list}:${current?.id ?? "new"}:${current?.updatedAt ?? ""}`}
                  spec={spec}
                  current={current}
                  parents={setup.data.parents}
                  onCancel={() => setCurrent(undefined)}
                  onSaved={() => {
                    setCurrent(undefined);
                    setMessage("Choice saved.");
                  }}
                />
              )}
            </>
          )}
          {message && <p role="status">{message}</p>}
          {error && <p role="alert">{error}</p>}
        </div>
      </Card>
      <Card label="Other lists you can maintain">
        <ul className="grid gap-3">
          <li>
            <Link href="/admin?section=store-work">
              Activities, routines and non-productive reasons
            </Link>
          </li>
          <li>
            <Link href="/admin?section=non-visit-activities">
              Non-visit activities
            </Link>
          </li>
          <li>
            <Link href="/admin?section=territory-reasons">
              Territory reasons
            </Link>
          </li>
          <li>
            <Link href="/admin?section=field-masters">
              Stock reasons, channels, places and change log
            </Link>
          </li>
          <li>
            <Link href="/admin?section=enrollment-form">
              Additional customer questions and choices
            </Link>
          </li>
        </ul>
        <p className="mt-3 text-sm text-muted">
          Steps, statuses, access roles, tax rules and stock calculations stay
          fixed so the system keeps working.
        </p>
      </Card>
    </div>
  );
}

export function selectionSaveBody(
  list: string,
  form: Pick<FormData, "get">,
  current: SelectionRow | null,
) {
  const text = (key: string) => String(form.get(key) ?? "").trim();
  return {
    list,
    name: text("name"),
    ...(current
      ? {
          id: current.id,
          active: current.active,
          baseUpdatedAt: current.updatedAt,
        }
      : {
          code: text("code"),
          salesOrgCode: text("salesOrgCode"),
          channelCode: text("channelCode"),
          group1Code: text("group1Code"),
          ...(list === "inventory_reason"
            ? { usage: text("usage") || "count_variance" }
            : {}),
          ...(list === "unit"
            ? {
                dimension: text("dimension"),
                decimalPlaces: Number(form.get("decimalPlaces") ?? 0),
              }
            : {}),
        }),
  };
}
export function SelectionForm({
  spec,
  current,
  parents,
  onSaved,
  onCancel,
}: {
  spec: List;
  current: SelectionRow | null;
  parents: Parent[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [key, setKey] = useState<string>();
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const body = selectionSaveBody(
      spec.key,
      new FormData(e.currentTarget),
      current,
    );
    const requestKey = key ?? crypto.randomUUID();
    setKey(requestKey);
    setBusy(true);
    setError("");
    try {
      await mutate("/api/v1/masters/reference/selection-save", body, {
        idempotencyKey: requestKey,
        invalidate: [["masters"], ["customers"], ["org"], ["setup"]],
      });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="grid gap-3 rounded-xl border border-border p-4"
      onSubmit={save}
      onChange={() => setKey(undefined)}
    >
      <h3>{current ? `Edit ${current.name}` : `Add choice · ${spec.name}`}</h3>
      <FormField label="Name">
        <input
          name="name"
          defaultValue={current?.name}
          required
          maxLength={
            spec.key === "unit" || spec.key === "product_category" ? 100 : 200
          }
        />
      </FormField>
      {current ? (
        <p>
          Code: {current.code} · {current.active ? "Shown" : "Hidden"}. Saved
          records keep this code.
        </p>
      ) : (
        <>
          <FormField
            label="Code"
            hint={
              spec.key === "unit" ||
              spec.key === "inventory_reason" ||
              spec.key === "position"
                ? "Optional. A code is assigned if left blank."
                : "Optional. If left blank, the name is used."
            }
          >
            <input
              name="code"
              maxLength={spec.key === "product_category" ? 100 : 40}
            />
          </FormField>
          {(spec.parents ?? []).map((field) => (
            <FormField key={field} label={parentNames[field]!}>
              <select
                name={field}
                value={selected[field] ?? ""}
                onChange={(e) =>
                  setSelected({
                    ...selected,
                    [field]: e.target.value,
                    ...(field === "salesOrgCode"
                      ? { channelCode: "", group1Code: "" }
                      : field === "channelCode"
                        ? { group1Code: "" }
                        : {}),
                  })
                }
              >
                <option value="">Choose…</option>
                {parents
                  .filter(
                    (p) =>
                      p.list === parentLists[field] &&
                      (field === "salesOrgCode" ||
                        p.salesOrgCode === selected.salesOrgCode) &&
                      (field !== "group1Code" ||
                        p.channelCode === selected.channelCode),
                  )
                  .map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name} · {p.code}
                    </option>
                  ))}
              </select>
            </FormField>
          ))}
          {spec.key === "inventory_reason" && (
            <FormField label="Used for">
              <select name="usage" defaultValue="count_variance">
                <option value="count_variance">Stock count difference</option>
                <option value="damage">Damaged stock</option>
                <option value="shrink">Missing stock</option>
                <option value="expiry">Expired stock</option>
                <option value="found">Found stock</option>
                <option value="recall">Recalled stock</option>
                <option value="transit_short">Missing in transit</option>
                <option value="customer_return">Customer return</option>
                <option value="float">Add change to drawer</option>
                <option value="drop">Move drawer cash to safe</option>
                <option value="pickup">Cash pickup</option>
                <option value="paid_out">Cash paid out</option>
                <option value="paid_in">Cash paid in</option>
                <option value="no_sale">Open drawer without a sale</option>
              </select>
            </FormField>
          )}
          {spec.key === "unit" && (
            <>
              <FormField label="Measures">
                <select name="dimension" defaultValue="count">
                  <option value="count">Pieces / packs</option>
                  <option value="mass">Weight</option>
                  <option value="volume">Volume</option>
                  <option value="length">Length</option>
                  <option value="area">Area</option>
                </select>
              </FormField>
              <FormField label="Decimal places">
                <input
                  name="decimalPlaces"
                  type="number"
                  min="0"
                  max="6"
                  defaultValue="0"
                />
              </FormField>
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="flex gap-2">
        <button className={button} disabled={busy}>
          {busy ? "Saving…" : "Save choice"}
        </button>
        <button
          type="button"
          className={button}
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
