"use client";

import { useState } from "react";
import Link from "next/link";
import { Card, FormField, Notice } from "@sunpride/ui";
import { useSetupParam } from "../master-data/location";
import { mutate, useApi, useLive } from "../../lib/api";
import { formatPeriod, manilaDay } from "../../lib/format";
import { OfficeWeek } from "./office-week";
import { LeftoverTable } from "./stock-requests";
import {
  addDays,
  mondayOf,
  shiftWeek,
  varianceText,
  weekSaveBody,
  type DraftLine,
  type TruckWeek,
  type TruckWeekList,
} from "./weekly-truck-stock-model";

const button =
  "min-h-10 rounded-lg border border-border px-3 py-2 text-sm disabled:opacity-50";
export function WeeklyTruckStock() {
  const [week, setWeek] = useState(() =>
    mondayOf(manilaDay(Date.now()) ?? "2026-01-05"),
  );
  const selected = useSetupParam("weekId");
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<TruckWeek | "new" | null>(null);
  const list = useApi<TruckWeekList>(
    ["truck-weeks", week],
    `/api/v1/truck-weeks?weekStart=${week}`,
  );
  useLive(["van", "callflow"], [["truck-weeks"]]);
  return (
    <div id="load-stock" className="grid min-w-0 gap-4">
      <Card label="Van week">
        <div className="grid min-w-0 gap-4" aria-label="Weekly truck stock">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link href="/stock-requests" className={button}>
              Stock requests
            </Link>
            <a
              className={button}
              href={`/api/v1/truck-weeks?weekStart=${week}&format=csv`}
            >
              Download CSV
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              className={button}
              onClick={() => {
                setWeek(shiftWeek(week, -1));
                setOpen(null);
              }}
            >
              Previous week
            </button>
            <strong className="text-sm">
              {formatPeriod(week, addDays(week, 6))}
            </strong>
            <button
              className={button}
              onClick={() => {
                setWeek(shiftWeek(week, 1));
                setOpen(null);
              }}
            >
              Next week
            </button>
          </div>
          {list.error ? (
            <Notice title={list.error.userMessage} tone="danger" />
          ) : !list.data ? (
            <p>Loading vans…</p>
          ) : (
            <>
              <div className="grid divide-y divide-border">
                {list.data.rows.map((r) => (
                  <div
                    key={r.id}
                    className="grid gap-3 py-3 sm:grid-cols-[1fr_auto]"
                  >
                    <div>
                      <strong className="text-sm">
                        {r.seller} · {r.requestFacts?.vehicle}
                      </strong>
                      <p className="text-xs text-muted">
                        {r.status === "reviewed"
                          ? "Closed"
                          : r.status === "counted"
                            ? "Counted"
                            : r.loading?.status === "closed"
                              ? "Loaded"
                              : "To load"}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-4 text-sm">
                        <span>Requested {r.totals.requestedBase}</span>
                        <span>Loaded {r.totals.servedBase}</span>
                        <span>{varianceText(r.totals.varianceBase)}</span>
                        <span>Sold {r.totals.soldBase}</span>
                        <span>Counted {r.totals.countedBase ?? "—"}</span>
                        {r.totals.missingReasons > 0 && (
                          <span>Reasons {r.totals.missingReasons}</span>
                        )}
                      </div>
                    </div>
                    <button
                      className={button}
                      onClick={() => {
                        setOpen(r.id);
                        setEditing(null);
                      }}
                    >
                      Open {r.seller}
                    </button>
                  </div>
                ))}
              </div>
              {!list.data.rows.length && (
                <p className="text-sm text-muted">No vans yet</p>
              )}
              {list.data.canManage && (
                <button
                  className={`${button} w-fit`}
                  onClick={() => {
                    setEditing("new");
                    setOpen(null);
                  }}
                >
                  Add stock request
                </button>
              )}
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
              {(open || selected) && !editing && (
                <WeekDetail
                  id={(open || selected)!}
                  canManage={!!list.data.canLoad}
                  canApprove={!!list.data.canApproveLoading}
                  onEdit={setEditing}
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
  canApprove = false,
}: {
  id: string;
  canManage: boolean;
  canApprove?: boolean;
  onEdit: (w: TruckWeek) => void;
}) {
  const q = useApi<TruckWeek>(
    ["truck-weeks", "detail", id],
    `/api/v1/truck-weeks?id=${id}`,
  );
  if (q.error) return <Notice tone="danger" title={q.error.userMessage} />;
  if (!q.data) return <p>Loading van…</p>;
  return (
    <OfficeWeek week={q.data} canLoad={canManage} canApprove={canApprove} />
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
  const [lines, setLines] = useState<DraftLine[]>(
    current
      ? current.lines.map((l) => ({
          productId: l.productId,
          requested: String(l.requestedBase),
          served: String(l.servedBase),
        }))
      : [{ productId: "", requested: "", served: "0" }],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (!vehicle) return setError("Choose a van.");
    const b = weekSaveBody(seller, week, lines, current?.updatedAt);
    if (!b.ok) return setError(b.error);
    setBusy(true);
    setError("");
    try {
      const r = await mutate<{ id: string }>(
        "/api/v1/truck-weeks/save",
        {
          ...b.body,
          vehicleId: vehicle,
          tripIds: current?.requestFacts?.trips.map((t) => t.id) ?? [],
          priceChannel: current?.requestFacts?.priceChannel ?? "",
          sapOrderReference: current?.requestFacts?.sapOrderReference ?? "",
        },
        {
          idempotencyKey: crypto.randomUUID(),
          invalidate: [["truck-weeks"], ["stock-requests"]],
        },
      );
      onDone(r.id);
    } catch (e) {
      setError(
        e instanceof Error
          ? "userMessage" in e
            ? String(e.userMessage)
            : e.message
          : "Could not save",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="grid gap-3 border-t border-border pt-4"
      aria-label="Stock request"
    >
      <h3 className="font-semibold">Stock request</h3>
      <FormField label="Salesman">
        <select
          aria-label="Salesman"
          disabled={!!current}
          value={seller}
          onChange={(e) => setSeller(e.target.value)}
        >
          <option value="">Choose…</option>
          {list.sellers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Van">
        <select
          aria-label="Van"
          value={vehicle}
          onChange={(e) => setVehicle(e.target.value)}
        >
          <option value="">Choose…</option>
          {list.vehicles?.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </FormField>
      {current?.leftoverFacts && (
        <LeftoverTable facts={current.leftoverFacts} />
      )}
      {lines.map((l, i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-[2fr_1fr_auto]">
          <FormField label="Product">
            <select
              aria-label={`Product ${i + 1}`}
              value={l.productId}
              onChange={(e) =>
                setLines((all) =>
                  all.map((v, n) =>
                    n === i ? { ...v, productId: e.target.value } : v,
                  ),
                )
              }
            >
              <option value="">Choose…</option>
              {list.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Requested">
            <input
              aria-label={`Requested ${i + 1}`}
              inputMode="numeric"
              value={l.requested}
              onChange={(e) =>
                setLines((all) =>
                  all.map((v, n) =>
                    n === i ? { ...v, requested: e.target.value } : v,
                  ),
                )
              }
            />
          </FormField>
          <button
            className={button}
            onClick={() => setLines((all) => all.filter((_, n) => n !== i))}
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
        <button className={button} disabled={busy} onClick={() => void save()}>
          Save request
        </button>
        <button className={button} onClick={() => onDone()}>
          Cancel
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
