// SP-0223: office-owned customer visit requirement, shared by forms, uploads and writers.
// Calendar cadences are NOT rounded into a monthly count. Explicit monthly counts are exact.
export const VISIT_FREQUENCY_HINT =
  "Choose Weekly, Bi-Weekly or Monthly and a whole number of visits (1–31).";

export const VISIT_PERIODS = [
  { value: "weekly", label: "Weekly", days: 7, unit: "per week" },
  { value: "biweekly", label: "Bi-Weekly", days: 14, unit: "every 2 weeks" },
  { value: "monthly", label: "Monthly", days: 30, unit: "per month" },
];

/** Explicit period/count requirement. Old strings remain valid for uploads and old clients.
 * @param {unknown} period @param {unknown} [visits] */
export function visitFrequencyValue(period, visits = 1) {
  const choice = VISIT_PERIODS.find((p) => p.value === period);
  if (
    !choice ||
    !Number.isInteger(visits) ||
    Number(visits) < 1 ||
    Number(visits) > 31
  )
    throw new Error(VISIT_FREQUENCY_HINT);
  const count = Number(visits);
  return {
    label: `${count} ${count === 1 ? "visit" : "visits"} ${choice.unit}`,
    days: Math.max(1, Math.floor(choice.days / count)),
    perMonth: choice.value === "monthly" ? count : null,
    period: choice.value,
    visits: count,
  };
}

/** Map a saved label into the three office controls, without rewriting legacy values.
 * @param {string} value */
export function visitFrequencyConfig(value) {
  try {
    const parsed = parseVisitFrequency(value);
    if (parsed.period)
      return { period: parsed.period, visits: parsed.visits ?? 1 };
    const period =
      parsed.perMonth != null || parsed.days === 30
        ? "monthly"
        : parsed.days === 14
          ? "biweekly"
          : parsed.days === 7
            ? "weekly"
            : "";
    return { period, visits: parsed.perMonth ?? 1 };
  } catch {
    // Preserve an unfinished numeric input so clearing it cannot silently save a default.
    const match = /^(.*) visits? (per week|every 2 weeks|per month)$/.exec(
      value,
    );
    return {
      period: match
        ? ({
            "per week": "weekly",
            "every 2 weeks": "biweekly",
            "per month": "monthly",
          }[match[2]] ?? "")
        : "",
      visits: match ? match[1] : 1,
    };
  }
}

/** Month-local planning windows: day 1 starts the first 7/14-day period.
 * The final short window has at most one visit per available day.
 * @param {string} month @param {string} period @param {number} visits */
export function visitFrequencyWindows(month, period, visits) {
  const length = new Date(`${month}-01T00:00:00Z`);
  length.setUTCMonth(length.getUTCMonth() + 1, 0);
  const days = length.getUTCDate();
  const size = period === "weekly" ? 7 : period === "biweekly" ? 14 : days;
  const date = (/** @type {number} */ day) =>
    `${month}-${String(day).padStart(2, "0")}`;
  const windows = [];
  for (let day = 1; day <= days; day += size) {
    const end = Math.min(days, day + size - 1);
    windows.push({
      from: date(day),
      to: date(end),
      required:
        period === "monthly" || end - day + 1 === size
          ? visits
          : Math.min(visits, end - day + 1),
    });
  }
  return windows;
}

/** @param {unknown} input
 * @returns {{label:string,days:number,perMonth:number|null,period?:string,visits?:number}} */
export function parseVisitFrequency(input) {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const config = /** @type {{period?:unknown,visits?:unknown}} */ (input);
    return visitFrequencyValue(config.period, config.visits);
  }
  if (typeof input !== "string") throw new Error(VISIT_FREQUENCY_HINT);
  const value = input.trim().replace(/\s+/g, " ").toLowerCase();
  const configured = /^(\d+) visits? (per week|every 2 weeks|per month)$/.exec(
    value,
  );
  if (configured)
    return visitFrequencyValue(
      {
        "per week": "weekly",
        "every 2 weeks": "biweekly",
        "per month": "monthly",
      }[configured[2]],
      Number(configured[1]),
    );
  if (value === "bi-weekly") return visitFrequencyValue("biweekly");
  if (value === "weekly") return { label: "Weekly", days: 7, perMonth: null };
  if (value === "every 2 weeks")
    return { label: "Every 2 weeks", days: 14, perMonth: null };
  if (value === "monthly")
    return { label: "Monthly", days: 30, perMonth: null };
  const match = /^(\d+) times? a month$/.exec(value);
  const count = match ? Number(match[1]) : 0;
  if (!Number.isInteger(count) || count < 1 || count > 31)
    throw new Error(VISIT_FREQUENCY_HINT);
  return {
    label: `${count} ${count === 1 ? "time" : "times"} a month`,
    // Compatibility projection for existing cycle/dormancy readers only, never the monthly target.
    days: Math.max(1, Math.floor(30 / count)),
    perMonth: count,
  };
}

/** Read without changing legacy day-based requirements.
 * @param {number|null|undefined} days @param {number|null|undefined} perMonth
 * @param {string|null} [period] @param {number|null} [visits] */
export function visitFrequencyLabel(
  days,
  perMonth,
  period = null,
  visits = null,
) {
  if (period && visits != null)
    return visitFrequencyValue(period, visits).label;
  if (perMonth != null)
    return `${perMonth} ${perMonth === 1 ? "time" : "times"} a month`;
  return days === 7
    ? "Weekly"
    : days === 14
      ? "Every 2 weeks"
      : days === 30
        ? "Monthly"
        : days === 1
          ? "Every day"
          : days
            ? `Every ${days} days`
            : "Not set";
}

/** Display a requirement without mistaking a cadence for an exact monthly count.
 * @param {number|null|undefined} days @param {number|null|undefined} perMonth
 * @param {string|null} [period] @param {number|null} [visits] */
export function visitFrequencySummary(
  days,
  perMonth,
  period = null,
  visits = null,
) {
  if (period && visits != null)
    return visitFrequencyValue(period, visits).label;
  if (perMonth != null)
    return `${perMonth} ${perMonth === 1 ? "visit" : "visits"}/month`;
  if (days === 30) return "1 visit/month";
  if (days === 7) return "Weekly · 4–5 visits/month";
  if (days === 14) return "Every 2 weeks · 2–3 visits/month";
  return visitFrequencyLabel(days, perMonth);
}
