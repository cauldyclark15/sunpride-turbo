"use client";

import { useState } from "react";
import { Card, FormField, Notice } from "@sunpride/ui";
import { mutate, useApi } from "../../lib/api";
import type { TruckWeek, TruckWeekList } from "./weekly-truck-stock-model";
import { stockQuantity } from "./weekly-truck-stock-model";
import { routeBase } from "./route-format";

export type Loading = {
  number: string;
  status: "approved" | "loading" | "closed";
  approver: string;
  tripId: string;
  closedAt: number | null;
  lines: {
    productId: string;
    approvedBase: number;
    confirmedBase?: number | null;
    loadedBase: number | null;
    varianceBase: number | null;
    movementId: string | null;
    photoFileId: string | null;
    checker: string | null;
    vanOnHandBase: number;
  }[];
};
const button =
  "min-h-10 rounded-[10px] border border-border px-3 text-sm disabled:opacity-50";

/** Blank is not zero. Only entered, unposted lines are sent. */
export function loadingLines(
  values: Record<string, string>,
  photos: Record<string, string> = {},
  scales: Record<string, string> = {},
) {
  const lines = Object.entries(values)
    .filter(([, value]) => value.trim() !== "")
    .map(([productId, value]) => {
      const base = Number(routeBase(value.trim(), scales[productId] ?? "1"));
      if (!Number.isSafeInteger(base) || base > 100000000)
        throw new Error("Check the loaded quantity.");
      return {
        productId,
        loadedBase: base,
        ...(photos[productId] ? { photoFileId: photos[productId] } : {}),
      };
    });
  if (!lines.length) throw new Error("Enter at least one loaded quantity.");
  return lines;
}
export function loadDifference(
  value: number | null,
  line?: { quantityScale?: string; uom: string },
) {
  const amount =
    value == null
      ? ""
      : line
        ? stockQuantity(Math.abs(value), line)
        : String(Math.abs(value));
  return value === null
    ? "Not entered"
    : value === 0
      ? "As approved"
      : value < 0
        ? `${amount} less`
        : `${amount} more`;
}

export function StockLoading({ list }: { list: TruckWeekList }) {
  const [id, setId] = useState<string | null>(null);
  const waiting = list.rows.filter(
    (w) => w.status === "open" && w.loading?.status !== "closed",
  );
  const closed = list.rows.filter((w) => w.loading?.status === "closed");
  return (
    <Card label="Load stock">
      <div className="grid gap-3">
        <p className="text-sm text-muted">
          {waiting.length} waiting · {closed.length} loaded
        </p>
        {[...waiting, ...closed].map((w) => (
          <div
            key={w.id}
            className="flex min-h-14 items-center justify-between gap-3 border-b border-border py-2"
          >
            <div>
              <p className="text-sm font-medium">{w.seller}</p>
              <p className="text-xs text-muted">
                {w.requestFacts?.vehicle ?? "No van"} ·{" "}
                {w.loading?.status === "closed"
                  ? "Loaded"
                  : w.loading?.status === "loading"
                    ? "Part loaded"
                    : w.loading
                      ? "Approved"
                      : "To approve"}
              </p>
            </div>
            <button className={button} onClick={() => setId(w.id)}>
              Open
            </button>
          </div>
        ))}
        {!waiting.length && !closed.length && <p>No stock requests</p>}
        {id && (
          <LoadingRequest
            key={id}
            id={id}
            canManage={list.canManage}
            canApprove={!!list.canApproveLoading}
          />
        )}
      </div>
    </Card>
  );
}

export function LoadingRequest({
  id,
  canManage,
  canApprove,
}: {
  id: string;
  canManage: boolean;
  canApprove: boolean;
}) {
  const result = useApi<TruckWeek>(
    ["truck-weeks", "detail", id],
    `/api/v1/truck-weeks?id=${id}`,
  );
  if (result.error)
    return <Notice tone="danger" title={result.error.userMessage} />;
  if (!result.data) return <p>Loading request…</p>;
  return (
    <LoadingForm
      key={`${id}:${result.data.updatedAt}`}
      week={result.data}
      canManage={canManage}
      canApprove={canApprove}
    />
  );
}

export function LoadingForm({
  week: w,
  canManage,
  canApprove,
}: {
  week: TruckWeek;
  canManage: boolean;
  canApprove: boolean;
}) {
  const [tripId, setTripId] = useState(w.requestFacts?.trips[0]?.id ?? "");
  const [values, setValues] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [key, setKey] = useState<string>();
  const loading = w.loading;
  async function send(approve: boolean) {
    setBusy(true);
    setMessage("");
    try {
      const body = approve
        ? { id: w.id, baseUpdatedAt: w.updatedAt, tripId }
        : {
            id: w.id,
            lines: loadingLines(
              values,
              photos,
              Object.fromEntries(
                w.lines.map((l) => [l.productId, l.quantityScale ?? "1"]),
              ),
            ),
          };
      const requestKey = key ?? crypto.randomUUID();
      setKey(requestKey);
      await mutate(
        `/api/v1/truck-weeks/${approve ? (w.requestStatus === "approved" && canManage ? "prepare-loading" : "approve-loading") : "load"}`,
        body,
        { idempotencyKey: requestKey, invalidate: [["truck-weeks"], ["van"]] },
      );
      setMessage(approve ? "Request approved" : "Load saved");
    } catch (e) {
      setMessage(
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
  async function photo(productId: string, file?: File) {
    if (!file) return;
    setBusy(true);
    setMessage("");
    try {
      // Same camera picker as receiving; retain the actual picture, not just a count.
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas
        .getContext("2d")
        ?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const jpeg = await new Promise<Blob | null>((done) =>
        canvas.toBlob(done, "image/jpeg", 0.85),
      );
      if (!jpeg) throw new Error("Take the photo again.");
      const response = await fetch(
        `/api/v1/truck-weeks/loading-photo?id=${w.id}`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "image/jpeg" },
          body: jpeg,
        },
      );
      const body = await response.json();
      if (!response.ok || !body.fileId)
        throw new Error(body.error?.message ?? "Photo not saved");
      setPhotos((p) => ({ ...p, [productId]: body.fileId }));
      setKey(undefined);
    } catch (e) {
      setMessage(
        e instanceof Error
          ? "userMessage" in e
            ? String(e.userMessage)
            : e.message
          : "Photo not saved",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="grid scroll-mt-20 gap-4 border-t border-border pt-4"
      aria-label="Loading request"
    >
      <div>
        <h3 className="text-base font-semibold">{w.seller}</h3>
        <p className="text-sm text-muted">
          {w.requestFacts?.depot} → {w.requestFacts?.vehicle}
        </p>
        {loading && (
          <p className="text-sm">
            {loading.number} ·{" "}
            {loading.status === "closed"
              ? "Loaded"
              : loading.status === "loading"
                ? "Part loaded"
                : "Approved"}
          </p>
        )}
      </div>
      {w.lines
        .filter((l) => !l.notLoaded)
        .map((l) => {
          const actual = loading?.lines.find(
            (a) => a.productId === l.productId,
          );
          const entered = actual?.loadedBase != null;
          return (
            <div
              key={l.productId}
              className="grid min-w-0 gap-3 rounded-xl border border-border p-3"
            >
              <div>
                <h4 className="text-sm font-medium">{l.name}</h4>
                <p className="text-xs text-muted">
                  {l.code} · {l.uom}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 text-sm tabular-nums sm:grid-cols-4">
                <span>
                  <small className="block text-muted">Requested</small>
                  {stockQuantity(l.requestedBase, l)}
                </span>
                <span>
                  <small className="block text-muted">Approved</small>
                  {actual?.approvedBase == null && l.approvedBase == null
                    ? "Not approved"
                    : stockQuantity(actual?.approvedBase ?? l.approvedBase, l)}
                </span>
                <span
                  className={
                    actual?.loadedBase != null &&
                    actual.loadedBase !== actual.approvedBase
                      ? "rounded bg-warning/15 px-2 font-semibold"
                      : ""
                  }
                >
                  <small className="block text-muted">Loaded</small>
                  {actual?.loadedBase == null
                    ? "—"
                    : stockQuantity(actual.loadedBase, l)}
                </span>
                <span
                  className={
                    actual?.confirmedBase != null &&
                    actual.confirmedBase !== actual.loadedBase
                      ? "rounded bg-warning/15 px-2 font-semibold"
                      : ""
                  }
                >
                  <small className="block text-muted">Salesman</small>
                  {actual?.confirmedBase == null
                    ? "Waiting"
                    : stockQuantity(actual.confirmedBase, l)}
                </span>
              </div>
              {actual && entered ? (
                <>
                  <p className="text-sm">
                    {loadDifference(actual.varianceBase, l)} · Van stock{" "}
                    {stockQuantity(actual.vanOnHandBase, l)}
                  </p>
                  {actual.photoFileId && (
                    <a
                      className="text-sm underline"
                      target="_blank"
                      rel="noreferrer"
                      href={`/api/v1/truck-weeks/loading-photo?id=${w.id}&fileId=${actual.photoFileId}`}
                    >
                      View photo
                    </a>
                  )}
                </>
              ) : loading && canManage ? (
                <>
                  <FormField label={`Loaded quantity (${l.uom})`}>
                    <input
                      aria-label={`Loaded ${l.name}`}
                      inputMode="numeric"
                      type="text"
                      value={values[l.productId] ?? ""}
                      disabled={busy}
                      onChange={(e) => {
                        setValues((v) => ({
                          ...v,
                          [l.productId]: e.target.value,
                        }));
                        setKey(undefined);
                      }}
                    />
                  </FormField>
                  <p className="text-xs text-muted">Blank = later · 0 = none</p>
                  <label className="grid min-w-0 gap-1 text-sm">
                    Photo (optional)
                    <input
                      type="file"
                      className="w-full min-w-0 file:mr-3 file:min-h-10 file:rounded-lg file:border file:border-border file:bg-surface file:px-3 file:text-sm"
                      accept="image/*"
                      capture="environment"
                      disabled={busy}
                      onChange={(e) =>
                        void photo(l.productId, e.target.files?.[0])
                      }
                    />
                    {photos[l.productId] && (
                      <span className="text-xs text-muted">Photo saved</span>
                    )}
                  </label>
                </>
              ) : null}
            </div>
          );
        })}
      {!loading &&
        (canApprove || (canManage && w.requestStatus === "approved")) &&
        w.status === "open" && (
          <>
            {w.requestFacts?.trips && w.requestFacts.trips.length > 1 && (
              <FormField label="Loading trip">
                <select
                  value={tripId}
                  onChange={(e) => {
                    setTripId(e.target.value);
                    setKey(undefined);
                  }}
                >
                  <option value="">Choose trip</option>
                  {w.requestFacts?.trips.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.number}
                    </option>
                  ))}
                </select>
              </FormField>
            )}
            <button
              className={`${button} bg-accent text-accent-foreground`}
              disabled={busy}
              onClick={() => void send(true)}
            >
              {w.requestStatus === "approved"
                ? "Start loading"
                : "Approve load"}
            </button>
          </>
        )}
      {loading && loading.status !== "closed" && canManage && (
        <button
          className={`${button} bg-accent text-accent-foreground`}
          disabled={busy}
          onClick={() => void send(false)}
        >
          Save load
        </button>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </section>
  );
}
