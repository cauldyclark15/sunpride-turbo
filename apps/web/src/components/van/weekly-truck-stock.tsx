"use client";

import { StockLoading } from "./stock-loading";
import { useSetupParam } from "../master-data/location";
import { WeeklyAudit } from "./weekly-audit";
import { useState } from "react";
import { Card, FormField, Notice } from "@sunpride/ui";
import { mutate, useApi, useLive } from "../../lib/api";
import { formatDateTime, formatPeriod, manilaDay } from "../../lib/format";
import { LeftoverTable } from "./stock-requests";
import {
  STATUS_LABELS,
  addDays,
  expectedLeftText,
  tripLabel,
  mondayOf,
  shiftWeek,
  stockMoney,
  varianceText,
  reasonText,
  weekFlags,
  weekSaveBody,
  type DraftLine,
  type TruckWeek,
  type TruckWeekList,
} from "./weekly-truck-stock-model";

const button =
  "rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50";
const control =
  "w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm";

/** SP-0227 office screen: request vs served per salesman-week, then the Saturday reconciliation. */
export function WeeklyTruckStock() {
  const [week, setWeek] = useState(() =>
    mondayOf(manilaDay(Date.now()) ?? "2026-01-05"),
  );
  const selectedWeek = useSetupParam("weekId");
  const [open, setOpen] = useState<string | null>(null);
  const openId = open || selectedWeek;
  const [editing, setEditing] = useState<TruckWeek | "new" | null>(null);
  const list = useApi<TruckWeekList>(
    ["truck-weeks", week],
    `/api/v1/truck-weeks?weekStart=${week}`,
  );
  useLive(["van"], [["truck-weeks"]]);
  return (
    <div id="load-stock" className="grid gap-4">
      {list.data && <StockLoading list={list.data} />}
      <Card label="Weekly truck stock">
        <div
          className="grid min-w-0 grid-cols-1 gap-4"
          aria-label="Weekly truck stock"
        >
          <p className="text-sm text-muted">
            Requested · loaded · sold · counted
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              className={button}
              onClick={() => setWeek(shiftWeek(week, -1))}
            >
              Previous week
            </button>
            <strong>{formatPeriod(week, addDays(week, 5))}</strong>
            <button
              className={button}
              onClick={() => setWeek(shiftWeek(week, 1))}
            >
              Next week
            </button>
            <a
              className={button}
              href={`/api/v1/truck-weeks?weekStart=${week}&format=csv`}
            >
              Download CSV
            </a>
            {list.data?.canManage && (
              <button
                className={button}
                onClick={() => {
                  setEditing("new");
                  setOpen(null);
                }}
              >
                Add salesman stock
              </button>
            )}
          </div>
          {list.error ? (
            <Notice title={list.error.userMessage} tone="danger" />
          ) : !list.data ? (
            <p>Loading truck stock…</p>
          ) : (
            <>
              {!list.data.rows.length && (
                <p>No truck stock recorded for this week yet.</p>
              )}
              <div className="min-w-0 overflow-x-auto">
                <table className="w-full text-sm [&_td]:px-2 [&_td]:py-1 [&_th]:px-2 [&_th]:py-1">
                  <thead>
                    <tr className="text-left text-muted">
                      <th>Salesman</th>
                      <th>Status</th>
                      <th className="text-right">Requested</th>
                      <th className="text-right">Loaded</th>
                      <th className="text-right">Load shortfall</th>
                      <th className="text-right">Sold</th>
                      <th className="text-right">Counted</th>
                      <th className="text-right">Difference</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.rows.map((r) => (
                      <tr key={r.id} className="border-t border-border">
                        <td>{r.seller}</td>
                        <td>
                          {STATUS_LABELS[r.status]}
                          {weekFlags(r.totals)}
                        </td>
                        <td className="text-right">{r.totals.requestedBase}</td>
                        <td className="text-right">{r.totals.servedBase}</td>
                        <td className="text-right">{r.totals.shortfallBase}</td>
                        <td className="text-right">{r.totals.soldBase}</td>
                        <td className="text-right">
                          {r.totals.countedBase ?? "—"}
                        </td>
                        <td className="text-right">
                          {varianceText(r.totals.varianceBase)}
                        </td>
                        <td>
                          <button
                            className={button}
                            onClick={() => {
                              setOpen(r.id);
                              setEditing(null);
                            }}
                          >
                            Open {r.seller}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {editing && (
                <WeekForm
                  key={editing === "new" ? "new" : editing.updatedAt}
                  week={week}
                  list={list.data}
                  current={editing === "new" ? undefined : editing}
                  onDone={(id) => {
                    setEditing(null);
                    if (id) setOpen(id);
                  }}
                />
              )}
              {openId && !editing && (
                <WeekDetail
                  id={openId}
                  canManage={list.data.canManage}
                  onEdit={(w) => setEditing(w)}
                />
              )}
            </>
          )}
        </div>
      </Card>
    </div>
  );
}

export function WeekDetail({
  id,
  canManage,
  onEdit,
}: {
  id: string;
  canManage: boolean;
  onEdit: (w: TruckWeek) => void;
}) {
  const detail = useApi<TruckWeek>(
    ["truck-weeks", "detail", id],
    `/api/v1/truck-weeks?id=${id}`,
  );
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  if (detail.error)
    return <Notice title={detail.error.userMessage} tone="danger" />;
  if (!detail.data) return <p>Loading salesman stock…</p>;
  const w = detail.data;
  async function review() {
    setBusy(true);
    setMessage("");
    try {
      const result = (await mutate(
        "/api/v1/truck-weeks/review",
        { id: w.id, baseUpdatedAt: w.updatedAt, note },
        { idempotencyKey: key, invalidate: [["truck-weeks"]] },
      )) as { warning?: string | null } | undefined;
      setMessage(
        result?.warning
          ? `Week checked and closed. ${result.warning}`
          : "Week checked and closed.",
      );
    } catch (cause) {
      setMessage(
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
    <section className="grid gap-3 border-t border-border pt-4">
      <h3 className="font-semibold">
        {w.seller} · {STATUS_LABELS[w.status]}
      </h3>
      {w.countedAt !== null && <p>Counted {formatDateTime(w.countedAt)}</p>}
      {w.reviewedAt !== null && (
        <p>
          Checked {formatDateTime(w.reviewedAt)}
          {w.reviewNote ? ` · ${w.reviewNote}` : ""}
        </p>
      )}
      <div className="min-w-0 overflow-x-auto">
        <table className="w-full text-sm [&_td]:px-2 [&_td]:py-1 [&_th]:px-2 [&_th]:py-1">
          <thead>
            <tr className="text-left text-muted">
              <th>Product</th>
              <th className="text-right">Requested</th>
              <th className="text-right">Loaded</th>
              <th className="text-right">Load shortfall</th>
              <th className="text-right">Sold</th>
              <th className="text-right">Should be left</th>
              <th className="text-right">Counted</th>
              <th className="text-right">Difference</th>
              <th>Reason</th>
            </tr>
          </thead>
          <tbody>
            {w.lines.map((l) => (
              <tr key={l.productId} className="border-t border-border">
                <td>
                  {l.name}
                  <span className="block text-xs text-muted">
                    {l.code} · {l.uom}
                  </span>
                </td>
                <td className="text-right">{l.requestedBase}</td>
                <td className="text-right">{l.servedBase}</td>
                <td className="text-right">{l.shortfallBase}</td>
                <td className="text-right">{l.soldBase}</td>
                <td
                  className={
                    l.expectedLeftBase < 0
                      ? "text-right text-danger"
                      : "text-right"
                  }
                >
                  {expectedLeftText(l.expectedLeftBase)}
                </td>
                <td className="text-right">{l.countedBase ?? "—"}</td>
                <td className="text-right">{varianceText(l.varianceBase)}</td>
                <td>
                  <span
                    className={
                      l.notLoaded && !l.reasonName ? "text-danger" : undefined
                    }
                  >
                    {reasonText(l)}
                  </span>
                  {l.note && (
                    <span className="block text-xs text-muted">{l.note}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        Total difference: {varianceText(w.totals.varianceBase)}.
        &ldquo;Missing&rdquo; means less was counted than should be left;
        &ldquo;extra&rdquo; means more was counted. The CSV uses the same words.
      </p>
      {w.lines.some((l) => l.expectedLeftBase < 0) && (
        <Notice
          tone="warning"
          title="Some products were sold more than was loaded. Check that the loaded quantities are right."
        />
      )}
      <p>
        Stock accountability value: {stockMoney(w.cashier?.amountMinor)}. This
        is not cash due.
      </p>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["request", "Print stock request"],
            ["loading", "Print actual service"],
            ["count", "Print Saturday count"],
            ["cashier", "Print cashier report"],
          ] as const
        ).map(([report, label]) => (
          <a
            key={report}
            className={button}
            href={`/api/v1/truck-weeks?id=${w.id}&format=print&report=${report}`}
            target="_blank"
            rel="noreferrer"
          >
            {label}
          </a>
        ))}
        <a
          className={button}
          href={`/api/v1/truck-weeks?id=${w.id}&format=csv`}
        >
          Download CSV
        </a>
        {canManage &&
          !w.loading &&
          w.status !== "reviewed" &&
          !w.auditLocked && (
            <button className={button} onClick={() => onEdit(w)}>
              Edit request
            </button>
          )}
      </div>
      {canManage &&
        w.status === "counted" &&
        !w.salesmanSigned &&
        !w.auditLocked && (
          <div className="grid gap-2">
            <FormField label="Office note (optional)">
              <input
                className={control}
                value={note}
                maxLength={500}
                onChange={(e) => setNote(e.target.value)}
              />
            </FormField>
            <button className={button} disabled={busy} onClick={review}>
              Mark checked and close week
            </button>
          </div>
        )}
      <WeeklyAudit weekId={w.id} />
      {message && <p role="status">{message}</p>}
    </section>
  );
}

function WeekForm({
  week,
  list,
  current,
  onDone,
}: {
  week: string;
  list: TruckWeekList;
  current?: TruckWeek;
  onDone: (id?: string) => void;
}) {
  const [seller, setSeller] = useState(current?.salespersonProfileId ?? "");
  const [vehicle, setVehicle] = useState(
    current?.requestFacts?.vehicleId ?? "",
  );
  const [priceChannel, setPriceChannel] = useState(
    current?.requestFacts?.priceChannel ?? "",
  );
  const [sapOrderReference, setSapOrderReference] = useState(
    current?.requestFacts?.sapOrderReference ?? "",
  );
  const [tripIds, setTripIds] = useState<string[]>(
    current?.requestFacts?.trips.map((t) => t.id) ?? [],
  );
  const [lines, setLines] = useState<DraftLine[]>(
    current
      ? current.lines
          .filter((l) => l.servedBase > 0 || l.requestedBase > 0)
          .map((l) => ({
            productId: l.productId,
            requested: String(l.requestedBase),
            served: String(l.servedBase),
          }))
      : [{ productId: "", requested: "", served: "0" }],
  );
  const carried = useApi<import("./weekly-truck-stock-model").LeftoverFacts>(
    seller && vehicle
      ? ["truck-weeks", "leftover", seller, vehicle, week]
      : null,
    `/api/v1/stock-requests/leftover?salespersonProfileId=${seller}&vehicleId=${vehicle}&weekStart=${week}`,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState<string>();
  const taken = new Set(list.rows.map((r) => r.salespersonProfileId));
  const set = (i: number, patch: Partial<DraftLine>) => {
    setKey(undefined);
    setLines((all) => all.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  };
  async function save() {
    if (!vehicle) return setError("Choose the truck and issuing depot.");
    const built = weekSaveBody(seller, week, lines, current?.updatedAt);
    if (!built.ok) return setError(built.error);
    if (built.body.lines.some((l) => l.servedBase > 0) && tripIds.length === 0)
      return setError(
        "Choose the week's POS trips before recording served stock.",
      );
    const k = key ?? crypto.randomUUID();
    setKey(k);
    setBusy(true);
    setError("");
    try {
      const result = await mutate<{ id: string }>(
        "/api/v1/truck-weeks/save",
        {
          ...built.body,
          ...(current ? { id: current.id } : {}),
          vehicleId: vehicle,
          priceChannel,
          sapOrderReference,
          tripIds,
        },
        { idempotencyKey: k, invalidate: [["truck-weeks"]] },
      );
      onDone(result.id);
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
    <section className="grid gap-3 border-t border-border pt-4">
      <h3 className="font-semibold">
        {current ? `Edit ${current.seller}` : "Add salesman stock"}
      </h3>
      <FormField label="Salesman">
        <select
          className={control}
          value={seller}
          disabled={!!current}
          onChange={(e) => {
            setSeller(e.target.value);
            setTripIds([]);
            setKey(undefined);
          }}
        >
          <option value="">Choose…</option>
          {list.sellers
            .filter((s) => s.id === seller || !taken.has(s.id))
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </select>
      </FormField>
      <FormField label="Truck (returns to its issuing depot)">
        <select
          className={control}
          value={vehicle}
          onChange={(e) => {
            setVehicle(e.target.value);
            setTripIds([]);
            setKey(undefined);
          }}
        >
          <option value="">Choose…</option>
          {list.vehicles?.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Pricing channel for the cashier stock value">
        <select
          className={control}
          value={priceChannel}
          onChange={(e) => {
            setPriceChannel(e.target.value);
            setKey(undefined);
          }}
        >
          <option value="">Base price condition</option>
          {list.priceChannels?.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="SAP order no.">
        <input
          className={control}
          value={sapOrderReference}
          maxLength={100}
          onChange={(e) => {
            setSapOrderReference(e.target.value);
            setKey(undefined);
          }}
        />
      </FormField>
      <fieldset className="grid gap-2">
        <legend>POS trips included in this week</legend>
        <p>Choose the trips included in this report.</p>
        {list.trips
          ?.filter(
            (t) => t.vehicleId === vehicle && t.salespersonProfileId === seller,
          )
          .map((t) => (
            <label key={t.id}>
              <input
                type="checkbox"
                checked={tripIds.includes(t.id)}
                onChange={(e) => {
                  setTripIds((all) =>
                    e.target.checked
                      ? [...all, t.id]
                      : all.filter((id) => id !== t.id),
                  );
                  setKey(undefined);
                }}
              />{" "}
              {tripLabel(t)}
            </label>
          ))}
      </fieldset>
      <p>Enter quantities in scaled base units.</p>
      <h3 className="text-sm font-semibold">Additional stock</h3>
      <LeftoverTable facts={current?.leftoverFacts ?? carried.data} />
      {carried.error && <p role="alert">{carried.error.userMessage}</p>}
      {!!carried.data?.lines.length && !current && (
        <button
          className={button}
          onClick={() => {
            setKey(undefined);
            setLines(
              carried.data!.lines.map((l) => ({
                productId: l.productId,
                requested: String(l.suggestedBase),
                served: "0",
              })),
            );
          }}
        >
          Use suggested quantities
        </button>
      )}
      <p className="text-xs text-muted">
        Previous total need − unsold stock · Damaged, expired and returns
        excluded
      </p>
      {lines.map((l, i) => (
        <div key={i} className="grid gap-2 md:grid-cols-[2fr_1fr_1fr_auto]">
          <FormField label="Product">
            <select
              className={control}
              value={l.productId}
              onChange={(e) => set(i, { productId: e.target.value })}
            >
              <option value="">Choose…</option>
              {list.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.code}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Requested">
            <input
              className={control}
              inputMode="numeric"
              value={l.requested}
              onChange={(e) => set(i, { requested: e.target.value })}
            />
          </FormField>
          {Number(l.served) > 0 && (
            <p className="text-sm text-muted">Recorded load {l.served}</p>
          )}
          <button
            className={button}
            onClick={() => {
              setKey(undefined);
              setLines((all) => all.filter((_, n) => n !== i));
            }}
          >
            Remove
          </button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button
          className={button}
          onClick={() =>
            setLines((all) => [
              ...all,
              { productId: "", requested: "", served: "0" },
            ])
          }
        >
          Add product
        </button>
        <button className={button} disabled={busy} onClick={save}>
          Save
        </button>
        <button className={button} onClick={() => onDone()}>
          Cancel
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
