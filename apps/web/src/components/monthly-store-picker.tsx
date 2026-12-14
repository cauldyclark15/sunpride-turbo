"use client";

import { useEffect, useRef, useState } from "react";
import type { PlottingContext, SlotInput } from "./coverage-model";

type Store = PlottingContext["outlets"][number];

export function PlottingStoreCard({
  store,
  count,
  selected,
  disabled,
  draggable = false,
  onSelect,
}: {
  store: Store;
  count: number;
  selected: boolean;
  disabled: boolean;
  draggable?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={`block w-full min-w-0 rounded-lg border p-3 text-left break-words disabled:opacity-50 ${selected ? "border-primary bg-primary/10 ring-2 ring-primary" : "border-border bg-surface"}`}
      aria-label={`Choose ${store.outletCode} · ${store.outletName}`}
      aria-pressed={selected}
      disabled={disabled}
      draggable={draggable && !disabled}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", store.outletId);
        onSelect();
      }}
      onClick={onSelect}
    >
      <strong className="block">
        {store.outletCode} · {store.outletName}
      </strong>
      <span className="block">
        Required: {store.required ?? "Not configured"} · Scheduled: {count} ·
        Remaining:{" "}
        {store.required == null ? "—" : Math.max(0, store.required - count)}
      </span>
      <small>
        {store.cadence ?? "Cadence needs setup"}
        {store.visitsPerPeriod != null
          ? ` · ${store.visitsPerPeriod} ${store.visitsPerPeriod === 1 ? "visit" : "visits"} per period`
          : ""}
        {store.intervalDays
          ? ` · at least ${store.intervalDays} days apart`
          : ""}
      </small>
    </button>
  );
}

/** Native modal makes the background inert and restores the (+) trigger on close. */
export function MonthlyStorePicker({
  date,
  outlets,
  slots,
  selected,
  error,
  onAdd,
  onClose,
}: {
  date: string;
  outlets: Store[];
  slots: SlotInput[];
  selected: string;
  error: string;
  onAdd: (id: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  useEffect(() => {
    const node = dialog.current;
    const returnFocus = document.activeElement;
    node?.showModal();
    search.current?.focus();
    return () => {
      node?.close();
      // React removes the dialog before passive cleanup; native restoration
      // alone can leave focus on the body after Done unmounts the picker.
      if (returnFocus instanceof HTMLElement && returnFocus.isConnected)
        returnFocus.focus({ preventScroll: true });
    };
  }, []);
  const needle = query.trim().toLocaleLowerCase();
  const available = outlets.filter((o) => {
    const visits = slots.filter(
      (s) => s.kind === "outlet_visit" && s.outletId === o.outletId,
    );
    return (
      !visits.some((s) => s.serviceDate === date) &&
      (o.required == null || visits.length < o.required)
    );
  });
  const matches = available.filter((o) =>
    `${o.outletName} ${o.outletCode}`.toLocaleLowerCase().includes(needle),
  );
  return (
    <dialog
      ref={dialog}
      aria-label={`Add stores on ${date}`}
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-border bg-surface p-5 text-foreground shadow-xl backdrop:bg-black/40"
      onCancel={onClose}
      onClose={(event) => {
        // Ignore the queued Close from a development effect cleanup/reopen.
        if (!event.currentTarget.open) onClose();
      }}
    >
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold">Add stores on {date}</h3>
          <p className="text-sm">
            Choose a store to add it. Keep choosing to add more stops.
          </p>
        </div>
        <button
          type="button"
          className="rounded-lg border border-border px-3 py-2"
          onClick={onClose}
        >
          Done
        </button>
      </div>
      <label className="grid gap-1">
        Search stores
        <input
          ref={search}
          type="search"
          value={query}
          placeholder="Store name or code"
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      {error && (
        <p role="alert" className="mt-3 text-danger">
          {error}
        </p>
      )}
      <div className="mt-3 grid gap-2" aria-label="Available stores">
        {matches.map((o) => (
          <PlottingStoreCard
            key={o.outletId}
            store={o}
            count={
              slots.filter(
                (s) => s.kind === "outlet_visit" && s.outletId === o.outletId,
              ).length
            }
            selected={selected === o.outletId}
            disabled={false}
            onSelect={() => onAdd(o.outletId)}
          />
        ))}
        {!matches.length && (
          <p role="status">
            {available.length
              ? "No available stores match your search."
              : "All assigned stores are already on this date or fully scheduled."}
          </p>
        )}
      </div>
    </dialog>
  );
}
