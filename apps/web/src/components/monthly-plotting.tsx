"use client";

import { useState } from "react";
import { api, type PlottingContext, type SlotInput } from "./coverage-model";
import { useCoverageQuery } from "./coverage-data";
import { MonthlyStorePicker, PlottingStoreCard } from "./monthly-store-picker";
import { StoreActivityDialog } from "./store-activity-dialog";
import {
  catalogForChannel,
  StopWorkChecklist,
  useStoreWorkCatalog,
} from "./store-work";
import { coverageMonthDays } from "../lib/coverage-calendar";
import {
  addPlottedVisit,
  adoptPlotting,
  importPlotting,
  PLOTTING_HEADER,
  plottingProblems,
  previousPlanningMonth,
  resequence,
} from "../lib/monthly-plotting";

const button =
  "rounded-[10px] border border-border bg-surface px-3 py-2 text-sm disabled:opacity-40";
export function MonthlyPlotting({
  context,
  slots,
  onChange,
  readOnly,
  distributionChannelId,
  distributionChannelName,
}: {
  context: PlottingContext;
  slots: SlotInput[];
  onChange: (slots: SlotInput[]) => void;
  readOnly: boolean;
  distributionChannelId?: string;
  distributionChannelName?: string;
}) {
  const [selected, setSelected] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [selectedSlot, setSelectedSlot] = useState("");
  const [storesExpanded, setStoresExpanded] = useState(true);
  const [pickerDate, setPickerDate] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [adopting, setAdopting] = useState(false);
  const [previousId, setPreviousId] = useState("");
  const [openedSlotKey, setOpenedSlotKey] = useState("");
  const { data: catalog, error: workError } = useStoreWorkCatalog(!readOnly);
  const workCatalog =
    catalog && catalogForChannel(catalog, distributionChannelId);
  const channelName =
    catalog?.distributionChannels?.find((c) => c.id === distributionChannelId)
      ?.name ?? distributionChannelName;
  const month = context.dateFrom.slice(0, 7);
  const allSlots = [...(context.retainedSlots ?? []), ...slots];
  const openedSlot = allSlots.find((s) => s.slotKey === openedSlotKey);
  const updateSlot = (next: SlotInput) =>
    onChange(slots.map((row) => (row.slotKey === next.slotKey ? next : row)));
  const editableDay = (date: string) =>
    !context.editableFrom || date >= context.editableFrom;
  const previous = useCoverageQuery(
    api.coverage.plans.list,
    !readOnly && adopting
      ? {
          assigneeProfileId: context.assigneeProfileId,
          localMonth: previousPlanningMonth(month),
        }
      : "skip",
  );
  const previousDetail = useCoverageQuery(
    api.coverage.plans.detail,
    previousId ? { planId: previousId } : "skip",
  );
  function change(run: () => SlotInput[], message = "") {
    try {
      const next = run();
      onChange(next);
      setError("");
      setNotice(message);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setNotice("");
      return false;
    }
  }
  function add(date: string, id = selected) {
    setSelectedDate(date);
    if (
      !readOnly &&
      editableDay(date) &&
      id &&
      change(() => addPlottedVisit(context, slots, id, date))
    ) {
      setSelected(id);
      setSelectedSlot(`visit:${id}:${date}`);
    }
  }
  function template() {
    const csv = (value: string) => `"${value.replaceAll('"', '""')}"`;
    const text =
      "\uFEFF" +
      PLOTTING_HEADER.join(",") +
      "\r\n" +
      context.outlets
        .flatMap((o) =>
          Array.from(
            { length: o.required ?? 1 },
            () => `${csv(o.outletCode)},,`,
          ),
        )
        .join("\r\n") +
      "\r\n";
    const url = URL.createObjectURL(
      new Blob([text], { type: "text/csv;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `mcp-plotting-${month}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const problems = plottingProblems(context, slots, true);
  return (
    <section aria-label="Monthly store plotting" className="grid gap-4">
      <h3 className="font-semibold">Plot assigned stores</h3>
      <p>
        Choose a store, then use Add selected store on a day, or drag a store
        onto a day. Each day also has a (+) button to find and add stores. Use
        the arrows to set the daily visit order. Frequency is maintained
        separately in the customer details. Choose at least one activity inside
        every store card; each dated visit has its own checklist. Select the
        store name to open its full-size activity plan.
      </p>
      <p className="text-sm">
        Activities for Distribution Channel:{" "}
        {channelName || "Not selected on this saved plan"}
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={template}>
          Download plotting template
        </button>
        {!readOnly && (
          <>
            <label className={button}>
              Import plotting CSV
              <input
                aria-label="Import plotting CSV"
                className="block max-w-64"
                type="file"
                accept=".csv,text/csv"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.size > 2_000_000) {
                    setError("Use a CSV file smaller than 2 MB.");
                    return;
                  }
                  try {
                    const text = await file.text();
                    change(
                      () => [
                        ...slots.filter((s) => s.kind !== "outlet_visit"),
                        ...importPlotting(text, context, slots),
                      ],
                      "Imported visits are ready to review. Activities were kept for the same store and date; choose activities for new stops. Save the completed plotting when finished.",
                    );
                  } catch (cause) {
                    setError(
                      cause instanceof Error ? cause.message : String(cause),
                    );
                  }
                  e.target.value = "";
                }}
              />
            </label>
            <button
              type="button"
              className={button}
              onClick={() => setAdopting((v) => !v)}
            >
              Adopt previous month
            </button>
          </>
        )}
      </div>
      {adopting && (
        <div className="grid gap-2">
          <p>
            Previous visits keep their day of the month and order. Review the
            dates and current requirements before saving.
          </p>
          {!previous ? (
            <p>Loading previous plans…</p>
          ) : !previous.length ? (
            <p>No previous-month plan is available.</p>
          ) : (
            <select
              aria-label="Previous month plan"
              value={previousId}
              onChange={(e) => setPreviousId(e.target.value)}
            >
              <option value="">Choose a previous plan</option>
              {previous.map((p) => (
                <option key={p._id} value={p._id}>
                  Version {p.version} · {p.status}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className={button}
            disabled={!previousDetail || previousDetail.plan._id !== previousId}
            onClick={() =>
              previousDetail &&
              change(
                () => [
                  ...slots.filter((s) => s.kind !== "outlet_visit"),
                  ...adoptPlotting(context, previousDetail.slots),
                ],
                "Previous plotting adopted. Review this month's visits before saving.",
              )
            }
          >
            Use this plotting
          </button>
        </div>
      )}
      {error && !pickerDate && (
        <p role="alert" className="whitespace-pre-line text-danger">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <button
        type="button"
        className={`${button} justify-self-start`}
        aria-expanded={storesExpanded}
        onClick={() => setStoresExpanded((v) => !v)}
      >
        {storesExpanded ? "Collapse store panel" : "Expand store panel"}
      </button>
      <div
        className={`grid min-w-0 items-start gap-4 ${storesExpanded ? "lg:grid-cols-[minmax(16rem,1fr)_minmax(0,3fr)]" : "grid-cols-1"}`}
      >
        {storesExpanded && (
          <div
            className="grid max-h-[40rem] min-w-0 gap-2 overflow-y-auto p-1"
            aria-label="Assigned store cards"
          >
            {context.outlets.map((o) => {
              const count = allSlots.filter(
                (s) => s.kind === "outlet_visit" && s.outletId === o.outletId,
              ).length;
              const full = o.required != null && count >= o.required;
              return (
                <PlottingStoreCard
                  key={o.outletId}
                  store={o}
                  count={count}
                  selected={selected === o.outletId}
                  disabled={readOnly || full}
                  draggable
                  onSelect={() => {
                    setSelected(o.outletId);
                    setSelectedSlot("");
                  }}
                />
              );
            })}
            {!context.outlets.length && (
              <p>
                No active stores are assigned to this salesperson's territories
                or routes.
              </p>
            )}
          </div>
        )}
        <div
          className="grid min-w-0 grid-cols-1 items-start gap-2 sm:grid-cols-2 xl:grid-cols-3"
          aria-label="Plotting calendar"
        >
          {coverageMonthDays(month).map(({ date, weekday }) => {
            const day = allSlots
              .filter(
                (s) => s.serviceDate === date && s.kind === "outlet_visit",
              )
              .sort((a, b) => a.sequence - b.sequence);
            return (
              <section
                key={date}
                aria-label={`Date board ${date}`}
                className={`min-h-28 min-w-0 rounded-lg border p-2 ${selectedDate === date ? "border-primary bg-primary/10 ring-2 ring-primary" : "border-border"}`}
                onClick={(e) => {
                  setSelectedDate(date);
                  if (e.target === e.currentTarget) setSelectedSlot("");
                }}
                onDragOver={(e) => {
                  if (!readOnly && editableDay(date)) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  add(date, e.dataTransfer.getData("text/plain"));
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    className={button}
                    aria-label={`Select date ${date}`}
                    aria-pressed={selectedDate === date}
                    onClick={() => {
                      setSelectedDate(date);
                      setSelectedSlot("");
                    }}
                  >
                    {date} ·{" "}
                    {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][weekday]}
                  </button>
                  <button
                    type="button"
                    className={button}
                    disabled={readOnly || !editableDay(date)}
                    aria-label={`Add stores on ${date}`}
                    onClick={() => {
                      setSelectedDate(date);
                      setPickerDate(date);
                      setError("");
                    }}
                  >
                    +
                  </button>
                </div>
                {!readOnly && selected && editableDay(date) && (
                  <button
                    type="button"
                    className={`${button} mt-2 w-full`}
                    aria-label={`Plot selected store on ${date}`}
                    onClick={() => add(date)}
                  >
                    Add selected store
                  </button>
                )}
                <ol className="grid gap-2 pt-2">
                  {day.map((s, i) => {
                    const o = context.outlets.find(
                      (o) => o.outletId === s.outletId,
                    );
                    return (
                      <li
                        key={s.slotKey}
                        className={`min-w-0 rounded border p-2 ${selectedSlot === s.slotKey ? "border-primary bg-primary/10 ring-2 ring-primary" : "border-border bg-surface"}`}
                        onClick={() => {
                          setSelectedDate(date);
                          setSelectedSlot(s.slotKey);
                        }}
                      >
                        <button
                          type="button"
                          className="block w-full py-1 text-left break-words"
                          aria-label={`Select ${o?.outletCode ?? "store"} on ${date}`}
                          aria-pressed={selectedSlot === s.slotKey}
                          aria-haspopup="dialog"
                          onClick={() => {
                            setSelectedDate(date);
                            setSelectedSlot(s.slotKey);
                            setOpenedSlotKey(s.slotKey);
                          }}
                        >
                          {s.sequence}. {o?.outletCode} ·{" "}
                          {o?.outletName ?? "Store unavailable"}
                        </button>
                        <StopWorkChecklist
                          slot={s}
                          catalog={workCatalog}
                          error={workError}
                          readOnly={readOnly || !editableDay(date)}
                          onChange={updateSlot}
                        />
                        {!readOnly && editableDay(date) && (
                          <div className="flex flex-wrap gap-1">
                            <button
                              type="button"
                              className={button}
                              aria-label={`Move ${o?.outletCode} earlier on ${date}`}
                              disabled={i === 0}
                              onClick={() =>
                                onChange(resequence(slots, date, s.slotKey, -1))
                              }
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className={button}
                              aria-label={`Move ${o?.outletCode} later on ${date}`}
                              disabled={i === day.length - 1}
                              onClick={() =>
                                onChange(resequence(slots, date, s.slotKey, 1))
                              }
                            >
                              ↓
                            </button>
                            <button
                              type="button"
                              className={button}
                              aria-label={`Remove ${o?.outletCode} on ${date}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedDate(date);
                                onChange(
                                  slots.filter((r) => r.slotKey !== s.slotKey),
                                );
                                if (selectedSlot === s.slotKey)
                                  setSelectedSlot("");
                              }}
                            >
                              Remove
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </section>
            );
          })}
        </div>
      </div>
      {openedSlot && (
        <StoreActivityDialog
          key={openedSlot.slotKey}
          slot={openedSlot}
          store={context.outlets.find(
            (o) => o.outletId === openedSlot.outletId,
          )}
          distributionChannel={channelName ?? ""}
          catalog={workCatalog}
          error={workError}
          readOnly={readOnly || !editableDay(openedSlot.serviceDate)}
          onChange={updateSlot}
          onClose={() => setOpenedSlotKey("")}
        />
      )}
      {pickerDate && !readOnly && editableDay(pickerDate) && (
        <MonthlyStorePicker
          key={pickerDate}
          date={pickerDate}
          outlets={context.outlets}
          slots={allSlots}
          selected={selected}
          error={error}
          onAdd={(id) => add(pickerDate, id)}
          onClose={() => setPickerDate("")}
        />
      )}
      {!!problems.length && (
        <details>
          <summary>
            {problems.length} plotting requirements still to finish
          </summary>
          <ul>
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
