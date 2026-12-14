"use client";

import { useEffect, useRef } from "react";
import type { PlottingContext, SlotInput } from "./coverage-model";
import { StopWorkChecklist, type StoreWorkCatalog } from "./store-work";
import { countOf, formatDate } from "../lib/format";

/** A roomy view of the same dated card, not a separate copy of its selections. */
export function StoreActivityDialog({
  slot,
  store,
  distributionChannel,
  catalog,
  error,
  readOnly,
  onChange,
  onClose,
}: {
  slot: SlotInput;
  store?: PlottingContext["outlets"][number];
  distributionChannel: string;
  catalog?: StoreWorkCatalog;
  error?: Error;
  readOnly: boolean;
  onChange: (slot: SlotInput) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const node = dialog.current;
    const returnFocus = document.activeElement;
    node?.showModal();
    close.current?.focus({ preventScroll: true });
    return () => {
      node?.close();
      if (returnFocus instanceof HTMLElement && returnFocus.isConnected)
        returnFocus.focus({ preventScroll: true });
    };
  }, []);
  const activities = slot.storeWork?.activities ?? [];
  return (
    <dialog
      ref={dialog}
      aria-label={`Activity plan ${store?.outletCode ?? "store"} on ${slot.serviceDate}`}
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-5xl overflow-hidden rounded-2xl border border-border bg-surface p-0 text-foreground shadow-xl backdrop:bg-black/40"
      onCancel={onClose}
      onClose={(event) => {
        // A development effect cleanup can queue Close before reopening it.
        if (!event.currentTarget.open) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] flex-col">
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-border p-4 sm:p-6">
          <div className="min-w-0 break-words">
            <h3 className="text-lg font-semibold">Activity plan</h3>
            <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
              <dt>Store Code:</dt>
              <dd>{store?.outletCode ?? "Unavailable"}</dd>
              <dt>Store Name:</dt>
              <dd className="font-semibold">
                {store?.outletName ?? "Store unavailable"}
              </dd>
              <dt>Date:</dt>
              <dd>{formatDate(slot.serviceDate)}</dd>
            </dl>
            <p className="mt-1 text-sm text-muted">Stop {slot.sequence}</p>
          </div>
          <button
            ref={close}
            type="button"
            aria-label="Close activity plan"
            className="shrink-0 rounded-lg border border-border px-3 py-2 text-sm"
            onClick={onClose}
          >
            Close
          </button>
        </header>
        <div className="grid min-h-0 gap-6 overflow-y-auto p-4 sm:p-6 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <section className="min-w-0" aria-label="Choose store activities">
            <p className="mb-4 text-sm text-muted">
              Distribution Channel:{" "}
              {distributionChannel || "Not selected on this saved plan"}
            </p>
            <h4 className="mb-3 text-lg font-semibold">
              Select Activities to be conducted
            </h4>
            <StopWorkChecklist
              slot={slot}
              catalog={catalog}
              error={error}
              readOnly={readOnly}
              onChange={onChange}
            />
          </section>
          <section
            className="min-w-0 self-start rounded-xl border border-border p-4 break-words"
            aria-label="Planned activities summary"
          >
            <h4 className="font-semibold">
              {countOf(activities.length, "activity", "activities")} planned
            </h4>
            {slot.storeWork?.routineName && (
              <p className="mt-2 text-sm">{slot.storeWork.routineName}</p>
            )}
            {activities.length ? (
              <ul className="mt-3 grid gap-2 text-sm">
                {activities.map((activity) => (
                  <li key={activity.activityId}>{activity.name}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted">
                {readOnly
                  ? "No store activities planned."
                  : "Select activities for this store visit. Other store cards stay unchanged."}
              </p>
            )}
          </section>
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border p-4 sm:px-6">
          <p className="max-w-xl text-sm text-muted">
            {readOnly
              ? "This visit is read-only."
              : "Choices stay on this dated store card. Save dated slots on the plan to save your changes."}
          </p>
          <button
            type="button"
            className="rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-foreground"
            onClick={onClose}
          >
            {readOnly ? "Back to Date Board" : "Done"}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
