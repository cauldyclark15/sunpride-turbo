"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Card, FormField, Notice, Pager } from "@sunpride/ui";
import { Drawer } from "../cockpit/kit/drawer";
import { collectTablePages } from "../list-page/table-model";
import { apiFetch, mutate, useApi, useLive } from "../../lib/api";
import { SetupTable, setupColumn } from "../list-page/setup-table";
import { readOffsetRows } from "../list-page/setup-reader";
import { setTableLocation } from "../list-page/table-location";
import { useSetupParam } from "../master-data/location";
import { formatDateTime } from "../../lib/format";
import { useQuery } from "../master-data/api";
import { CustomerGroupsAdmin } from "../customer-groups-admin";

type PlaceKind = "region" | "province" | "municipality" | "barangay";
type ReferenceRow = {
  id?: string;
  code: string;
  name: string;
  updatedAt: string;
  salesOrgCode?: string;
  parentCode?: string;
  parentName?: string;
};
type ChannelSetup = {
  rows: ReferenceRow[];
  salesOrgs: { code: string; name: string }[];
};
type PlacePage = { rows: ReferenceRow[]; hasMore: boolean };
const kinds: [PlaceKind, string][] = [
  ["region", "Region"],
  ["province", "Province"],
  ["municipality", "City / Municipality"],
  ["barangay", "Barangay"],
];
const parentKind: Record<PlaceKind, PlaceKind | null> = {
  region: null,
  province: "region",
  municipality: "province",
  barangay: "municipality",
};
const button =
  "rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50";
const control =
  "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm";

export function ReferenceMasters({ other }: { other: React.ReactNode }) {
  const requested = useSetupParam("reference");
  const section = [
    "channels",
    "places",
    "stock-reasons",
    "log",
    "other",
  ].includes(requested)
    ? requested
    : "customer-groups";
  const permissions = useQuery("org/permissions", {});
  const national =
    !!permissions?.national &&
    permissions.capabilities.includes("territory.manage");
  useLive(["masters", "org"], [["masters"], ["setup"]]);
  return (
    <div className="grid gap-4">
      <nav className="flex flex-wrap gap-2" aria-label="Field master sections">
        {[
          ["customer-groups", "Customer groups"],
          ["channels", "Channels"],
          ["places", "Places"],
          ["stock-reasons", "Stock reasons"],
          ["log", "Change log"],
          ["other", "Other field masters"],
        ].map(([key, label]) => (
          <button
            key={key}
            className={button}
            aria-pressed={section === key}
            onClick={() => setTableLocation({ reference: key! })}
          >
            {label}
          </button>
        ))}
      </nav>
      {section === "other" ? (
        other
      ) : section === "customer-groups" ? (
        <CustomerGroupsAdmin />
      ) : !permissions ? (
        <p>Loading access…</p>
      ) : !national ? (
        <Notice
          title="A national administrator maintains these shared lists and their change log."
          tone="warning"
        />
      ) : section === "channels" ? (
        <Channels />
      ) : section === "places" ? (
        <Places />
      ) : section === "stock-reasons" ? (
        <StockReasons />
      ) : (
        <ReferenceChangeLog />
      )}
    </div>
  );
}

/** Shared, explicit form-to-command boundary, also exercised without a browser. */
export function referenceSaveBody(
  mode: "channel" | PlaceKind,
  form: Pick<FormData, "get">,
  current?: ReferenceRow,
) {
  const text = (key: string) => String(form.get(key) ?? "").trim();
  return {
    name: text("name"),
    reason: text("reason"),
    ...(current ? { baseUpdatedAt: current.updatedAt } : {}),
    ...(mode === "channel"
      ? current
        ? { id: current.id }
        : { code: text("code"), salesOrgCode: text("salesOrgCode") }
      : {
          kind: mode,
          code: current?.code ?? text("code"),
          create: !current,
          ...(parentKind[mode] ? { parentCode: text("parentCode") } : {}),
        }),
  };
}
function Channels() {
  const setup = useApi<ChannelSetup>(
    ["masters", "channels"],
    "/api/v1/masters/channels",
  );
  const [current, setCurrent] = useState<ReferenceRow>();
  const [message, setMessage] = useState("");
  return (
    <Card label="Distribution channels">
      <div className="grid gap-4">
        <p>
          Maintain the distribution channels used on the customer form. Codes
          stay unchanged; this does not change selling prices.
        </p>
        {setup.error ? (
          <Notice title={setup.error.userMessage} tone="danger" />
        ) : !setup.data ? (
          <p>Loading channels…</p>
        ) : (
          <>
            <SetupTable<ReferenceRow>
              id="channels"
              noun={{ one: "channel", many: "channels" }}
              rows={setup.data.rows}
              rowKey={(r) => r.id ?? r.code}
              load={async (signal) =>
                (
                  await apiFetch<ChannelSetup>("/api/v1/masters/channels", {
                    signal,
                  })
                ).rows
              }
              columns={[
                setupColumn("name", "Channel", (r) => r.name, {
                  primary: true,
                }),
                setupColumn("code", "Code", (r) => r.code),
                setupColumn(
                  "sales",
                  "Sales organization",
                  (r) => r.salesOrgCode,
                  { filter: true },
                ),
                setupColumn("updated", "Updated", (r) => r.updatedAt, {
                  filter: "date",
                }),
                setupColumn("next", "Next step", () => "Use on customer forms"),
              ]}
              onAdd={() => setCurrent(undefined)}
              rowEnd={(r) => (
                <button className={button} onClick={() => setCurrent(r)}>
                  Edit
                </button>
              )}
            />
            <ReferenceForm
              key={`${current?.id ?? "new"}:${current?.updatedAt ?? ""}`}
              mode="channel"
              current={current}
              salesOrgs={setup.data.salesOrgs}
              onSaved={() => {
                setCurrent(undefined);
                setMessage(
                  "Channel saved. Open Change log to see what changed, the reason, who and when.",
                );
              }}
            />
          </>
        )}
        {message && <p role="status">{message}</p>}
      </div>
    </Card>
  );
}
type StockReason = {
  id: string;
  code: string;
  name: string;
  active: boolean;
  updatedAt: string;
};
/** SP-0227 truck stock reasons used in the Saturday count. Never deleted; retire instead. */
export function stockReasonSaveBody(
  form: Pick<FormData, "get">,
  current?: StockReason,
) {
  const text = (key: string) => String(form.get(key) ?? "").trim();
  return {
    name: text("name"),
    reason: text("reason"),
    active: current ? form.get("active") === "on" : true,
    ...(current ? { id: current.id, baseUpdatedAt: current.updatedAt } : {}),
  };
}
function StockReasons() {
  const setup = useApi<{ rows: StockReason[] }>(
    ["masters", "stock-reasons"],
    "/api/v1/masters/stock-reasons",
  );
  const [current, setCurrent] = useState<StockReason>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestKey, setRequestKey] = useState<string>();
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const body = stockReasonSaveBody(new FormData(e.currentTarget), current);
    const key = requestKey ?? crypto.randomUUID();
    setRequestKey(key);
    setBusy(true);
    setError("");
    try {
      await mutate("/api/v1/masters/reference/stock-reason-save", body, {
        idempotencyKey: key,
        invalidate: [["masters"]],
      });
      setRequestKey(undefined);
      setCurrent(undefined);
      setMessage("Reason saved. Phones receive it when connected.");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? "userMessage" in cause
            ? String(cause.userMessage)
            : cause.message
          : "Could not save. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card label="Stock reasons">
      <div className="grid gap-4">
        <p>
          Reasons the salesman picks in his Saturday truck stock count. A reason
          that was used is never deleted; turn it off instead and old counts
          keep their reason.
        </p>
        {setup.error ? (
          <Notice title={setup.error.userMessage} tone="danger" />
        ) : !setup.data ? (
          <p>Loading stock reasons…</p>
        ) : (
          <>
            <SetupTable<StockReason>
              id="stock-reasons"
              noun={{ one: "reason", many: "reasons" }}
              rows={setup.data.rows}
              rowKey={(r) => r.id}
              load={async (signal) =>
                (
                  await apiFetch<{ rows: StockReason[] }>(
                    "/api/v1/masters/stock-reasons",
                    { signal },
                  )
                ).rows
              }
              columns={[
                setupColumn("name", "Reason", (r) => r.name, { primary: true }),
                setupColumn("code", "Code", (r) => r.code),
                setupColumn(
                  "status",
                  "Status",
                  (r) => (r.active ? "Active" : "Inactive"),
                  { filter: true },
                ),
                setupColumn("updated", "Updated", (r) => r.updatedAt, {
                  filter: "date",
                }),
                setupColumn("next", "Next step", (r) =>
                  r.active ? "Use for stock counts" : "Edit to use again",
                ),
              ]}
              onAdd={() => setCurrent(undefined)}
              rowEnd={(r) => (
                <button className={button} onClick={() => setCurrent(r)}>
                  Edit
                </button>
              )}
            />
            <form
              data-telemetry-id="spec_masters_reference_masters_1"
              key={`${current?.id ?? "new"}:${current?.updatedAt ?? ""}`}
              className="grid gap-3 border-t border-border pt-4"
              onSubmit={save}
              onChange={() => setRequestKey(undefined)}
            >
              <h3>{current ? `Edit ${current.name}` : "New stock reason"}</h3>
              <FormField label="Name">
                <input
                  name="name"
                  className={control}
                  defaultValue={current?.name}
                  maxLength={120}
                  required
                />
              </FormField>
              {current && (
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    name="active"
                    defaultChecked={current.active}
                  />
                  In use (salesmen can choose it)
                </label>
              )}
              <FormField label="Reason for this change">
                <input
                  name="reason"
                  className={control}
                  maxLength={500}
                  required
                />
              </FormField>
              <button className={button} disabled={busy}>
                Save stock reason
              </button>
              {error && <p role="alert">{error}</p>}
            </form>
          </>
        )}
        {message && <p role="status">{message}</p>}
      </div>
    </Card>
  );
}
function Places() {
  const requested = useSetupParam("placeKind");
  const kind: PlaceKind = kinds.some(([id]) => id === requested)
    ? (requested as PlaceKind)
    : "municipality";
  const [current, setCurrent] = useState<ReferenceRow>();
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState("");
  const load = (signal?: AbortSignal) =>
    readOffsetRows<ReferenceRow>(
      "/api/v1/masters/places",
      { kind },
      25,
      (r) => r.code,
      signal,
    );
  const page = useApi<PlacePage>(
    ["masters", "places", kind, "all"],
    async ({ signal }) => ({ rows: await load(signal), hasMore: false }),
  );
  return (
    <Card label="Places">
      <div className="grid gap-4">
        <p>
          Rename a place or move it under its new parent after a realignment.
          Its PSGC code stays the same. Current customer addresses and automatic
          territory coverage are updated together; approved coverage plans are
          protected.
        </p>
        <p>
          <Link href="/admin?section=territories" className="underline">
            Re-map the places or customer groups covered by a territory in Setup
            &gt; Territories.
          </Link>{" "}
          Those coverage changes also appear in Change log.
        </p>
        <FormField label="Place type">
          <select
            className={control}
            value={kind}
            onChange={(e) => {
              setTableLocation({ placeKind: e.target.value });
              setCurrent(undefined);
              setAdding(false);
            }}
          >
            {kinds.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </FormField>
        {page.error ? (
          <Notice title={page.error.userMessage} tone="danger" />
        ) : !page.data ? (
          <p>Loading places…</p>
        ) : (
          <>
            <SetupTable<ReferenceRow>
              id={`places-${kind}`}
              noun={{ one: "place", many: "places" }}
              rows={page.data.rows}
              rowKey={(r) => r.code}
              load={load}
              columns={[
                setupColumn("name", "Place", (r) => r.name, { primary: true }),
                setupColumn("code", "PSGC code", (r) => r.code),
                setupColumn("parent", "Parent", (r) => r.parentName, {
                  filter: true,
                }),
                setupColumn("updated", "Updated", (r) => r.updatedAt, {
                  filter: "date",
                }),
                setupColumn(
                  "next",
                  "Next step",
                  () => "Review place or parent",
                ),
              ]}
              onAdd={() => {
                setCurrent(undefined);
                setAdding(true);
              }}
              rowEnd={(r) => (
                <button
                  className={button}
                  onClick={() => {
                    setCurrent(r);
                    setAdding(false);
                  }}
                >
                  Edit
                </button>
              )}
            />
          </>
        )}
        {(current || adding) && (
          <ReferenceForm
            key={`${kind}:${current?.code ?? "new"}:${current?.updatedAt ?? ""}`}
            mode={kind}
            current={current}
            onSaved={() => {
              setCurrent(undefined);
              setAdding(false);
              setMessage(
                "Place saved. Current customer details were updated. Open Change log to review the change.",
              );
            }}
          />
        )}
        {message && <p role="status">{message}</p>}
      </div>
    </Card>
  );
}
export function ReferenceForm({
  mode,
  current,
  salesOrgs = [],
  onSaved,
}: {
  mode: "channel" | PlaceKind;
  current?: ReferenceRow;
  salesOrgs?: { code: string; name: string }[];
  onSaved: () => void;
}) {
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [parent, setParent] = useState(current?.parentCode ?? "");
  const [parentLabel, setParentLabel] = useState(current?.parentName ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [requestKey, setRequestKey] = useState<string>();
  const parentType = mode === "channel" ? null : parentKind[mode];
  const choices = useApi<PlacePage>(
    parentType
      ? ["masters", "parent-places", parentType, search, offset]
      : null,
    `/api/v1/masters/places?kind=${parentType}&q=${encodeURIComponent(search)}&offset=${offset}`,
  );
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const body = referenceSaveBody(
      mode,
      new FormData(e.currentTarget),
      current,
    );
    const key = requestKey ?? crypto.randomUUID();
    setRequestKey(key);
    setBusy(true);
    setError("");
    try {
      await mutate(
        `/api/v1/masters/reference/${mode === "channel" ? "channel" : "place"}-save`,
        body,
        {
          idempotencyKey: key,
          invalidate: [["masters"], ["setup"], ["customers"]],
        },
      );
      setRequestKey(undefined);
      onSaved();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? "userMessage" in cause
            ? String(cause.userMessage)
            : cause.message
          : "Could not save. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      data-telemetry-id="spec_masters_reference_masters_2"
      className="grid gap-3 border-t border-border pt-4"
      onSubmit={save}
      onChange={() => setRequestKey(undefined)}
    >
      <h3>
        {current
          ? `Edit ${current.name}`
          : mode === "channel"
            ? "New distribution channel"
            : "New place"}
      </h3>
      {current ? (
        <p>
          Code: {current.code}
          {current.salesOrgCode
            ? ` · Sales organization: ${current.salesOrgCode}`
            : ""}{" "}
          (unchanged)
        </p>
      ) : (
        <FormField
          label={
            mode === "channel"
              ? "Channel code"
              : "Official PSGC code (10 digits)"
          }
        >
          <input
            name="code"
            required
            maxLength={mode === "channel" ? 40 : 10}
            pattern={mode === "channel" ? undefined : "[0-9]{10}"}
            className={control}
          />
        </FormField>
      )}
      {mode === "channel" && !current && (
        <FormField label="Sales organization">
          <select name="salesOrgCode" required className={control}>
            <option value="">Choose…</option>
            {salesOrgs.map((o) => (
              <option key={o.code} value={o.code}>
                {o.code} · {o.name}
              </option>
            ))}
          </select>
        </FormField>
      )}
      <FormField label="Name">
        <input
          name="name"
          className={control}
          defaultValue={current?.name}
          maxLength={200}
          required
        />
      </FormField>
      {parentType && (
        <fieldset className="grid gap-2">
          <legend>Parent {kinds.find((k) => k[0] === parentType)?.[1]}</legend>
          <p>
            {parent
              ? `Selected: ${parentLabel} · ${parent}`
              : "Choose an existing parent place."}
          </p>
          <input type="hidden" name="parentCode" value={parent} />
          <FormField label="Search parent places">
            <input
              className={control}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setOffset(0);
              }}
            />
          </FormField>
          {choices.error ? (
            <Notice title={choices.error.userMessage} tone="danger" />
          ) : !choices.data ? (
            <p>Loading parent places…</p>
          ) : (
            <>
              {choices.data.rows.map((r) => (
                <label key={r.code} className="flex gap-2">
                  <input
                    type="radio"
                    name="parentChoice"
                    checked={parent === r.code}
                    onChange={() => {
                      setParent(r.code);
                      setParentLabel(r.name);
                    }}
                  />
                  {r.name} · {r.code}
                  {r.parentName ? ` · ${r.parentName}` : ""}
                </label>
              ))}
              {!choices.data.rows.length && <p>No parent places match.</p>}
              <Pager
                label="Parent places pages"
                page={offset / 25 + 1}
                canPrevious={offset > 0}
                canNext={choices.data.hasMore}
                onPrevious={() => setOffset(offset - 25)}
                onNext={() => setOffset(offset + 25)}
              />
            </>
          )}
        </fieldset>
      )}
      <FormField label="Reason for this change">
        <textarea name="reason" className={control} required maxLength={500} />
      </FormField>
      {error && <p role="alert">{error}</p>}
      <button className={button} disabled={busy || (!!parentType && !parent)}>
        {busy ? "Saving…" : "Save change"}
      </button>
    </form>
  );
}

type Change = {
  id: string;
  kind: string;
  label: string;
  reason: string;
  actorName: string;
  createdAt: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
};
const labels: Record<string, string> = {
  customer_group: "Customer groups",
  group_store: "Group stores",
  channel: "Channels",
  place: "Places",
  territory: "Territory coverage",
  stock_reason: "Stock reasons",
  territory_reason: "Territory reasons",
  selection: "Selection lists",
  active: "Shown",
  code: "Code",
  name: "Name",
  salesOrgCode: "Sales organization",
  parentCode: "Parent place",
  type: "Territory type",
  coverage: "Places / Groups",
};
function valueText(value: unknown): string {
  if (value == null) return "Not set";
  if (Array.isArray(value))
    return value.length ? value.map(valueText).join(", ") : "None";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object")
    return "name" in value
      ? String(value.name)
      : Object.values(value).map(valueText).join(" · ");
  return value === "customer_group"
    ? "Customer group"
    : value === "location"
      ? "Location"
      : String(value);
}
export function ReferenceChangeLog() {
  const [selected, setSelected] = useState<Change | null>(null);
  const load = (signal?: AbortSignal) =>
    collectTablePages<Change>(
      async (cursor) => {
        const result = await apiFetch<{ rows: Change[]; next: string | null }>(
          "/api/v1/masters/reference-log",
          { query: cursor ? { cursor } : {}, signal },
        );
        return { rows: result.rows, next: result.next };
      },
      (r) => r.id,
      signal,
    );
  const data = useApi<{ rows: Change[] }>(
    ["masters", "reference-log", "all"],
    async ({ signal }) => ({ rows: await load(signal) }),
  );
  useLive("masters", [["masters", "reference-log"]]);
  const current = data.data?.rows.find((r) => r.id === selected?.id) ?? null;
  return (
    <Card label="Change log">
      <SetupTable<Change>
        id="reference-changes"
        noun={{ one: "change", many: "changes" }}
        rows={data.data?.rows ?? null}
        load={load}
        rowKey={(r) => r.id}
        onRow={setSelected}
        error={data.error?.userMessage}
        onRetry={() => void data.refetch()}
        columns={[
          setupColumn("label", "Record", (r) => r.label, { primary: true }),
          setupColumn("kind", "Changes to", (r) => labels[r.kind] ?? r.kind, {
            filter: true,
          }),
          setupColumn("person", "Changed by", (r) => r.actorName, {
            filter: true,
          }),
          setupColumn("reason", "Reason", (r) => r.reason),
          setupColumn("date", "Changed", (r) => r.createdAt, {
            filter: "date",
          }),
          setupColumn("next", "Next step", () => "Review change"),
        ]}
      />
      <Drawer
        open={current !== null}
        title="Change details"
        onClose={() => setSelected(null)}
      >
        {current && (
          <article className="grid gap-4">
            <h3>
              {labels[current.kind] ?? current.kind} · {current.label}
            </h3>
            <p>
              {current.actorName} · {formatDateTime(current.createdAt)}
            </p>
            <p>Reason: {current.reason}</p>
            <div className="grid gap-3 md:grid-cols-2">
              {(["before", "after"] as const).map((side) => (
                <section key={side}>
                  <h4>{side === "before" ? "Before" : "After"}</h4>
                  {current[side] ? (
                    <dl>
                      {Object.entries(current[side]!).map(([key, value]) => (
                        <div key={key}>
                          <dt className="text-xs text-muted">
                            {labels[key] ?? key}
                          </dt>
                          <dd>{valueText(value)}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p>{side === "before" ? "New record" : "Removed"}</p>
                  )}
                </section>
              ))}
            </div>
          </article>
        )}
      </Drawer>
    </Card>
  );
}
