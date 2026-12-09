import { ApiError } from "../../core/errors.js";

// Shared calendar values stay independent of workflow, storage and Bun's SQL runtime.
export const DAY = 86400000;
/** @param {string} message @param {string} [code] @returns {never} */
export function fail(message, code = "invalid_plan") {
  throw new ApiError(code, 422, message);
}
/** @param {number} ms */
export const manilaDate = (ms) =>
  new Date(ms + 28800000).toISOString().slice(0, 10);
/** @param {string} date */
export function localDate(date) {
  const ms = Date.parse(`${date}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(ms) ||
    new Date(ms).toISOString().slice(0, 10) !== date
  )
    fail("Invalid Manila date");
  return ms - 28800000;
}
/** @param {string} month */
export function monthBounds(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail("Invalid Manila month");
  const from = localDate(`${month}-01`);
  const next = new Date(`${month}-01T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const to = next.getTime() - 28800000;
  return { from, to };
}
/** @param {string} month */
export function monthDates(month) {
  const { from, to } = monthBounds(month);
  return Array.from({ length: (to - from) / DAY }, (_, i) =>
    manilaDate(from + i * DAY),
  );
}
