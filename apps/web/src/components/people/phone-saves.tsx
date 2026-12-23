"use client";

/**
 * SP-0188 "Phone saves for the office": phone saves the system could not take as sent. Nothing a
 * salesman saves is lost; the office sees it here, finishes it by hand, and marks it Done.
 * Admin-only (the same access as People and Setup); the server decides.
 */
import { Button } from "@heroui/react";
import { useState } from "react";
import { apiFetch, mutate, normalizeError, useApi } from "../../lib/api";
import { formatDateTime as formatManilaDateTime } from "../../lib/format";
import {
  SetupTable,
  setupColumn,
  type SetupColumn,
} from "../list-page/setup-table";
import { readOffsetRows } from "../list-page/setup-reader";
import { SavedWorkReviews } from "./saved-work-review";

export type PhoneSave = {
  id: string;
  createdAt: number;
  salesman: string;
  branch?: string | null;
  reference?: string;
  app: string;
  what: string;
  why: string;
  resolvedAt: number | null;
  resolvedBy: string | null;
  note: string | null;
};
export type PhoneSaveDetail = PhoneSave & {
  values: Record<string, unknown>;
  sent: unknown;
};

/** Field names in plain words for the details list (unknown keys are split into words). */
const LABELS: Record<string, string> = {
  name: "Store name",
  customerName: "Customer name",
  registeredName: "Registered name",
  address: "Address",
  ownerName: "Contact person",
  ownerPhone: "Mobile no.",
  mobileNo: "Mobile no.",
  deviceTime: "Saved on the phone",
  captureId: "Entry number",
  photoJpegBase64: "Photo",
  location: "Location",
  at: "Time",
  fixTime: "Location time",
};

export function plainKey(key: string) {
  if (LABELS[key]) return LABELS[key];
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_.]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

/** Saved values as readable label/value lines (nested objects flattened one level deep). */
export function readableValues(
  values: Record<string, unknown>,
  prefix = "",
): [string, string][] {
  const out: [string, string][] = [];
  for (const [key, value] of Object.entries(values)) {
    const label = prefix ? `${prefix} · ${plainKey(key)}` : plainKey(key);
    if (value === null || value === undefined || value === "") continue;
    if (key === "photoJpegBase64") out.push([label, "Photo attached"]);
    else if (
      typeof value === "number" &&
      value > 1e12 &&
      /(^at$|time$|At$)/i.test(key)
    )
      out.push([label, formatManilaDateTime(value)]);
    else if (Array.isArray(value))
      value.forEach((item, i) =>
        item && typeof item === "object"
          ? out.push(
              ...readableValues(
                item as Record<string, unknown>,
                `${label} ${i + 1}`,
              ),
            )
          : out.push([`${label} ${i + 1}`, String(item)]),
      );
    else if (typeof value === "object")
      out.push(...readableValues(value as Record<string, unknown>, label));
    else out.push([label, String(value)]);
  }
  return out;
}

function Details({
  id,
  onClose,
  onDone,
}: {
  id: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const detail = useApi<PhoneSaveDetail>(["phone-saves", id], ({ signal }) =>
    apiFetch<PhoneSaveDetail>(`/api/v1/phone-saves/${id}`, { signal }),
  );
  const [raw, setRaw] = useState(false);
  const d = detail.data;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Phone save details"
        className="max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-border bg-surface p-6 shadow-lg"
      >
        <h2 className="text-lg font-semibold">
          {d ? `${d.what} from ${d.salesman}` : "Loading…"}
        </h2>
        {d ? (
          <>
            <p className="mt-1 text-sm text-muted">
              {formatManilaDateTime(d.createdAt)} · {d.app} · {d.why}
            </p>
            <dl className="mt-4 grid grid-cols-[minmax(8rem,auto)_1fr] gap-x-4 gap-y-1 text-sm">
              {readableValues(d.values).map(([label, value], i) => (
                <div key={`${label}-${i}`} className="contents">
                  <dt className="text-muted">{label}</dt>
                  <dd className="break-words">{value}</dd>
                </div>
              ))}
            </dl>
            <button
              type="button"
              className="mt-4 text-sm text-accent underline"
              onClick={() => setRaw((v) => !v)}
            >
              {raw ? "Hide details" : "Show details"}
            </button>
            {raw ? (
              <pre className="mt-2 max-h-64 overflow-auto rounded-lg bg-default-soft p-3 text-[12px]">
                {JSON.stringify(
                  d.sent,
                  (k, v) =>
                    k === "photoJpegBase64" && typeof v === "string"
                      ? "(photo)"
                      : v,
                  2,
                )}
              </pre>
            ) : null}
          </>
        ) : detail.error ? (
          <p role="alert" className="mt-2 text-sm text-danger">
            {normalizeError(detail.error).message}
          </p>
        ) : null}
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onPress={onClose}>
            Close
          </Button>
          {d && !d.resolvedAt ? <DoneButton id={d.id} onDone={onDone} /> : null}
        </div>
      </section>
    </div>
  );
}

function DoneButton({ id, onDone }: { id: string; onDone: () => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      {error ? (
        <span role="alert" className="text-sm text-danger">
          {error}
        </span>
      ) : null}
      <Button
        size="sm"
        variant="primary"
        isPending={pending}
        onPress={async () => {
          setPending(true);
          setError(null);
          try {
            await mutate(`/api/v1/phone-saves/${id}/done`, {});
            onDone();
          } catch (cause) {
            setError(normalizeError(cause).message);
          } finally {
            setPending(false);
          }
        }}
      >
        Done
      </Button>
    </span>
  );
}

export const phoneSaveColumns: SetupColumn<PhoneSave>[] = [
  setupColumn("what", "Saved work", (r) => r.what, {
    primary: true,
    filter: true,
  }),
  setupColumn("reference", "Entry number", (r) => r.reference),
  setupColumn(
    "status",
    "Status",
    (r) => (r.resolvedAt ? "Done" : "Still to do"),
    { filter: true },
  ),
  setupColumn("salesman", "Salesman", (r) => r.salesman, { filter: true }),
  setupColumn("branch", "Branch", (r) => r.branch, { filter: true }),
  setupColumn("app", "App", (r) => r.app, { filter: true }),
  setupColumn("why", "Needs attention because", (r) => r.why, { filter: true }),
  setupColumn("createdAt", "Received", (r) => r.createdAt, { filter: "date" }),
  setupColumn("resolvedAt", "Finished", (r) => r.resolvedAt, {
    filter: "date",
  }),
  setupColumn("resolvedBy", "Finished by", (r) => r.resolvedBy, {
    filter: true,
  }),
  setupColumn("note", "Office note", (r) => r.note),
  setupColumn("next", "Next step", (r) =>
    r.resolvedAt ? "No action needed" : "Check the saved work, then mark Done",
  ),
];

export const readPhoneSaves = (signal?: AbortSignal) =>
  readOffsetRows<PhoneSave>(
    "/api/v1/phone-saves",
    { show: "all" },
    100,
    (r) => r.id,
    signal,
  );

export function PhoneSavesAdmin() {
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useApi<PhoneSave[]>(
    ["phone-saves", "list", "all"],
    ({ signal }) => readPhoneSaves(signal),
  );
  const rows = list.data ?? null;
  const refresh = () => void list.refetch();
  return (
    <div className="grid gap-4">
      <div>
        <h2 className="text-lg font-semibold">Phone saves for the office</h2>
        <p className="text-sm text-muted">
          Review work from switched-off phones below. Other refused saves can
          still be finished and marked Done. Use Filters to show only work still
          to do.
        </p>
      </div>
      <SavedWorkReviews />
      <h2 className="text-lg font-semibold">Other refused saves</h2>
      <SetupTable
        id="phone-saves"
        noun={{ one: "phone save", many: "phone saves" }}
        rows={rows}
        columns={phoneSaveColumns}
        rowKey={(r) => r.id}
        load={readPhoneSaves}
        initialSort={{ key: "createdAt", direction: "desc" }}
        error={list.error ? normalizeError(list.error).message : undefined}
        onRetry={refresh}
        onRow={(r) => setOpenId(r.id)}
        rowEnd={(r) =>
          !r.resolvedAt ? <DoneButton id={r.id} onDone={refresh} /> : null
        }
      />
      {openId && rows?.some((r) => r.id === openId) ? (
        <Details
          id={openId}
          onClose={() => setOpenId(null)}
          onDone={() => {
            setOpenId(null);
            refresh();
          }}
        />
      ) : null}
    </div>
  );
}
