import type { PlottingContext, SlotInput } from "../components/coverage-model";
import { coverageMonthDays } from "./coverage-calendar";
import { parseCsv } from "./csv";
import { manilaDateToUtcMs } from "./manila-date";

export const PLOTTING_HEADER = ["Store Code", "Visit Date", "Sequence"];
export function nextPlanningMonth(now = new Date()) {
  const month = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const d = new Date(
    Date.UTC(
      Number(month.find((p) => p.type === "year")!.value),
      Number(month.find((p) => p.type === "month")!.value),
      1,
    ),
  );
  return d.toISOString().slice(0, 7);
}
export const previousPlanningMonth = (month: string) => {
  const d = new Date(`${month}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
};
export function plottingProblems(
  context: PlottingContext,
  slots: SlotInput[],
  complete = false,
) {
  const errors: string[] = [],
    sequences = new Set<string>();
  const visits = [...(context.retainedSlots ?? []), ...slots].filter(
    (s) => s.kind === "outlet_visit",
  );
  for (const s of slots)
    if (context.editableFrom && s.serviceDate < context.editableFrom)
      errors.push(
        `${s.serviceDate}: this revision can only change visits from ${context.editableFrom}.`,
      );
  for (const s of visits) {
    if (!context.outlets.some((o) => o.outletId === s.outletId))
      errors.push("A plotted store is no longer assigned to this salesperson.");
    if (s.serviceDate < context.dateFrom || s.serviceDate > context.dateTo)
      errors.push(`${s.serviceDate}: visit is outside the covered month.`);
    const key = `${s.serviceDate}:${s.sequence}`;
    if (
      !Number.isSafeInteger(s.sequence) ||
      s.sequence < 1 ||
      sequences.has(key)
    )
      errors.push(
        `${s.serviceDate}: each store needs a different positive sequence.`,
      );
    sequences.add(key);
  }
  for (const o of context.outlets) {
    const dates = visits
      .filter((s) => s.outletId === o.outletId)
      .map((s) => s.serviceDate)
      .sort();
    if (new Set(dates).size !== dates.length)
      errors.push(`${o.outletCode}: plot only once per day.`);
    if (o.required == null) {
      if (complete)
        errors.push(
          `${o.outletCode}: required visit frequency needs office setup.`,
        );
      continue;
    }
    if (dates.length > o.required)
      errors.push(`${o.outletCode}: no more than ${o.required} visits.`);
    if (complete && dates.length < o.required)
      errors.push(
        `${o.outletCode}: ${o.required - dates.length} required visits still to plot.`,
      );
    for (const period of o.periods ?? []) {
      const count = dates.filter(
        (d) => d >= period.from && d <= period.to,
      ).length;
      if (count > period.required || (complete && count < period.required))
        errors.push(
          `${o.outletCode}: plot ${period.required} required visits from ${period.from} to ${period.to}.`,
        );
    }
    for (let i = 1; i < dates.length; i++)
      if (
        o.intervalDays &&
        (manilaDateToUtcMs(dates[i]!) - manilaDateToUtcMs(dates[i - 1]!)) /
          86400000 <
          o.intervalDays
      )
        errors.push(
          `${o.outletCode}: allow at least ${o.intervalDays} days between visits.`,
        );
  }
  return [...new Set(errors)];
}
export function addPlottedVisit(
  context: PlottingContext,
  slots: SlotInput[],
  outletId: string,
  date: string,
) {
  const o = context.outlets.find((o) => o.outletId === outletId);
  if (!o) throw new Error("Choose an assigned store.");
  const next = [
    ...slots,
    {
      slotKey: `visit:${outletId}:${date}`,
      serviceDate: date,
      kind: "outlet_visit" as const,
      outletId,
      ...(o.routeId ? { routeId: o.routeId } : {}),
      requiredObjectives: o.requiredObjectives,
      intents: [],
      sequence:
        Math.max(
          0,
          ...slots
            .filter((s) => s.kind === "outlet_visit" && s.serviceDate === date)
            .map((s) => s.sequence),
        ) + 1,
      expectedDurationMinutes: o.expectedDurationMinutes,
    },
  ];
  const errors = plottingProblems(context, next);
  if (errors.length) throw new Error(errors.join(" "));
  return next;
}
export function resequence(
  slots: SlotInput[],
  date: string,
  key: string,
  direction: -1 | 1,
) {
  const day = slots
    .filter((s) => s.kind === "outlet_visit" && s.serviceDate === date)
    .sort((a, b) => a.sequence - b.sequence);
  const i = day.findIndex((s) => s.slotKey === key),
    j = i + direction;
  if (i < 0 || j < 0 || j >= day.length) return slots;
  [day[i], day[j]] = [day[j]!, day[i]!];
  return slots.map((s) => {
    const n = day.findIndex((d) => d.slotKey === s.slotKey);
    return n < 0 ? s : { ...s, sequence: n + 1 };
  });
}
export function importPlotting(
  text: string,
  context: PlottingContext,
  previous: SlotInput[] = [],
) {
  if (text.length > 2_000_000)
    throw new Error("Use a CSV file smaller than 2 MB.");
  const parsed = parseCsv(text, PLOTTING_HEADER);
  const errors = parsed.errors.map((e) => `Row ${e.rowNumber}: ${e.message}`);
  if (parsed.header.join("\u0000") !== PLOTTING_HEADER.join("\u0000"))
    errors.push("Use the template columns in their original order.");
  if (parsed.rows.length > 5000)
    errors.push("Use no more than 5,000 plotted visits.");
  const existingVisits = new Map(
    previous
      .filter((s) => s.kind === "outlet_visit")
      .map((s) => [`${s.outletId}:${s.serviceDate}`, s]),
  );
  let slots: SlotInput[] = [];
  for (const row of parsed.rows.slice(0, 5000)) {
    const code = row.values["Store Code"],
      date = row.values["Visit Date"] ?? "",
      seq = row.values.Sequence ?? "";
    const o = context.outlets.find((o) => o.outletCode === code);
    if (!o) {
      errors.push(
        `Row ${row.rowNumber}: ${code || "store code"} is not an assigned store.`,
      );
      continue;
    }
    if (
      !coverageMonthDays(context.dateFrom.slice(0, 7)).some(
        (d) => d.date === date,
      ) ||
      !/^[1-9]\d*$/.test(seq)
    ) {
      errors.push(
        `Row ${row.rowNumber}: use a date in the covered month and a positive whole-number sequence.`,
      );
      continue;
    }
    // The CSV changes dates/order, not work. Keep the same stop's identity too,
    // so saving an unchanged retired routine can retain its agreed snapshot.
    const existing = existingVisits.get(`${o.outletId}:${date}`);
    // Collect first, validate once: the original sequence in the file is authoritative.
    slots.push({
      slotKey: existing?.slotKey ?? `visit:${o.outletId}:${date}`,
      ...(existing?.storeWork ? { storeWork: existing.storeWork } : {}),
      serviceDate: date,
      kind: "outlet_visit",
      outletId: o.outletId,
      ...(o.routeId ? { routeId: o.routeId } : {}),
      sequence: Number(seq),
      expectedDurationMinutes: o.expectedDurationMinutes,
      requiredObjectives: o.requiredObjectives,
      intents: [],
    });
  }
  errors.push(...plottingProblems(context, slots, true));
  if (!parsed.rows.length) errors.push("The file has no plotted visits.");
  if (errors.length) throw new Error([...new Set(errors)].join("\n"));
  slots = slots.sort(
    (a, b) =>
      a.serviceDate.localeCompare(b.serviceDate) || a.sequence - b.sequence,
  );
  return slots;
}
export function adoptPlotting(context: PlottingContext, previous: SlotInput[]) {
  const month = context.dateFrom.slice(0, 7),
    available = new Set(coverageMonthDays(month).map((d) => d.date));
  const slots = previous
    .filter((s) => s.kind === "outlet_visit")
    .map((s) => {
      const date = `${month}-${s.serviceDate.slice(-2)}`;
      if (!available.has(date))
        throw new Error(
          `${date}: the previous visit day does not exist this month. Import or plot this month manually.`,
        );
      const o = context.outlets.find((o) => o.outletId === s.outletId);
      if (!o)
        throw new Error(
          "The previous plan includes a store no longer assigned to this salesperson. Plot the current stores instead.",
        );
      return {
        ...s,
        slotKey: `visit:${s.outletId}:${date}`,
        serviceDate: date,
        routeId: o.routeId,
      };
    });
  const errors = plottingProblems(context, slots);
  if (errors.length) throw new Error(errors.join("\n"));
  return slots;
}
