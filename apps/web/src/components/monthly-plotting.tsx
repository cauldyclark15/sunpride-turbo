"use client";

import { useState } from "react";
import { api, type PlottingContext, type SlotInput } from "./coverage-model";
import { useCoverageQuery } from "./coverage-data";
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
}: {
  context: PlottingContext;
  slots: SlotInput[];
  onChange: (slots: SlotInput[]) => void;
  readOnly: boolean;
}) {
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [adopting, setAdopting] = useState(false);
  const [previousId, setPreviousId] = useState("");
  const month = context.dateFrom.slice(0, 7);
  const allSlots = [...(context.retainedSlots ?? []), ...slots];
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
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setNotice("");
    }
  }
  function add(date: string, id = selected) {
    if (!readOnly && editableDay(date) && id)
      change(() => addPlottedVisit(context, slots, id, date));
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
        Choose a store, then a day, or drag a store onto a day. Use the arrows
        to set the daily visit order. Frequency is maintained separately in the
        customer details.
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
                        ...importPlotting(text, context),
                      ],
                      "Imported visits are ready to review. Save the completed plotting when finished.",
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
      {error && (
        <p role="alert" className="whitespace-pre-line text-danger">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <div className="grid gap-4 lg:grid-cols-[minmax(16rem,1fr)_3fr]">
        <div
          className="max-h-[40rem] overflow-auto"
          aria-label="Assigned store cards"
        >
          {context.outlets.map((o) => {
            const count = allSlots.filter(
              (s) => s.kind === "outlet_visit" && s.outletId === o.outletId,
            ).length;
            const full = o.required != null && count >= o.required;
            return (
              <button
                key={o.outletId}
                type="button"
                className={`mb-2 block w-full rounded-lg border p-3 text-left ${selected === o.outletId ? "border-primary" : "border-border"}`}
                aria-pressed={selected === o.outletId}
                disabled={readOnly || full}
                draggable={!readOnly && !full}
                onDragStart={(e) =>
                  e.dataTransfer.setData("text/plain", o.outletId)
                }
                onClick={() => setSelected(o.outletId)}
              >
                <strong className="block">
                  {o.outletCode} · {o.outletName}
                </strong>
                <span className="block">
                  Required: {o.required ?? "Not configured"} · Scheduled:{" "}
                  {count} · Remaining:{" "}
                  {o.required == null ? "—" : Math.max(0, o.required - count)}
                </span>
                <small>
                  {o.cadence ?? "Cadence needs setup"}
                  {o.intervalDays
                    ? ` · at least ${o.intervalDays} days apart`
                    : ""}
                </small>
              </button>
            );
          })}
          {!context.outlets.length && (
            <p>
              No active stores are assigned to this salesperson's territories or
              routes.
            </p>
          )}
        </div>
        <div
          className="grid max-h-[48rem] grid-cols-1 gap-2 overflow-auto sm:grid-cols-2 xl:grid-cols-3"
          aria-label="Plotting calendar"
        >
          {coverageMonthDays(month).map(({ date, weekday }) => {
            const day = allSlots
              .filter(
                (s) => s.serviceDate === date && s.kind === "outlet_visit",
              )
              .sort((a, b) => a.sequence - b.sequence);
            return (
              <div
                key={date}
                className="min-h-28 rounded-lg border border-border p-2"
                onDragOver={(e) => {
                  if (!readOnly) e.preventDefault();
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  add(date, e.dataTransfer.getData("text/plain"));
                }}
              >
                <button
                  type="button"
                  className={button}
                  disabled={readOnly || !selected || !editableDay(date)}
                  aria-label={`Plot selected store on ${date}`}
                  onClick={() => add(date)}
                >
                  {date} ·{" "}
                  {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][weekday]}
                </button>
                <ol>
                  {day.map((s, i) => {
                    const o = context.outlets.find(
                      (o) => o.outletId === s.outletId,
                    );
                    return (
                      <li
                        key={s.slotKey}
                        className="mt-2 rounded border border-border p-2"
                      >
                        <span>
                          {s.sequence}. {o?.outletCode} ·{" "}
                          {o?.outletName ?? "Store unavailable"}
                        </span>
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
                              onClick={() =>
                                onChange(
                                  slots.filter((r) => r.slotKey !== s.slotKey),
                                )
                              }
                            >
                              Remove
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </div>
            );
          })}
        </div>
      </div>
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
